/**
 * Provider verification.
 *
 * Verification is a statement about the organisation's claim to be a funding
 * provider. It is granted by a platform administrator and can be suspended or
 * revoked; it is never something a provider member can grant to themselves. A
 * verified provider still cannot publish a programme: each opportunity keeps its
 * own source verification and publication review.
 */
import { and, asc, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  fundingProviders,
  opportunitySources,
  organisationMembers,
  organisations,
  providerAccounts,
  providerVerificationEvents,
  users,
} from '@/server/db/schema';
import type { OrganisationMemberRole, ProviderType } from '@/server/db/schema/enums';
import {
  authorizeOrganisation,
  authorizePlatform,
  canOrganisation,
  type Actor,
} from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  NOTIFICATION_TYPES,
  notify,
  notifyMany,
  type NotificationType,
} from '@/modules/notifications/in-app';
import {
  PROVIDER_ORGANISATION_TYPES,
  PROVIDER_VERIFICATION_VALID_DAYS,
  isVerifiedProvider,
} from './access';

export { PROVIDER_ORGANISATION_TYPES };

export type VerificationOutcome =
  | { ok: true; status: string; notice?: string }
  | { ok: false; code: string; message: string; fieldErrors?: Record<string, string[]> };

const PROVIDER_TYPE_BY_ORGANISATION: Record<string, ProviderType> = {
  government: 'government',
  foundation: 'foundation',
  investor: 'investor',
  university: 'university',
  research_institute: 'university',
  ngo: 'ngo',
  hospital: 'foundation',
  cooperative: 'intermediary',
  other: 'other',
  startup: 'other',
  sme: 'other',
  individual: 'other',
};

export function providerTypeForOrganisation(type: string): ProviderType {
  return PROVIDER_TYPE_BY_ORGANISATION[type] ?? 'other';
}

export function canBeProvider(type: string): boolean {
  return (PROVIDER_ORGANISATION_TYPES as readonly string[]).includes(type);
}

async function uniqueProviderSlug(db: AppDatabase, base: string): Promise<string> {
  const [existing] = await db
    .select({ slug: fundingProviders.slug })
    .from(fundingProviders)
    .where(eq(fundingProviders.slug, base))
    .limit(1);
  if (!existing) return base;

  for (let suffix = 2; suffix <= 50; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    const [taken] = await db
      .select({ slug: fundingProviders.slug })
      .from(fundingProviders)
      .where(eq(fundingProviders.slug, candidate))
      .limit(1);
    if (!taken) return candidate;
  }

  return `${base}-${Date.now().toString(36)}`;
}

async function organisationAdmins(db: AppDatabase, organisationId: string): Promise<string[]> {
  const roles: OrganisationMemberRole[] = ['owner', 'admin'];
  const rows = await db
    .select({ userId: organisationMembers.userId })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, organisationId),
        eq(organisationMembers.status, 'active'),
        inArray(organisationMembers.role, roles),
      ),
    );
  return rows.map((row) => row.userId);
}

/** Platform users who may decide verification claims. */
async function verificationStaff(db: AppDatabase): Promise<string[]> {
  const rows = await db
    .select({ userId: users.id })
    .from(users)
    .where(
      and(
        inArray(users.platformRole, ['admin', 'owner']),
        eq(users.status, 'active'),
        isNull(users.deletedAt),
      ),
    );
  return rows.map((row) => row.userId);
}

export type ProviderVerificationView = {
  account: typeof providerAccounts.$inferSelect | null;
  events: (typeof providerVerificationEvents.$inferSelect & { actorName: string | null })[];
  verified: boolean;
  canSubmit: boolean;
  /** Defaults for the claim form, taken from the organisation while no account exists. */
  organisationWebsiteUrl: string | null;
  organisationDescription: string | null;
};

