import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { emailVerificationTokens, passwordResetTokens, users } from '@/server/db/schema';
import type { UserStatus } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  buildEmailBody,
  describeEmailProvider,
  sendEmail,
  type EmailDelivery,
  type EmailProviderDescription,
} from '@/modules/notifications/email';
import {
  hashPassword,
  simulatePasswordVerification,
  validatePassword,
  verifyPassword,
} from './password';
import { authorizePlatform, type Actor } from './permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from './rate-limit';
import { createSession, revokeAllSessions } from './session-service';
import { generateOpaqueToken, hashToken } from './tokens';

export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

export type AuthErrorCode =
  | 'validation'
  | 'invalid_credentials'
  | 'rate_limited'
  | 'account_inactive'
  | 'email_taken'
  | 'invalid_token'
  | 'forbidden'
  | 'unavailable';

export type AuthFailure = {
  ok: false;
  code: AuthErrorCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
};

export type AuthEnvironment = Record<string, string | undefined>;

const INVALID_CREDENTIALS_MESSAGE = 'Email or password is incorrect.';
const GENERIC_RESET_MESSAGE =
  'If an account exists for that address, a reset link has been created. Check your inbox and spam folder.';

function appUrl(env: AuthEnvironment): string {
  return (env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}

function emailFingerprint(email: string): string {
  return hashToken(email.trim().toLowerCase());
}

function constraintName(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (typeof current !== 'object' || current === null) {
      return null;
    }
    const record = current as Record<string, unknown>;
    if (typeof record.constraint === 'string') {
      return record.constraint;
    }
    current = record.cause;
  }
  return null;
}

function fieldErrorsFrom(error: z.ZodError): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    result[key] = [...(result[key] ?? []), issue.message];
  }
  return result;
}

const emailField = z
  .string()
  .trim()
  .min(3, 'Enter your email address.')
  .max(254, 'Email addresses cannot be longer than 254 characters.')
  .pipe(z.email('Enter a valid email address.'))
  .transform((value) => value.toLowerCase());

const registrationSchema = z.object({
  email: emailField,
  displayName: z
    .string()
    .trim()
    .min(2, 'Enter your name as it should appear on applications.')
    .max(120, 'Use 120 characters or fewer.'),
  password: z.string().min(1, 'Enter a password.').max(200),
});

export type RegisterInput = {
  email: string;
  displayName: string;
  password: string;
  ipHash?: string | null;
  userAgent?: string | null;
  env?: AuthEnvironment;
  now?: Date;
};

export type RegisterResult =
  { ok: true; userId: string; emailDelivery: EmailDelivery } | AuthFailure;

