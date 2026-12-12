import { desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  changePassword,
  changePlatformRole,
  completePasswordReset,
  deactivateAccount,
  registerUser,
  requestPasswordReset,
  setUserStatus,
  signIn,
  verifyEmailToken,
} from '@/modules/identity/auth-service';
import { hashPassword } from '@/modules/identity/password';
import { createSession, resolveSession } from '@/modules/identity/session-service';
import {
  buildRateLimitKey,
  consumeRateLimit,
  RATE_LIMITS,
  resetRateLimit,
} from '@/modules/identity/rate-limit';
import type { Actor } from '@/modules/identity/permissions';
import { hashToken } from '@/modules/identity/tokens';
import { auditEvents, devEmailOutbox, rateLimitBuckets, sessions, users } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const ENV = {
  EMAIL_PROVIDER: 'outbox',
  ALLOW_EMAIL_OUTBOX: 'true',
  NEXT_PUBLIC_APP_URL: 'https://caravan.test',
  IP_HASH_SALT: 'test-salt',
};

const PASSWORD = 'a long enough passphrase';

let client: PGlite;
let db: AppDatabase;
let counter = 0;

function nextEmail(label: string): string {
  counter += 1;
  return `${label}-${counter}@example.test`;
}

async function createUser(
  input: {
    email?: string;
    role?: 'member' | 'reviewer' | 'admin' | 'owner';
    status?: 'active' | 'invited' | 'suspended' | 'deactivated';
    password?: string | null;
  } = {},
): Promise<{ id: string; email: string }> {
  const email = input.email ?? nextEmail('user');
  const passwordHash =
    input.password === null ? null : await hashPassword(input.password ?? PASSWORD);

  const [row] = await db
    .insert(users)
    .values({
      email,
      displayName: 'Test Person',
      passwordHash,
      status: input.status ?? 'active',
      platformRole: input.role ?? 'member',
      emailVerifiedAt: new Date(),
    })
    .returning({ id: users.id, email: users.email });

  if (!row) throw new Error('fixture user was not created');
  return row;
}

function actorFor(user: { id: string }, role: Actor['platformRole']): Actor {
  return { userId: user.id, platformRole: role, memberships: [] };
}

async function outboxToken(email: string, kind: string, pattern: RegExp): Promise<string> {
  const [row] = await db
    .select({ bodyText: devEmailOutbox.bodyText })
    .from(devEmailOutbox)
    .where(sql`${devEmailOutbox.recipientEmail} = ${email} and ${devEmailOutbox.kind} = ${kind}`)
    .orderBy(desc(devEmailOutbox.createdAt))
    .limit(1);

  const match = row?.bodyText.match(pattern);
  if (!match?.[1]) throw new Error(`no ${kind} token found for ${email}`);
  return match[1];
}

beforeAll(async () => {
  ({ client, db } = await createTestDatabase());
}, 120_000);

afterAll(async () => {
  await client.close();
});