export async function loadProviderVerification(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; now?: Date },
): Promise<ProviderVerificationView> {
  authorizeOrganisation(input.actor, input.organisationId, 'provider.read');

  const [organisation] = await db
    .select({
      websiteUrl: organisations.websiteUrl,
      description: organisations.description,
    })
    .from(organisations)
    .where(eq(organisations.id, input.organisationId))
    .limit(1);

  const [account] = await db
    .select()
    .from(providerAccounts)
    .where(eq(providerAccounts.organisationId, input.organisationId))
    .limit(1);

  if (!account) {
    return {
      account: null,
      events: [],
      verified: false,
      canSubmit: canOrganisation(
        input.actor.memberships.find(
          (membership) =>
            membership.organisationId === input.organisationId && membership.status === 'active',
        )?.role ?? 'member',
        'provider.verification.submit',
      ),
      organisationWebsiteUrl: organisation?.websiteUrl ?? null,
      organisationDescription: organisation?.description ?? null,
    };
  }

  const events = await db
    .select({
      event: providerVerificationEvents,
      actorName: users.displayName,
    })
    .from(providerVerificationEvents)
    .leftJoin(users, eq(users.id, providerVerificationEvents.actorUserId))
    .where(eq(providerVerificationEvents.providerAccountId, account.id))
    .orderBy(desc(providerVerificationEvents.createdAt))
    .limit(50);

  const role =
    input.actor.memberships.find(
      (membership) =>
        membership.organisationId === input.organisationId && membership.status === 'active',
    )?.role ?? 'member';

  return {
    account,
    events: events.map((row) => ({ ...row.event, actorName: row.actorName ?? null })),
    verified: isVerifiedProvider(account, input.now ?? new Date()),
    canSubmit: canOrganisation(role, 'provider.verification.submit'),
    organisationWebsiteUrl: organisation?.websiteUrl ?? null,
    organisationDescription: organisation?.description ?? null,
  };
}

/**
 * Claims the provider account for an organisation, or resubmits an existing
 * claim. The public funding-provider record and its own source are created once
 * and then kept in step with the organisation's stated identity.
 */