export async function registerUser(db: AppDatabase, input: RegisterInput): Promise<RegisterResult> {
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();

  const parsed = registrationSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }

  const { email, displayName, password } = parsed.data;

  const limit = await consumeRateLimit(db, RATE_LIMITS.register, input.ipHash ?? 'unknown', {
    now,
    cleanupProbability: 0,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const passwordProblems = validatePassword(password, [email, displayName]);
  if (passwordProblems.length > 0) {
    return {
      ok: false,
      code: 'validation',
      message: 'Choose a stronger password.',
      fieldErrors: { password: passwordProblems },
    };
  }

  const passwordHash = await hashPassword(password);

  let userId: string;
  try {
    const [row] = await db
      .insert(users)
      .values({
        email,
        displayName,
        passwordHash,
        passwordUpdatedAt: now,
        status: 'active',
        platformRole: 'member',
      })
      .returning({ id: users.id });

    if (!row) {
      return { ok: false, code: 'unavailable', message: 'The account could not be created.' };
    }
    userId = row.id;
  } catch (error) {
    if (constraintName(error) === 'users_email_key') {
      return {
        ok: false,
        code: 'email_taken',
        message:
          'An account already exists for this email address. Sign in or reset your password.',
        fieldErrors: { email: ['This email address is already registered.'] },
      };
    }
    throw error;
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: userId,
    action: 'identity.register',
    entityType: 'user',
    entityId: userId,
    metadata: { emailHash: emailFingerprint(email) },
    ipHash: input.ipHash ?? null,
  });

  const emailDelivery = await issueEmailVerification(db, {
    userId,
    email,
    env,
    now,
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, userId, emailDelivery };
}

async function issueEmailVerification(
  db: AppDatabase,
  input: {
    userId: string;
    email: string;
    env: AuthEnvironment;
    now: Date;
    ipHash: string | null;
  },
): Promise<EmailDelivery> {
  const token = generateOpaqueToken();
  const expiresAt = new Date(input.now.getTime() + EMAIL_VERIFICATION_TTL_MS);

  await db
    .update(emailVerificationTokens)
    .set({ consumedAt: input.now })
    .where(
      and(
        eq(emailVerificationTokens.userId, input.userId),
        isNull(emailVerificationTokens.consumedAt),
      ),
    );

  await db.insert(emailVerificationTokens).values({
    userId: input.userId,
    email: input.email,
    tokenHash: hashToken(token),
    expiresAt,
  });

  const link = `${appUrl(input.env)}/verify-email?token=${encodeURIComponent(token)}`;

  const delivery = await sendEmail(
    db,
    {
      to: input.email,
      kind: 'verify_email',
      subject: 'Confirm your CARAVAN email address',
      text: buildEmailBody([
        'Welcome to CARAVAN.',
        '',
        'Confirm your email address to finish setting up your account:',
        link,
        '',
        'This link expires in 24 hours.',
      ]),
    },
    input.env,
  );

  await recordAuditEvent(db, {
    actorType: 'system',
    actorUserId: input.userId,
    action: 'identity.email_verification_requested',
    entityType: 'user',
    entityId: input.userId,
    metadata: { delivered: delivery.delivered, provider: delivery.provider },
    ipHash: input.ipHash,
  });

  return delivery;
}

export async function resendEmailVerification(
  db: AppDatabase,
  input: { userId: string; env?: AuthEnvironment; now?: Date; ipHash?: string | null },
): Promise<{ ok: true; alreadyVerified: boolean; delivery: EmailDelivery } | AuthFailure> {
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();

  const [user] = await db
    .select({ id: users.id, email: users.email, emailVerifiedAt: users.emailVerifiedAt })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);

  if (!user) {
    return { ok: false, code: 'forbidden', message: 'Account not found.' };
  }
  if (user.emailVerifiedAt) {
    return {
      ok: true,
      alreadyVerified: true,
      delivery: {
        delivered: false,
        provider: 'none',
        reason: 'Email address is already verified.',
      },
    };
  }

  const delivery = await issueEmailVerification(db, {
    userId: user.id,
    email: user.email,
    env,
    now,
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, alreadyVerified: false, delivery };
}

export type VerifyEmailResult =
  { ok: true; userId: string; alreadyVerified: boolean } | AuthFailure;

export async function verifyEmailToken(
  db: AppDatabase,
  input: { token: string; now?: Date; ipHash?: string | null },
): Promise<VerifyEmailResult> {
  const now = input.now ?? new Date();
  const tokenHash = hashToken(input.token);

  const [row] = await db
    .select({
      token: {
        id: emailVerificationTokens.id,
        email: emailVerificationTokens.email,
        expiresAt: emailVerificationTokens.expiresAt,
        consumedAt: emailVerificationTokens.consumedAt,
      },
      user: { id: users.id, email: users.email, emailVerifiedAt: users.emailVerifiedAt },
    })
    .from(emailVerificationTokens)
    .innerJoin(users, eq(users.id, emailVerificationTokens.userId))
    .where(eq(emailVerificationTokens.tokenHash, tokenHash))
    .limit(1);

  if (!row || row.token.consumedAt || now >= row.token.expiresAt) {
    return {
      ok: false,
      code: 'invalid_token',
      message: 'This confirmation link is invalid or has expired. Request a new one.',
    };
  }

  if (row.user.email.toLowerCase() !== row.token.email.toLowerCase()) {
    await db
      .update(emailVerificationTokens)
      .set({ consumedAt: now })
      .where(eq(emailVerificationTokens.id, row.token.id));
    return {
      ok: false,
      code: 'invalid_token',
      message: 'This link was issued for a different email address. Request a new one.',
    };
  }

  const alreadyVerified = Boolean(row.user.emailVerifiedAt);

  await db
    .update(users)
    .set({ emailVerifiedAt: row.user.emailVerifiedAt ?? now, updatedAt: now })
    .where(eq(users.id, row.user.id));

  await db
    .update(emailVerificationTokens)
    .set({ consumedAt: now })
    .where(eq(emailVerificationTokens.id, row.token.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: row.user.id,
    action: 'identity.email_verified',
    entityType: 'user',
    entityId: row.user.id,
    metadata: { alreadyVerified },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, userId: row.user.id, alreadyVerified };
}

export type SignInInput = {
  email: string;
  password: string;
  ipHash?: string | null;
  userAgent?: string | null;
  env?: AuthEnvironment;
  now?: Date;
};

export type SignInResult =
  | {
      ok: true;
      userId: string;
      displayName: string;
      emailVerified: boolean;
      sessionToken: string;
      sessionExpiresAt: Date;
    }
  | AuthFailure;

export async function signIn(db: AppDatabase, input: SignInInput): Promise<SignInResult> {
  const now = input.now ?? new Date();
  const email = input.email.trim().toLowerCase();
  const ipIdentifier = input.ipHash ?? 'unknown';

  const ipLimit = await consumeRateLimit(db, RATE_LIMITS.signInByIp, ipIdentifier, {
    now,
    cleanupProbability: 0,
  });
  if (!ipLimit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(ipLimit) };
  }

  if (email.length > 0) {
    const emailLimit = await consumeRateLimit(db, RATE_LIMITS.signInByEmail, email, {
      now,
      cleanupProbability: 0,
    });
    if (!emailLimit.allowed) {
      return { ok: false, code: 'rate_limited', message: retryAfterMessage(emailLimit) };
    }
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      passwordHash: users.passwordHash,
      status: users.status,
      deletedAt: users.deletedAt,
      emailVerifiedAt: users.emailVerifiedAt,
    })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);

  if (!user || !user.passwordHash) {
    await simulatePasswordVerification(input.password);
    await recordAuditEvent(db, {
      actorType: 'system',
      action: 'identity.sign_in.failed',
      entityType: 'user',
      metadata: { reason: 'unknown_account', emailHash: emailFingerprint(email) },
      ipHash: input.ipHash ?? null,
    });
    return { ok: false, code: 'invalid_credentials', message: INVALID_CREDENTIALS_MESSAGE };
  }

  const passwordValid = await verifyPassword(user.passwordHash, input.password);
  if (!passwordValid) {
    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: user.id,
      action: 'identity.sign_in.failed',
      entityType: 'user',
      entityId: user.id,
      metadata: { reason: 'bad_password' },
      ipHash: input.ipHash ?? null,
    });
    return { ok: false, code: 'invalid_credentials', message: INVALID_CREDENTIALS_MESSAGE };
  }

  if (user.status !== 'active' || user.deletedAt) {
    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: user.id,
      action: 'identity.sign_in.failed',
      entityType: 'user',
      entityId: user.id,
      metadata: { reason: 'account_inactive', status: user.status },
      ipHash: input.ipHash ?? null,
    });
    return {
      ok: false,
      code: 'account_inactive',
      message: 'This account is not active. Contact support if you believe this is a mistake.',
    };
  }

  const session = await createSession(db, {
    userId: user.id,
    ipHash: input.ipHash ?? null,
    userAgent: input.userAgent ?? null,
    now,
  });

  await db.update(users).set({ lastSignedInAt: now, updatedAt: now }).where(eq(users.id, user.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: user.id,
    action: 'identity.sign_in',
    entityType: 'user',
    entityId: user.id,
    metadata: { sessionId: session.record.id },
    ipHash: input.ipHash ?? null,
  });

  return {
    ok: true,
    userId: user.id,
    displayName: user.displayName,
    emailVerified: Boolean(user.emailVerifiedAt),
    sessionToken: session.token,
    sessionExpiresAt: session.record.expiresAt,
  };
}