describe('registration', () => {
  it('creates an active member account with a hashed password and an audit event', async () => {
    const email = nextEmail('new');
    const result = await registerUser(db, {
      email,
      displayName: 'Ada Lovelace',
      password: PASSWORD,
      ipHash: 'ip-register',
      env: ENV,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const [row] = await db.select().from(users).where(eq(users.id, result.userId));
    expect(row?.status).toBe('active');
    expect(row?.platformRole).toBe('member');
    expect(row?.emailVerifiedAt).toBeNull();
    expect(row?.passwordHash).not.toContain(PASSWORD);
    expect(row?.passwordHash?.startsWith('$argon2id$')).toBe(true);

    const audit = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.actorUserId, result.userId));
    expect(audit.map((entry) => entry.action)).toContain('identity.register');
  });

  it('refuses a duplicate address regardless of case', async () => {
    const email = nextEmail('dupe');
    const first = await registerUser(db, {
      email,
      displayName: 'First Person',
      password: PASSWORD,
      ipHash: 'ip-dupe-1',
      env: ENV,
    });
    expect(first.ok).toBe(true);

    const second = await registerUser(db, {
      email: email.toUpperCase(),
      displayName: 'Second Person',
      password: PASSWORD,
      ipHash: 'ip-dupe-2',
      env: ENV,
    });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe('email_taken');
  });

  it('rejects weak passwords with field errors', async () => {
    const result = await registerUser(db, {
      email: nextEmail('weak'),
      displayName: 'Weak Password',
      password: 'short',
      ipHash: 'ip-weak',
      env: ENV,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('validation');
    expect(result.fieldErrors?.password?.length).toBeGreaterThan(0);
  });

  it('never claims an email was sent when no provider is configured', async () => {
    const email = nextEmail('noprovider');
    const result = await registerUser(db, {
      email,
      displayName: 'No Provider',
      password: PASSWORD,
      ipHash: 'ip-noprovider',
      env: {},
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.emailDelivery.delivered).toBe(false);
    expect(result.emailDelivery.reason).toMatch(/no email provider/i);
  });
});

describe('sign in', () => {
  it('issues a session that is stored hashed, not in clear text', async () => {
    const user = await createUser();
    const result = await signIn(db, {
      email: user.email,
      password: PASSWORD,
      ipHash: 'ip-signin',
      userAgent: 'vitest',
      env: ENV,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const rows = await db.select().from(sessions).where(eq(sessions.userId, user.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.tokenHash).toBe(hashToken(result.sessionToken));
    expect(rows[0]?.tokenHash).not.toBe(result.sessionToken);

    const resolved = await resolveSession(db, result.sessionToken);
    expect(resolved.status).toBe('active');
  });

  it('returns the same generic message for a wrong password and an unknown address', async () => {
    const user = await createUser();
    const wrongPassword = await signIn(db, {
      email: user.email,
      password: 'definitely-not-the-password',
      ipHash: 'ip-generic-1',
      env: ENV,
    });
    const unknown = await signIn(db, {
      email: nextEmail('ghost'),
      password: 'definitely-not-the-password',
      ipHash: 'ip-generic-2',
      env: ENV,
    });

    expect(wrongPassword.ok).toBe(false);
    expect(unknown.ok).toBe(false);
    if (wrongPassword.ok || unknown.ok) return;
    expect(wrongPassword.message).toBe(unknown.message);
    expect(wrongPassword.message).not.toMatch(/exist|registered|found/i);
  });

  it('refuses a suspended account even with the right password', async () => {
    const user = await createUser({ status: 'suspended' });
    const result = await signIn(db, {
      email: user.email,
      password: PASSWORD,
      ipHash: 'ip-suspended',
      env: ENV,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('account_inactive');
  });

  it('stops repeated attempts for one address', async () => {
    const user = await createUser();
    await resetRateLimit(db, RATE_LIMITS.signInByEmail, user.email);

    let lastAllowed = true;
    for (let attempt = 0; attempt < RATE_LIMITS.signInByEmail.limit + 1; attempt += 1) {
      const result = await signIn(db, {
        email: user.email,
        password: 'wrong-password-attempt',
        ipHash: `ip-bruteforce-${attempt}`,
        env: ENV,
      });
      lastAllowed = result.ok || result.code !== 'rate_limited';
    }

    expect(lastAllowed).toBe(false);
  });
});

describe('session lifecycle', () => {
  it('rejects revoked sessions', async () => {
    const user = await createUser();
    const session = await createSession(db, { userId: user.id });
    expect((await resolveSession(db, session.token)).status).toBe('active');

    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.id, session.record.id));

    expect((await resolveSession(db, session.token)).status).toBe('revoked');
  });

  it('rejects expired sessions and sessions of inactive accounts', async () => {
    const user = await createUser();
    const shortLived = await createSession(db, {
      userId: user.id,
      policy: { idleTimeoutMs: 1_000, absoluteTimeoutMs: 1_000, renewAfterMs: 500 },
    });
    const later = new Date(Date.now() + 5_000);
    expect((await resolveSession(db, shortLived.token, { now: later })).status).toBe('expired');

    const active = await createSession(db, { userId: user.id });
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, user.id));
    expect((await resolveSession(db, active.token)).status).toBe('inactive_user');
  });

  it('revokes sessions when an administrator suspends an account', async () => {
    const owner = await createUser({ role: 'owner' });
    const target = await createUser();
    const session = await createSession(db, { userId: target.id });

    const result = await setUserStatus(db, {
      actor: actorFor(owner, 'owner'),
      userId: target.id,
      status: 'suspended',
    });
    expect(result.ok).toBe(true);
    expect((await resolveSession(db, session.token)).status).toBe('revoked');
  });

  it('refuses status changes from ordinary members', async () => {
    const member = await createUser();
    const target = await createUser();
    const result = await setUserStatus(db, {
      actor: actorFor(member, 'member'),
      userId: target.id,
      status: 'suspended',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('forbidden');
  });
});

describe('email verification', () => {
  it('confirms the address once and refuses a reused link', async () => {
    const email = nextEmail('verify');
    const registration = await registerUser(db, {
      email,
      displayName: 'Verify Me',
      password: PASSWORD,
      ipHash: 'ip-verify',
      env: ENV,
    });
    expect(registration.ok).toBe(true);

    const token = await outboxToken(email, 'verify_email', /verify-email\?token=([A-Za-z0-9_-]+)/);
    const first = await verifyEmailToken(db, { token });
    expect(first.ok).toBe(true);

    const [row] = await db.select().from(users).where(eq(users.email, email));
    expect(row?.emailVerifiedAt).toBeInstanceOf(Date);

    const second = await verifyEmailToken(db, { token });
    expect(second.ok).toBe(false);
    if (second.ok) return;
    expect(second.code).toBe('invalid_token');
  });
});

describe('password reset', () => {
  it('completes a reset, revokes old sessions and invalidates the link', async () => {
    const email = nextEmail('reset');
    const registration = await registerUser(db, {
      email,
      displayName: 'Reset Me',
      password: PASSWORD,
      ipHash: 'ip-reset-register',
      env: ENV,
    });
    expect(registration.ok).toBe(true);
    if (!registration.ok) return;

    const oldSession = await createSession(db, { userId: registration.userId });

    const request = await requestPasswordReset(db, {
      email,
      ipHash: 'ip-reset-request',
      env: ENV,
    });
    expect(request.ok).toBe(true);
    if (!request.ok) return;
    expect(request.message).toMatch(/if an account exists/i);

    const token = await outboxToken(
      email,
      'password_reset',
      /reset-password\?token=([A-Za-z0-9_-]+)/,
    );
    const completed = await completePasswordReset(db, {
      token,
      password: 'a brand new passphrase for testing',
      ipHash: 'ip-reset-complete',
    });
    expect(completed.ok).toBe(true);

    expect((await resolveSession(db, oldSession.token)).status).toBe('revoked');

    const signInWithNewPassword = await signIn(db, {
      email,
      password: 'a brand new passphrase for testing',
      ipHash: 'ip-reset-signin',
      env: ENV,
    });
    expect(signInWithNewPassword.ok).toBe(true);

    const reused = await completePasswordReset(db, {
      token,
      password: 'yet another long passphrase',
      ipHash: 'ip-reset-reuse',
    });
    expect(reused.ok).toBe(false);
  });

  it('answers identically for an address that does not exist', async () => {
    const request = await requestPasswordReset(db, {
      email: nextEmail('missing'),
      ipHash: 'ip-reset-missing',
      env: ENV,
    });
    expect(request.ok).toBe(true);
    if (!request.ok) return;
    expect(request.message).toMatch(/if an account exists/i);
  });
});

describe('password change', () => {
  it('rejects a wrong current password and rotates sessions on success', async () => {
    const user = await createUser();
    const session = await createSession(db, { userId: user.id });

    const wrong = await changePassword(db, {
      userId: user.id,
      currentPassword: 'not-the-current-password',
      newPassword: 'a different long passphrase',
    });
    expect(wrong.ok).toBe(false);

    const changed = await changePassword(db, {
      userId: user.id,
      currentPassword: PASSWORD,
      newPassword: 'a different long passphrase',
    });
    expect(changed.ok).toBe(true);
    if (!changed.ok) return;

    expect((await resolveSession(db, session.token)).status).toBe('revoked');
    expect((await resolveSession(db, changed.sessionToken)).status).toBe('active');
  });
});

describe('account deactivation', () => {
  it('ends sessions and blocks further sign in', async () => {
    const user = await createUser();
    const session = await createSession(db, { userId: user.id });

    const result = await deactivateAccount(db, {
      userId: user.id,
      password: PASSWORD,
    });
    expect(result.ok).toBe(true);
    expect((await resolveSession(db, session.token)).status).toBe('revoked');

    const attempt = await signIn(db, {
      email: user.email,
      password: PASSWORD,
      ipHash: 'ip-deactivated',
      env: ENV,
    });
    expect(attempt.ok).toBe(false);
  });
});

describe('platform role assignment', () => {
  it('lets an owner promote a member and records the change', async () => {
    const owner = await createUser({ role: 'owner' });
    const target = await createUser();

    const result = await changePlatformRole(db, {
      actor: actorFor(owner, 'owner'),
      userId: target.id,
      role: 'reviewer',
    });
    expect(result.ok).toBe(true);

    const [row] = await db.select().from(users).where(eq(users.id, target.id));
    expect(row?.platformRole).toBe('reviewer');
  });

  it('refuses self-promotion, owner grants and admin actors', async () => {
    const owner = await createUser({ role: 'owner' });
    const admin = await createUser({ role: 'admin' });
    const member = await createUser();

    const selfPromotion = await changePlatformRole(db, {
      actor: actorFor(member, 'member'),
      userId: member.id,
      role: 'admin',
    });
    expect(selfPromotion.ok).toBe(false);

    const ownerGrant = await changePlatformRole(db, {
      actor: actorFor(owner, 'owner'),
      userId: member.id,
      role: 'owner',
    });
    expect(ownerGrant.ok).toBe(false);
    if (ownerGrant.ok) return;
    expect(ownerGrant.code).toBe('forbidden');

    const adminAttempt = await changePlatformRole(db, {
      actor: actorFor(admin, 'admin'),
      userId: member.id,
      role: 'reviewer',
    });
    expect(adminAttempt.ok).toBe(false);
  });

  it('refuses to demote another owner', async () => {
    const owner = await createUser({ role: 'owner' });
    const otherOwner = await createUser({ role: 'owner' });

    const result = await changePlatformRole(db, {
      actor: actorFor(owner, 'owner'),
      userId: otherOwner.id,
      role: 'member',
    });
    expect(result.ok).toBe(false);
  });
});

describe('database-backed rate limiting', () => {
  it('increments atomically and resets after the window', async () => {
    const identifier = nextEmail('ratelimit');
    const now = new Date('2026-01-01T00:00:00Z');

    const decisions = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      decisions.push(
        await consumeRateLimit(db, RATE_LIMITS.register, identifier, {
          now,
          cleanupProbability: 0,
        }),
      );
    }

    expect(decisions.map((decision) => decision.allowed)).toEqual([true, true, true, true]);
    expect(decisions[3]?.remaining).toBe(RATE_LIMITS.register.limit - 4);

    const afterWindow = await consumeRateLimit(db, RATE_LIMITS.register, identifier, {
      now: new Date(now.getTime() + RATE_LIMITS.register.windowMs + 1_000),
      cleanupProbability: 0,
    });
    expect(afterWindow.allowed).toBe(true);
    expect(afterWindow.remaining).toBe(RATE_LIMITS.register.limit - 1);
  });

  it('counts concurrent increments without losing updates', async () => {
    const identifier = nextEmail('concurrent');
    const now = new Date('2026-02-01T00:00:00Z');

    await Promise.all(
      Array.from({ length: 10 }, () =>
        consumeRateLimit(db, RATE_LIMITS.invitationAccept, identifier, {
          now,
          cleanupProbability: 0,
        }),
      ),
    );

    const [row] = await db
      .select({ count: rateLimitBuckets.count })
      .from(rateLimitBuckets)
      .where(eq(rateLimitBuckets.key, buildRateLimitKey(RATE_LIMITS.invitationAccept, identifier)));

    expect(row?.count).toBe(10);
  });
});