export async function submitProviderVerification(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    providerType?: ProviderType;
    websiteUrl?: string | null;
    description?: string | null;
    evidenceReference: string;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<VerificationOutcome> {
  authorizeOrganisation(input.actor, input.organisationId, 'provider.verification.submit');

  const now = input.now ?? new Date();
  const limit = await consumeRateLimit(
    db,
    RATE_LIMITS.providerVerification,
    `organisation:${input.organisationId}`,
    { now },
  );
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const evidence = input.evidenceReference.trim();
  if (evidence.length < 10) {
    return {
      ok: false,
      code: 'validation',
      message: 'Describe the evidence you can provide.',
      fieldErrors: {
        evidenceReference: ['Give at least 10 characters, for example a registration number.'],
      },
    };
  }

  const [organisation] = await db
    .select()
    .from(organisations)
    .where(and(eq(organisations.id, input.organisationId), isNull(organisations.deletedAt)))
    .limit(1);

  if (!organisation) return { ok: false, code: 'not_found', message: 'Organisation not found.' };

  if (!canBeProvider(organisation.type)) {
    return {
      ok: false,
      code: 'validation',
      message: `A ${organisation.type.replace(/_/g, ' ')} organisation cannot claim a provider account.`,
      fieldErrors: { providerType: ['This organisation type cannot act as a funding provider.'] },
    };
  }

  const website = (input.websiteUrl ?? organisation.websiteUrl ?? '').trim();
  if (website && !/^https?:\/\//i.test(website)) {
    return {
      ok: false,
      code: 'validation',
      message: 'Use a full http(s) address for the official website.',
      fieldErrors: { websiteUrl: ['Use a full http(s) address.'] },
    };
  }

  const [existing] = await db
    .select()
    .from(providerAccounts)
    .where(eq(providerAccounts.organisationId, organisation.id))
    .limit(1);

  const providerType = input.providerType ?? providerTypeForOrganisation(organisation.type);
  let accountId: string;
  let statusFrom: string | null = null;

  if (existing) {
    accountId = existing.id;
    statusFrom = existing.status;
    const wasVerified = isVerifiedProvider(existing, now);

    await db
      .update(providerAccounts)
      .set({
        status: 'pending_review',
        statusChangedAt: now,
        submittedAt: now,
        evidenceReference: evidence,
        // A verified provider that changes identity details has to be checked
        // again; the previous verification stays in the event history.
        verifiedAt: wasVerified ? existing.verifiedAt : null,
        verifiedByUserId: wasVerified ? existing.verifiedByUserId : null,
        reviewNote: null,
        updatedAt: now,
      })
      .where(eq(providerAccounts.id, existing.id));

    await db
      .update(fundingProviders)
      .set({
        type: providerType,
        websiteUrl: website || null,
        description: input.description?.trim() || organisation.description || null,
        updatedAt: now,
      })
      .where(eq(fundingProviders.id, existing.providerId));
  } else {
    const providerSlug = await uniqueProviderSlug(db, organisation.slug);
    const [provider] = await db
      .insert(fundingProviders)
      .values({
        name: organisation.name,
        slug: providerSlug,
        type: providerType,
        countryCode: organisation.countryCode,
        websiteUrl: website || null,
        description: input.description?.trim() || organisation.description || null,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: fundingProviders.id });

    if (!provider) {
      return { ok: false, code: 'conflict', message: 'The provider account could not be created.' };
    }

    const [account] = await db
      .insert(providerAccounts)
      .values({
        organisationId: organisation.id,
        providerId: provider.id,
        status: 'pending_review',
        statusChangedAt: now,
        submittedAt: now,
        evidenceReference: evidence,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: providerAccounts.id });

    if (!account) {
      return { ok: false, code: 'conflict', message: 'The provider account could not be created.' };
    }
    accountId = account.id;

    // Provider-managed programmes still need provenance. This source is the
    // provider's own channel; it is not marked official until staff verify it.
    await db.insert(opportunitySources).values({
      providerId: provider.id,
      name: `${organisation.name} official programme page`,
      kind: 'official_portal',
      url: website || `https://caravan.local/providers/${providerSlug}`,
      description: 'Declared by the provider when claiming its CARAVAN account.',
      countryCode: organisation.countryCode,
      isOfficial: false,
      accessMethod: 'manual',
      createdByUserId: input.actor.userId,
      createdAt: now,
      updatedAt: now,
    });
  }

  await db.insert(providerVerificationEvents).values({
    providerAccountId: accountId,
    organisationId: organisation.id,
    actorUserId: input.actor.userId,
    action: 'submitted',
    statusFrom: (statusFrom as never) ?? null,
    statusTo: 'pending_review',
    note: statusFrom === 'verified' ? 'Identity details changed; re-verification requested.' : null,
    evidenceReference: evidence,
    createdAt: now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'provider.verification.submitted',
    entityType: 'provider_account',
    entityId: accountId,
    organisationId: organisation.id,
    metadata: { providerType, statusFrom },
    ipHash: input.ipHash ?? null,
  });

  const staff = await verificationStaff(db);
  await notifyMany(db, staff, {
    type: NOTIFICATION_TYPES.providerVerificationSubmitted,
    title: 'Provider verification awaiting review',
    body: `${organisation.name} submitted a provider verification claim.`,
    entityType: 'provider_account',
    entityId: accountId,
    excludeUserId: input.actor.userId,
    now,
  });

  return {
    ok: true,
    status: 'pending_review',
    notice:
      'Claim submitted. A platform administrator reviews it before any programme can be published.',
  };
}

const VERIFICATION_NOTIFICATION: Record<
  'approved' | 'rejected' | 'suspended' | 'reinstated' | 'revoked',
  NotificationType
> = {
  approved: NOTIFICATION_TYPES.providerVerificationApproved,
  rejected: NOTIFICATION_TYPES.providerVerificationRejected,
  suspended: NOTIFICATION_TYPES.providerVerificationSuspended,
  reinstated: NOTIFICATION_TYPES.providerVerificationReinstated,
  revoked: NOTIFICATION_TYPES.providerVerificationRevoked,
};

export type VerificationQueueRow = {
  accountId: string;
  organisationId: string;
  organisationName: string;
  organisationSlug: string;
  providerName: string;
  providerType: string;
  status: string;
  submittedAt: Date | null;
  evidenceReference: string | null;
  websiteUrl: string | null;
  countryCode: string | null;
};

export async function listVerificationQueue(
  db: AppDatabase,
  actor: Actor,
): Promise<VerificationQueueRow[]> {
  authorizePlatform(actor, 'platform.providers.verify');

  const rows = await db
    .select({
      account: providerAccounts,
      organisationName: organisations.name,
      organisationSlug: organisations.slug,
      providerName: fundingProviders.name,
      providerType: fundingProviders.type,
      websiteUrl: fundingProviders.websiteUrl,
      countryCode: fundingProviders.countryCode,
    })
    .from(providerAccounts)
    .innerJoin(organisations, eq(organisations.id, providerAccounts.organisationId))
    .innerJoin(fundingProviders, eq(fundingProviders.id, providerAccounts.providerId))
    .where(inArray(providerAccounts.status, ['pending_review', 'verified', 'suspended', 'expired']))
    .orderBy(asc(providerAccounts.submittedAt));

  return rows.map((row) => ({
    accountId: row.account.id,
    organisationId: row.account.organisationId,
    organisationName: row.organisationName,
    organisationSlug: row.organisationSlug,
    providerName: row.providerName,
    providerType: row.providerType,
    status: row.account.status,
    submittedAt: row.account.submittedAt,
    evidenceReference: row.account.evidenceReference,
    websiteUrl: row.websiteUrl,
    countryCode: row.countryCode,
  }));
}

async function decide(
  db: AppDatabase,
  input: {
    actor: Actor;
    accountId: string;
    action: 'approved' | 'rejected' | 'suspended' | 'reinstated' | 'revoked';
    statusTo: 'verified' | 'rejected' | 'suspended' | 'unverified';
    allowedFrom: readonly string[];
    note: string;
    now: Date;
    ipHash?: string | null;
    requireNote: boolean;
  },
): Promise<VerificationOutcome> {
  authorizePlatform(input.actor, 'platform.providers.verify');

  const [account] = await db
    .select()
    .from(providerAccounts)
    .where(eq(providerAccounts.id, input.accountId))
    .limit(1);

  if (!account) return { ok: false, code: 'not_found', message: 'Provider account not found.' };

  // A platform administrator who is also a member of the claiming organisation
  // must not decide its claim, even though they hold the platform permission.
  const conflict = input.actor.memberships.some(
    (membership) =>
      membership.organisationId === account.organisationId && membership.status === 'active',
  );
  if (conflict) {
    return {
      ok: false,
      code: 'conflict',
      message: 'You cannot decide a verification claim for an organisation you belong to.',
    };
  }

  if (!input.allowedFrom.includes(account.status)) {
    return {
      ok: false,
      code: 'conflict',
      message: `A ${account.status.replace(/_/g, ' ')} provider cannot be ${input.action}.`,
    };
  }

  const note = input.note.trim();
  if (input.requireNote && note.length < 5) {
    return {
      ok: false,
      code: 'validation',
      message: 'Record a short reason so the decision is auditable.',
      fieldErrors: { note: ['Add a short reason.'] },
    };
  }

  const now = input.now;
  const expiresAt =
    input.statusTo === 'verified'
      ? new Date(now.getTime() + PROVIDER_VERIFICATION_VALID_DAYS * 24 * 60 * 60 * 1000)
      : account.expiresAt;

  await db
    .update(providerAccounts)
    .set({
      status: input.statusTo,
      statusChangedAt: now,
      verifiedAt: input.statusTo === 'verified' ? now : null,
      verifiedByUserId: input.statusTo === 'verified' ? input.actor.userId : null,
      lastVerifiedAt: input.statusTo === 'verified' ? now : account.lastVerifiedAt,
      expiresAt,
      reviewNote: note || account.reviewNote,
      updatedAt: now,
    })
    .where(eq(providerAccounts.id, account.id));

  await db.insert(providerVerificationEvents).values({
    providerAccountId: account.id,
    organisationId: account.organisationId,
    actorUserId: input.actor.userId,
    action: input.action,
    statusFrom: account.status,
    statusTo: input.statusTo,
    note: note || null,
    createdAt: now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: `provider.verification.${input.action}`,
    entityType: 'provider_account',
    entityId: account.id,
    organisationId: account.organisationId,
    metadata: { from: account.status, to: input.statusTo },
    ipHash: input.ipHash ?? null,
  });

  const admins = await organisationAdmins(db, account.organisationId);
  await notifyMany(db, admins, {
    type: VERIFICATION_NOTIFICATION[input.action],
    title:
      input.statusTo === 'verified'
        ? 'Provider verification approved'
        : input.statusTo === 'rejected'
          ? 'Provider verification rejected'
          : input.statusTo === 'suspended'
            ? 'Provider verification suspended'
            : 'Provider verification updated',
    body: note || null,
    entityType: 'provider_account',
    entityId: account.id,
    excludeUserId: input.actor.userId,
    now,
  });

  return { ok: true, status: input.statusTo, notice: `Provider ${input.action}.` };
}

export async function approveProviderVerification(
  db: AppDatabase,
  input: { actor: Actor; accountId: string; note?: string; now?: Date; ipHash?: string | null },
): Promise<VerificationOutcome> {
  return decide(db, {
    actor: input.actor,
    accountId: input.accountId,
    action: 'approved',
    statusTo: 'verified',
    allowedFrom: ['pending_review', 'rejected', 'expired'],
    note: input.note ?? '',
    now: input.now ?? new Date(),
    ipHash: input.ipHash,
    requireNote: false,
  });
}

export async function rejectProviderVerification(
  db: AppDatabase,
  input: { actor: Actor; accountId: string; note: string; now?: Date; ipHash?: string | null },
): Promise<VerificationOutcome> {
  return decide(db, {
    actor: input.actor,
    accountId: input.accountId,
    action: 'rejected',
    statusTo: 'rejected',
    allowedFrom: ['pending_review'],
    note: input.note,
    now: input.now ?? new Date(),
    ipHash: input.ipHash,
    requireNote: true,
  });
}

export async function suspendProviderVerification(
  db: AppDatabase,
  input: { actor: Actor; accountId: string; note: string; now?: Date; ipHash?: string | null },
): Promise<VerificationOutcome> {
  return decide(db, {
    actor: input.actor,
    accountId: input.accountId,
    action: 'suspended',
    statusTo: 'suspended',
    allowedFrom: ['verified', 'expired'],
    note: input.note,
    now: input.now ?? new Date(),
    ipHash: input.ipHash,
    requireNote: true,
  });
}

export async function reinstateProviderVerification(
  db: AppDatabase,
  input: { actor: Actor; accountId: string; note: string; now?: Date; ipHash?: string | null },
): Promise<VerificationOutcome> {
  return decide(db, {
    actor: input.actor,
    accountId: input.accountId,
    action: 'reinstated',
    statusTo: 'verified',
    allowedFrom: ['suspended', 'expired'],
    note: input.note,
    now: input.now ?? new Date(),
    ipHash: input.ipHash,
    requireNote: true,
  });
}

export async function revokeProviderVerification(
  db: AppDatabase,
  input: { actor: Actor; accountId: string; note: string; now?: Date; ipHash?: string | null },
): Promise<VerificationOutcome> {
  return decide(db, {
    actor: input.actor,
    accountId: input.accountId,
    action: 'revoked',
    statusTo: 'unverified',
    allowedFrom: ['verified', 'suspended', 'expired', 'rejected'],
    note: input.note,
    now: input.now ?? new Date(),
    ipHash: input.ipHash,
    requireNote: true,
  });
}

/** Marks verified accounts past their expiry as expired. Safe to call repeatedly. */
export async function expireProviderVerifications(
  db: AppDatabase,
  options: { now?: Date } = {},
): Promise<{ expired: number }> {
  const now = options.now ?? new Date();
  const rows = await db
    .select()
    .from(providerAccounts)
    .where(eq(providerAccounts.status, 'verified'));

  let expired = 0;
  for (const account of rows) {
    if (!account.expiresAt || account.expiresAt.getTime() > now.getTime()) continue;
    await db
      .update(providerAccounts)
      .set({ status: 'expired', statusChangedAt: now, updatedAt: now })
      .where(eq(providerAccounts.id, account.id));
    await db.insert(providerVerificationEvents).values({
      providerAccountId: account.id,
      organisationId: account.organisationId,
      actorUserId: null,
      action: 'expired',
      statusFrom: 'verified',
      statusTo: 'expired',
      note: 'Verification expiry reached.',
      createdAt: now,
    });
    expired += 1;
  }
  return { expired };
}

export async function notifyProviderMember(
  db: AppDatabase,
  userId: string,
  input: { type: NotificationType; title: string; body?: string; entityId?: string; now?: Date },
): Promise<void> {
  await notify(db, {
    userId,
    type: input.type,
    title: input.title,
    body: input.body ?? null,
    entityType: 'provider_account',
    entityId: input.entityId ?? null,
    now: input.now,
  });
}