export type PasswordResetRequestResult =
  | { ok: true; message: string; delivery: EmailDelivery; provider: EmailProviderDescription }
  | AuthFailure;

export async function requestPasswordReset(
  db: AppDatabase,
  input: { email: string; ipHash?: string | null; env?: AuthEnvironment; now?: Date },
): Promise<PasswordResetRequestResult> {
  const env = input.env ?? process.env;
  const now = input.now ?? new Date();
  const email = input.email.trim().toLowerCase();
  const provider = describeEmailProvider(env);

  const ipLimit = await consumeRateLimit(
    db,
    RATE_LIMITS.passwordResetRequest,
    input.ipHash ?? 'unknown',
    { now, cleanupProbability: 0 },
  );
  if (!ipLimit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(ipLimit) };
  }

  if (email.length > 0) {
    const emailLimit = await consumeRateLimit(db, RATE_LIMITS.passwordResetByEmail, email, {
      now,
      cleanupProbability: 0,
    });
    if (!emailLimit.allowed) {
      return { ok: false, code: 'rate_limited', message: retryAfterMessage(emailLimit) };
    }
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      status: users.status,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);

  let delivery: EmailDelivery = {
    delivered: false,
    provider: provider.provider,
    reason: provider.reason,
  };

  if (user && user.status === 'active' && !user.deletedAt) {
    const token = generateOpaqueToken();
    const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);

    await db
      .update(passwordResetTokens)
      .set({ consumedAt: now })
      .where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.consumedAt)));

    await db.insert(passwordResetTokens).values({
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt,
      requestedIpHash: input.ipHash ?? null,
    });

    const link = `${appUrl(env)}/reset-password?token=${encodeURIComponent(token)}`;
    delivery = await sendEmail(
      db,
      {
        to: user.email,
        kind: 'password_reset',
        subject: 'Reset your CARAVAN password',
        text: buildEmailBody([
          'A password reset was requested for your CARAVAN account.',
          '',
          'Choose a new password here:',
          link,
          '',
          'This link expires in 1 hour and can be used once.',
        ]),
      },
      env,
    );

    await recordAuditEvent(db, {
      actorType: 'system',
      actorUserId: user.id,
      action: 'identity.password_reset_requested',
      entityType: 'user',
      entityId: user.id,
      metadata: { delivered: delivery.delivered, provider: delivery.provider },
      ipHash: input.ipHash ?? null,
    });
  }

  // Identical response whether or not the address is registered.
  return { ok: true, message: GENERIC_RESET_MESSAGE, delivery, provider };
}

export type CompletePasswordResetResult = { ok: true; userId: string } | AuthFailure;

export async function completePasswordReset(
  db: AppDatabase,
  input: { token: string; password: string; ipHash?: string | null; now?: Date },
): Promise<CompletePasswordResetResult> {
  const now = input.now ?? new Date();

  const limit = await consumeRateLimit(
    db,
    RATE_LIMITS.passwordResetComplete,
    input.ipHash ?? 'unknown',
    { now, cleanupProbability: 0 },
  );
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const [row] = await db
    .select({
      token: {
        id: passwordResetTokens.id,
        expiresAt: passwordResetTokens.expiresAt,
        consumedAt: passwordResetTokens.consumedAt,
      },
      user: {
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        status: users.status,
      },
    })
    .from(passwordResetTokens)
    .innerJoin(users, eq(users.id, passwordResetTokens.userId))
    .where(eq(passwordResetTokens.tokenHash, hashToken(input.token)))
    .limit(1);

  if (!row || row.token.consumedAt || now >= row.token.expiresAt) {
    return {
      ok: false,
      code: 'invalid_token',
      message: 'This reset link is invalid or has expired. Request a new one.',
    };
  }

  if (row.user.status !== 'active') {
    return {
      ok: false,
      code: 'account_inactive',
      message: 'This account is not active. Contact support for help.',
    };
  }

  const problems = validatePassword(input.password, [row.user.email, row.user.displayName]);
  if (problems.length > 0) {
    return {
      ok: false,
      code: 'validation',
      message: 'Choose a stronger password.',
      fieldErrors: { password: problems },
    };
  }

  const passwordHash = await hashPassword(input.password);

  await db
    .update(users)
    .set({ passwordHash, passwordUpdatedAt: now, updatedAt: now })
    .where(eq(users.id, row.user.id));

  await db
    .update(passwordResetTokens)
    .set({ consumedAt: now })
    .where(eq(passwordResetTokens.id, row.token.id));

  await revokeAllSessions(db, row.user.id, 'password_reset', { now });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: row.user.id,
    action: 'identity.password_reset_completed',
    entityType: 'user',
    entityId: row.user.id,
    metadata: { sessionsRevoked: true },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, userId: row.user.id };
}

export type ChangePasswordResult = { ok: true; sessionToken: string } | AuthFailure;

export async function changePassword(
  db: AppDatabase,
  input: {
    userId: string;
    currentPassword: string;
    newPassword: string;
    ipHash?: string | null;
    userAgent?: string | null;
    now?: Date;
  },
): Promise<ChangePasswordResult> {
  const now = input.now ?? new Date();

  const limit = await consumeRateLimit(db, RATE_LIMITS.sensitiveChange, input.userId, {
    now,
    cleanupProbability: 0,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      passwordHash: users.passwordHash,
    })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);

  if (!user || !user.passwordHash) {
    return { ok: false, code: 'forbidden', message: 'Account not found.' };
  }

  const currentValid = await verifyPassword(user.passwordHash, input.currentPassword);
  if (!currentValid) {
    return {
      ok: false,
      code: 'validation',
      message: 'Your current password is incorrect.',
      fieldErrors: { currentPassword: ['Your current password is incorrect.'] },
    };
  }

  if (input.currentPassword === input.newPassword) {
    return {
      ok: false,
      code: 'validation',
      message: 'Choose a password you have not used here.',
      fieldErrors: { newPassword: ['Choose a password you have not used here.'] },
    };
  }

  const problems = validatePassword(input.newPassword, [user.email, user.displayName]);
  if (problems.length > 0) {
    return {
      ok: false,
      code: 'validation',
      message: 'Choose a stronger password.',
      fieldErrors: { newPassword: problems },
    };
  }

  const passwordHash = await hashPassword(input.newPassword);

  await db
    .update(users)
    .set({ passwordHash, passwordUpdatedAt: now, updatedAt: now })
    .where(eq(users.id, user.id));

  await revokeAllSessions(db, user.id, 'password_change', { now });
  const session = await createSession(db, {
    userId: user.id,
    ipHash: input.ipHash ?? null,
    userAgent: input.userAgent ?? null,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: user.id,
    action: 'identity.password_changed',
    entityType: 'user',
    entityId: user.id,
    metadata: { sessionsRevoked: true },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, sessionToken: session.token };
}

export type DeactivateAccountResult = { ok: true } | AuthFailure;

export async function deactivateAccount(
  db: AppDatabase,
  input: { userId: string; password: string; ipHash?: string | null; now?: Date },
): Promise<DeactivateAccountResult> {
  const now = input.now ?? new Date();

  const limit = await consumeRateLimit(db, RATE_LIMITS.sensitiveChange, input.userId, {
    now,
    cleanupProbability: 0,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const [user] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);

  if (!user || !user.passwordHash) {
    return { ok: false, code: 'forbidden', message: 'Account not found.' };
  }

  const valid = await verifyPassword(user.passwordHash, input.password);
  if (!valid) {
    return {
      ok: false,
      code: 'validation',
      message: 'Your password is incorrect.',
      fieldErrors: { password: ['Your password is incorrect.'] },
    };
  }

  await db
    .update(users)
    .set({ status: 'deactivated', deletedAt: now, updatedAt: now })
    .where(eq(users.id, user.id));

  await revokeAllSessions(db, user.id, 'account_deactivated', { now });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: user.id,
    action: 'identity.account_deactivated',
    entityType: 'user',
    entityId: user.id,
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

export async function updateProfile(
  db: AppDatabase,
  input: { userId: string; displayName: string; now?: Date },
): Promise<{ ok: true } | AuthFailure> {
  const now = input.now ?? new Date();
  const displayName = input.displayName.trim();

  if (displayName.length < 2 || displayName.length > 120) {
    return {
      ok: false,
      code: 'validation',
      message: 'Enter a name between 2 and 120 characters.',
      fieldErrors: { displayName: ['Enter a name between 2 and 120 characters.'] },
    };
  }

  await db.update(users).set({ displayName, updatedAt: now }).where(eq(users.id, input.userId));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.userId,
    action: 'identity.profile_updated',
    entityType: 'user',
    entityId: input.userId,
  });

  return { ok: true };
}

/**
 * Platform role assignment is owner-only and never grants `owner`: that role is
 * created by the audited bootstrap CLI. Nobody can change their own role.
 */
export async function changePlatformRole(
  db: AppDatabase,
  input: {
    actor: Actor;
    userId: string;
    role: 'member' | 'reviewer' | 'admin' | 'owner';
    ipHash?: string | null;
    now?: Date;
  },
): Promise<{ ok: true; previousRole: string } | AuthFailure> {
  if (input.actor.platformRole !== 'owner') {
    return {
      ok: false,
      code: 'forbidden',
      message: 'Only a platform owner can change platform roles.',
    };
  }
  if (input.actor.userId === input.userId) {
    return { ok: false, code: 'forbidden', message: 'You cannot change your own platform role.' };
  }
  if (input.role === 'owner') {
    return {
      ok: false,
      code: 'forbidden',
      message: 'Owner access is granted through the audited bootstrap process, not from the app.',
    };
  }

  const now = input.now ?? new Date();

  const [target] = await db
    .select({ id: users.id, platformRole: users.platformRole, status: users.status })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);

  if (!target) {
    return { ok: false, code: 'forbidden', message: 'User not found.' };
  }
  if (target.platformRole === 'owner') {
    return {
      ok: false,
      code: 'forbidden',
      message: 'Another owner cannot be demoted from the application.',
    };
  }

  await db
    .update(users)
    .set({ platformRole: input.role, updatedAt: now })
    .where(eq(users.id, target.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'identity.platform_role_changed',
    entityType: 'user',
    entityId: target.id,
    metadata: { from: target.platformRole, to: input.role },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, previousRole: target.platformRole };
}

/** Suspension and reinstatement. Exposed for the administration milestone. */
export async function setUserStatus(
  db: AppDatabase,
  input: {
    actor: Actor;
    userId: string;
    status: UserStatus;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<{ ok: true } | AuthFailure> {
  try {
    authorizePlatform(input.actor, 'platform.users.manage');
  } catch {
    return { ok: false, code: 'forbidden', message: 'You cannot change account status.' };
  }

  const now = input.now ?? new Date();

  const [target] = await db
    .select({ id: users.id, status: users.status, platformRole: users.platformRole })
    .from(users)
    .where(eq(users.id, input.userId))
    .limit(1);

  if (!target) {
    return { ok: false, code: 'forbidden', message: 'User not found.' };
  }
  if (target.platformRole === 'owner' && input.actor.platformRole !== 'owner') {
    return { ok: false, code: 'forbidden', message: 'Owner accounts require an owner.' };
  }

  await db
    .update(users)
    .set({
      status: input.status,
      deletedAt: input.status === 'deactivated' ? now : null,
      updatedAt: now,
    })
    .where(eq(users.id, target.id));

  if (input.status !== 'active') {
    await revokeAllSessions(db, target.id, 'account_suspended', { now });
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'identity.account_status_changed',
    entityType: 'user',
    entityId: target.id,
    metadata: { from: target.status, to: input.status },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}
