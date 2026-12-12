import { and, count, eq, isNull, sql } from 'drizzle-orm';
import {
  countries,
  organisationInvitations,
  organisationMembers,
  organisations,
  users,
} from '@/server/db/schema';
import type { OrganisationMemberRole, OrganisationType } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import { appBaseUrl } from '@/lib/app-url';
import { recordAuditEvent } from '@/modules/audit/audit';
import { buildEmailBody, sendEmail, type EmailDelivery } from '@/modules/notifications/email';
import {
  AuthorisationError,
  authorizeOrganisation,
  getOrganisationRole,
  type Actor,
} from '@/modules/identity/permissions';
import { consumeRateLimit, RATE_LIMITS, retryAfterMessage } from '@/modules/identity/rate-limit';
import { resolvePlanContexts, seatAllowance } from '@/modules/billing/allowances';
import { countLiveUsage, withUsageLock } from '@/modules/billing/usage';
import { generateOpaqueToken, hashToken } from '@/modules/identity/tokens';
import {
  invitationInputSchema,
  organisationInputSchema,
  slugifyOrganisationName,
} from './validation';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const UNKNOWN_COUNTRY_FAILURE: OrgFailure = {
  ok: false,
  code: 'validation',
  message: 'Check the highlighted fields.',
  fieldErrors: { countryCode: ['Choose a country from the list.'] },
};

/** The country column is a foreign key, so check it here to answer with a field error. */
async function countryExists(db: AppDatabase, code: string): Promise<boolean> {
  const [row] = await db
    .select({ code: countries.code })
    .from(countries)
    .where(eq(countries.code, code))
    .limit(1);
  return Boolean(row);
}

export class OrganisationNotFoundError extends Error {
  constructor() {
    super('Organisation not found.');
    this.name = 'OrganisationNotFoundError';
  }
}

export type OrgErrorCode =
  | 'validation'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'last_owner'
  | 'rate_limited'
  | 'limit_reached';

export type OrgFailure = {
  ok: false;
  code: OrgErrorCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
  /** Present when the refusal is a seat ceiling, so the page can explain it. */
  seats?: { used: number; limit: number };
};

export type OrganisationSummary = {
  id: string;
  name: string;
  slug: string;
  type: OrganisationType;
  countryCode: string;
  role: OrganisationMemberRole;
  memberCount: number;
};

export type OrganisationDetail = OrganisationSummary & {
  description: string | null;
  websiteUrl: string | null;
  registrationNumber: string | null;
  verifiedAt: Date | null;
  createdAt: Date;
};

export type MemberView = {
  membershipId: string;
  userId: string;
  displayName: string;
  email: string;
  role: OrganisationMemberRole;
  status: 'invited' | 'active' | 'suspended' | 'removed';
  joinedAt: Date | null;
};

export type InvitationView = {
  id: string;
  email: string;
  role: OrganisationMemberRole;
  status: string;
  expiresAt: Date;
  createdAt: Date;
};

function fieldErrorsFrom(error: { issues: { path: PropertyKey[]; message: string }[] }) {
  const result: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    result[key] = [...(result[key] ?? []), issue.message];
  }
  return result;
}

function constraintName(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (typeof current !== 'object' || current === null) return null;
    const record = current as Record<string, unknown>;
    if (typeof record.constraint === 'string') return record.constraint;
    current = record.cause;
  }
  return null;
}

async function activeOwnerCount(db: AppDatabase, organisationId: string): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, organisationId),
        eq(organisationMembers.role, 'owner'),
        eq(organisationMembers.status, 'active'),
      ),
    );
  return Number(row?.total ?? 0);
}

async function uniqueSlug(db: AppDatabase, base: string): Promise<string> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`;
    const [existing] = await db
      .select({ id: organisations.id })
      .from(organisations)
      .where(eq(organisations.slug, candidate))
      .limit(1);
    if (!existing) return candidate;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export async function findOrganisationBySlug(
  db: AppDatabase,
  slug: string,
): Promise<{ id: string; name: string; slug: string } | null> {
  const [row] = await db
    .select({ id: organisations.id, name: organisations.name, slug: organisations.slug })
    .from(organisations)
    .where(and(eq(organisations.slug, slug), isNull(organisations.deletedAt)))
    .limit(1);
  return row ?? null;
}

/**
 * Loads an organisation the actor is allowed to see. Returns null for both
 * "missing" and "not a member" so an identifier cannot be probed for existence.
 */
export async function getOrganisationForActor(
  db: AppDatabase,
  actor: Actor,
  slug: string,
  permission:
    | 'org.read'
    | 'org.update'
    | 'org.members.manage'
    | 'org.audit.read'
    | 'org.security.read' = 'org.read',
): Promise<OrganisationDetail | null> {
  const [row] = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      slug: organisations.slug,
      type: organisations.type,
      countryCode: organisations.countryCode,
      description: organisations.description,
      websiteUrl: organisations.websiteUrl,
      registrationNumber: organisations.registrationNumber,
      verifiedAt: organisations.verifiedAt,
      createdAt: organisations.createdAt,
    })
    .from(organisations)
    .where(and(eq(organisations.slug, slug), isNull(organisations.deletedAt)))
    .limit(1);

  if (!row) return null;

  try {
    authorizeOrganisation(actor, row.id, permission);
  } catch (error) {
    if (error instanceof AuthorisationError) return null;
    throw error;
  }

  const role = getOrganisationRole(actor, row.id);
  if (!role) return null;

  const [members] = await db
    .select({ total: count() })
    .from(organisationMembers)
    .where(
      and(eq(organisationMembers.organisationId, row.id), eq(organisationMembers.status, 'active')),
    );

  return { ...row, role, memberCount: Number(members?.total ?? 0) };
}

export async function listOrganisationsForActor(
  db: AppDatabase,
  actor: Actor,
): Promise<OrganisationSummary[]> {
  const rows = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      slug: organisations.slug,
      type: organisations.type,
      countryCode: organisations.countryCode,
      role: organisationMembers.role,
    })
    .from(organisationMembers)
    .innerJoin(organisations, eq(organisations.id, organisationMembers.organisationId))
    .where(
      and(
        eq(organisationMembers.userId, actor.userId),
        eq(organisationMembers.status, 'active'),
        isNull(organisations.deletedAt),
      ),
    )
    .orderBy(organisations.name);

  const summaries: OrganisationSummary[] = [];
  for (const row of rows) {
    const [members] = await db
      .select({ total: count() })
      .from(organisationMembers)
      .where(
        and(
          eq(organisationMembers.organisationId, row.id),
          eq(organisationMembers.status, 'active'),
        ),
      );
    summaries.push({ ...row, memberCount: Number(members?.total ?? 0) });
  }
  return summaries;
}

export type CreateOrganisationResult =
  { ok: true; organisationId: string; slug: string } | OrgFailure;

export async function createOrganisation(
  db: AppDatabase,
  input: { actor: Actor; values: Record<string, unknown>; ipHash?: string | null; now?: Date },
): Promise<CreateOrganisationResult> {
  const parsed = organisationInputSchema.safeParse(input.values);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }

  if (!(await countryExists(db, parsed.data.countryCode))) {
    return UNKNOWN_COUNTRY_FAILURE;
  }

  const now = input.now ?? new Date();
  const slug = await uniqueSlug(db, slugifyOrganisationName(parsed.data.name));

  const created = await db.transaction(async (tx) => {
    const [organisation] = await tx
      .insert(organisations)
      .values({
        name: parsed.data.name,
        slug,
        type: parsed.data.type,
        countryCode: parsed.data.countryCode,
        description: parsed.data.description ?? null,
        websiteUrl: parsed.data.websiteUrl ?? null,
        registrationNumber: parsed.data.registrationNumber ?? null,
        createdByUserId: input.actor.userId,
      })
      .returning({ id: organisations.id, slug: organisations.slug });

    if (!organisation) {
      throw new Error('Organisation could not be created.');
    }

    await tx.insert(organisationMembers).values({
      organisationId: organisation.id,
      userId: input.actor.userId,
      role: 'owner',
      status: 'active',
      isPrimaryContact: true,
      joinedAt: now,
    });

    return organisation;
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'organisation.created',
    entityType: 'organisation',
    entityId: created.id,
    organisationId: created.id,
    metadata: { type: parsed.data.type, countryCode: parsed.data.countryCode },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, organisationId: created.id, slug: created.slug };
}

export async function updateOrganisation(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    values: Record<string, unknown>;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<{ ok: true } | OrgFailure> {
  const parsed = organisationInputSchema.safeParse(input.values);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }

  authorizeOrganisation(input.actor, input.organisationId, 'org.update');

  if (!(await countryExists(db, parsed.data.countryCode))) {
    return UNKNOWN_COUNTRY_FAILURE;
  }

  const now = input.now ?? new Date();

  await db
    .update(organisations)
    .set({
      name: parsed.data.name,
      type: parsed.data.type,
      countryCode: parsed.data.countryCode,
      description: parsed.data.description ?? null,
      websiteUrl: parsed.data.websiteUrl ?? null,
      registrationNumber: parsed.data.registrationNumber ?? null,
      updatedAt: now,
    })
    .where(eq(organisations.id, input.organisationId));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'organisation.updated',
    entityType: 'organisation',
    entityId: input.organisationId,
    organisationId: input.organisationId,
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

export async function listMembers(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string },
): Promise<MemberView[]> {
  authorizeOrganisation(input.actor, input.organisationId, 'org.read');

  const rows = await db
    .select({
      membershipId: organisationMembers.id,
      userId: users.id,
      displayName: users.displayName,
      email: users.email,
      role: organisationMembers.role,
      status: organisationMembers.status,
      joinedAt: organisationMembers.joinedAt,
    })
    .from(organisationMembers)
    .innerJoin(users, eq(users.id, organisationMembers.userId))
    .where(eq(organisationMembers.organisationId, input.organisationId))
    .orderBy(organisationMembers.createdAt);

  return rows.filter((row) => row.status !== 'removed');
}

export async function listInvitations(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; now?: Date },
): Promise<InvitationView[]> {
  authorizeOrganisation(input.actor, input.organisationId, 'org.members.manage');
  const now = input.now ?? new Date();

  const rows = await db
    .select({
      id: organisationInvitations.id,
      email: organisationInvitations.email,
      role: organisationInvitations.role,
      status: organisationInvitations.status,
      expiresAt: organisationInvitations.expiresAt,
      createdAt: organisationInvitations.createdAt,
    })
    .from(organisationInvitations)
    .where(
      and(
        eq(organisationInvitations.organisationId, input.organisationId),
        eq(organisationInvitations.status, 'pending'),
      ),
    )
    .orderBy(organisationInvitations.createdAt);

  return rows.map((row) => (row.expiresAt <= now ? { ...row, status: 'expired' } : row));
}

export type InviteMemberResult =
  { ok: true; delivery: EmailDelivery; invitationId: string } | OrgFailure;

export async function inviteMember(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    values: Record<string, unknown>;
    env?: Record<string, string | undefined>;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<InviteMemberResult> {
  authorizeOrganisation(input.actor, input.organisationId, 'org.members.manage');

  const now = input.now ?? new Date();
  const env = input.env ?? process.env;

  const limit = await consumeRateLimit(db, RATE_LIMITS.invitationCreate, input.actor.userId, {
    now,
    cleanupProbability: 0,
  });
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const parsed = invitationInputSchema.safeParse(input.values);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }

  const actorRole = getOrganisationRole(input.actor, input.organisationId);
  if (!actorRole) {
    throw new AuthorisationError();
  }
  if (parsed.data.role === 'admin' && actorRole !== 'owner') {
    return {
      ok: false,
      code: 'forbidden',
      message: 'Only an organisation owner can invite another admin.',
    };
  }

  const [organisation] = await db
    .select({ id: organisations.id, name: organisations.name, slug: organisations.slug })
    .from(organisations)
    .where(eq(organisations.id, input.organisationId))
    .limit(1);

  if (!organisation) {
    return { ok: false, code: 'not_found', message: 'Organisation not found.' };
  }

  const [existingMember] = await db
    .select({ id: organisationMembers.id })
    .from(organisationMembers)
    .innerJoin(users, eq(users.id, organisationMembers.userId))
    .where(
      and(
        eq(organisationMembers.organisationId, organisation.id),
        sql`lower(${users.email}) = ${parsed.data.email}`,
        eq(organisationMembers.status, 'active'),
      ),
    )
    .limit(1);

  if (existingMember) {
    return {
      ok: false,
      code: 'conflict',
      message: 'That person is already a member of this organisation.',
    };
  }

  const [existingInvitation] = await db
    .select({ id: organisationInvitations.id })
    .from(organisationInvitations)
    .where(
      and(
        eq(organisationInvitations.organisationId, organisation.id),
        sql`lower(${organisationInvitations.email}) = ${parsed.data.email}`,
        eq(organisationInvitations.status, 'pending'),
      ),
    )
    .limit(1);

  if (existingInvitation) {
    return {
      ok: false,
      code: 'conflict',
      message: 'An invitation is already pending for that email address.',
    };
  }

  // A seat is reserved by the invitation, not by the acceptance: otherwise a
  // five-seat plan could send out twenty invitations that all succeed later.
  // The check and the insert share a transaction holding the organisation's row
  // lock, so two administrators inviting at once cannot both take the last seat.
  const contexts = await resolvePlanContexts(db, {
    userId: input.actor.userId,
    organisationId: organisation.id,
    now,
  });

  const token = generateOpaqueToken();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);

  let invitationId: string;
  try {
    const created = await withUsageLock(
      db,
      { type: 'organisation', id: organisation.id },
      async (tx) => {
        const seats = seatAllowance(contexts, organisation.id, now);
        if (seats && typeof seats.limit === 'number') {
          const used = await countLiveUsage(tx, {
            subject: seats.subject,
            metric: 'organisation_seats',
          });
          if (used >= seats.limit) {
            return { kind: 'limit' as const, used, limit: seats.limit };
          }
        }

        const [row] = await tx
          .insert(organisationInvitations)
          .values({
            organisationId: organisation.id,
            email: parsed.data.email,
            role: parsed.data.role,
            tokenHash: hashToken(token),
            status: 'pending',
            invitedByUserId: input.actor.userId,
            expiresAt,
          })
          .returning({ id: organisationInvitations.id });

        return row ? { kind: 'created' as const, id: row.id } : { kind: 'missing' as const };
      },
    );

    if (created.kind === 'limit') {
      return {
        ok: false,
        code: 'limit_reached',
        message: `This organisation's plan has ${created.limit} seats and they are all in use.`,
        seats: { used: created.used, limit: created.limit },
      };
    }
    if (created.kind === 'missing') {
      return { ok: false, code: 'conflict', message: 'The invitation could not be created.' };
    }
    invitationId = created.id;
  } catch (error) {
    if (constraintName(error) === 'organisation_invitations_pending_key') {
      return {
        ok: false,
        code: 'conflict',
        message: 'An invitation is already pending for that email address.',
      };
    }
    throw error;
  }

  const baseUrl = appBaseUrl(env);
  const link = `${baseUrl}/invitations/${encodeURIComponent(token)}`;

  const delivery = await sendEmail(
    db,
    {
      to: parsed.data.email,
      kind: 'organisation_invitation',
      subject: `You are invited to join ${organisation.name} on CARAVAN`,
      text: buildEmailBody([
        `You have been invited to join ${organisation.name} on CARAVAN as ${parsed.data.role}.`,
        '',
        'Open the invitation:',
        link,
        '',
        'This invitation expires in 7 days. Sign in with this email address to accept it.',
      ]),
    },
    env,
  );

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'organisation.invitation_created',
    entityType: 'organisation_invitation',
    entityId: invitationId,
    organisationId: organisation.id,
    metadata: { role: parsed.data.role, delivered: delivery.delivered },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, delivery, invitationId };
}

export type InvitationLookup =
  | {
      ok: true;
      invitationId: string;
      organisationId: string;
      organisationName: string;
      organisationSlug: string;
      email: string;
      role: OrganisationMemberRole;
      expiresAt: Date;
      invitedByName: string | null;
    }
  | { ok: false; code: 'not_found' | 'expired' | 'responded'; message: string };

export async function lookupInvitation(
  db: AppDatabase,
  token: string,
  now: Date = new Date(),
): Promise<InvitationLookup> {
  const [row] = await db
    .select({
      id: organisationInvitations.id,
      organisationId: organisationInvitations.organisationId,
      email: organisationInvitations.email,
      role: organisationInvitations.role,
      status: organisationInvitations.status,
      expiresAt: organisationInvitations.expiresAt,
      organisationName: organisations.name,
      organisationSlug: organisations.slug,
      invitedByName: users.displayName,
    })
    .from(organisationInvitations)
    .innerJoin(organisations, eq(organisations.id, organisationInvitations.organisationId))
    .leftJoin(users, eq(users.id, organisationInvitations.invitedByUserId))
    .where(eq(organisationInvitations.tokenHash, hashToken(token)))
    .limit(1);

  if (!row) {
    return { ok: false, code: 'not_found', message: 'This invitation link is not valid.' };
  }
  if (row.status !== 'pending') {
    return {
      ok: false,
      code: 'responded',
      message: 'This invitation has already been used or withdrawn.',
    };
  }
  if (row.expiresAt <= now) {
    return {
      ok: false,
      code: 'expired',
      message: 'This invitation has expired. Ask for a new one.',
    };
  }

  return {
    ok: true,
    invitationId: row.id,
    organisationId: row.organisationId,
    organisationName: row.organisationName,
    organisationSlug: row.organisationSlug,
    email: row.email,
    role: row.role,
    expiresAt: row.expiresAt,
    invitedByName: row.invitedByName,
  };
}

export type AcceptInvitationResult =
  { ok: true; organisationSlug: string; alreadyMember: boolean } | OrgFailure;

export async function acceptInvitation(
  db: AppDatabase,
  input: {
    user: { id: string; email: string };
    token: string;
    ipHash?: string | null;
    now?: Date;
  },
): Promise<AcceptInvitationResult> {
  const now = input.now ?? new Date();

  const limit = await consumeRateLimit(
    db,
    RATE_LIMITS.invitationAccept,
    input.ipHash ?? input.user.id,
    { now, cleanupProbability: 0 },
  );
  if (!limit.allowed) {
    return { ok: false, code: 'rate_limited', message: retryAfterMessage(limit) };
  }

  const lookup = await lookupInvitation(db, input.token, now);
  if (!lookup.ok) {
    return {
      ok: false,
      code: lookup.code === 'expired' ? 'conflict' : 'not_found',
      message: lookup.message,
    };
  }

  if (lookup.email.toLowerCase() !== input.user.email.toLowerCase()) {
    return {
      ok: false,
      code: 'forbidden',
      message: `This invitation was sent to ${lookup.email}. Sign in with that address to accept it.`,
    };
  }

  const [existing] = await db
    .select({ id: organisationMembers.id, status: organisationMembers.status })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, lookup.organisationId),
        eq(organisationMembers.userId, input.user.id),
      ),
    )
    .limit(1);

  const alreadyMember = existing?.status === 'active';

  await db.transaction(async (tx) => {
    if (existing) {
      await tx
        .update(organisationMembers)
        .set({
          role: lookup.role,
          status: 'active',
          joinedAt: alreadyMember ? undefined : now,
          updatedAt: now,
        })
        .where(eq(organisationMembers.id, existing.id));
    } else {
      await tx.insert(organisationMembers).values({
        organisationId: lookup.organisationId,
        userId: input.user.id,
        role: lookup.role,
        status: 'active',
        joinedAt: now,
      });
    }

    await tx
      .update(organisationInvitations)
      .set({
        status: 'accepted',
        acceptedByUserId: input.user.id,
        respondedAt: now,
        updatedAt: now,
      })
      .where(eq(organisationInvitations.id, lookup.invitationId));
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.user.id,
    action: 'organisation.invitation_accepted',
    entityType: 'organisation_invitation',
    entityId: lookup.invitationId,
    organisationId: lookup.organisationId,
    metadata: { role: lookup.role, alreadyMember },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, organisationSlug: lookup.organisationSlug, alreadyMember };
}

export async function declineInvitation(
  db: AppDatabase,
  input: { user: { id: string; email: string }; token: string; now?: Date },
): Promise<{ ok: true } | OrgFailure> {
  const now = input.now ?? new Date();
  const lookup = await lookupInvitation(db, input.token, now);
  if (!lookup.ok) {
    return { ok: false, code: 'not_found', message: lookup.message };
  }
  if (lookup.email.toLowerCase() !== input.user.email.toLowerCase()) {
    return {
      ok: false,
      code: 'forbidden',
      message: 'Only the invited address can decline this invitation.',
    };
  }

  await db
    .update(organisationInvitations)
    .set({ status: 'declined', respondedAt: now, updatedAt: now })
    .where(eq(organisationInvitations.id, lookup.invitationId));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.user.id,
    action: 'organisation.invitation_declined',
    entityType: 'organisation_invitation',
    entityId: lookup.invitationId,
    organisationId: lookup.organisationId,
  });

  return { ok: true };
}

export async function revokeInvitation(
  db: AppDatabase,
  input: { actor: Actor; organisationId: string; invitationId: string; now?: Date },
): Promise<{ ok: true } | OrgFailure> {
  authorizeOrganisation(input.actor, input.organisationId, 'org.members.manage');
  const now = input.now ?? new Date();

  const updated = await db
    .update(organisationInvitations)
    .set({ status: 'revoked', respondedAt: now, updatedAt: now })
    .where(
      and(
        eq(organisationInvitations.id, input.invitationId),
        eq(organisationInvitations.organisationId, input.organisationId),
        eq(organisationInvitations.status, 'pending'),
      ),
    )
    .returning({ id: organisationInvitations.id });

  if (updated.length === 0) {
    return { ok: false, code: 'not_found', message: 'That invitation is no longer pending.' };
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'organisation.invitation_revoked',
    entityType: 'organisation_invitation',
    entityId: input.invitationId,
    organisationId: input.organisationId,
  });

  return { ok: true };
}

export async function changeMemberRole(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    membershipId: string;
    role: OrganisationMemberRole;
    now?: Date;
  },
): Promise<{ ok: true } | OrgFailure> {
  authorizeOrganisation(input.actor, input.organisationId, 'org.members.manage');

  const actorRole = getOrganisationRole(input.actor, input.organisationId);
  if (!actorRole) throw new AuthorisationError();

  if (input.role === 'owner' || input.role === 'admin') {
    if (actorRole !== 'owner') {
      return {
        ok: false,
        code: 'forbidden',
        message: 'Only an organisation owner can grant owner or admin access.',
      };
    }
  }

  const [member] = await db
    .select({
      id: organisationMembers.id,
      userId: organisationMembers.userId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.id, input.membershipId),
        eq(organisationMembers.organisationId, input.organisationId),
      ),
    )
    .limit(1);

  if (!member || member.status !== 'active') {
    return { ok: false, code: 'not_found', message: 'That member was not found.' };
  }
  if (member.userId === input.actor.userId) {
    return {
      ok: false,
      code: 'forbidden',
      message: 'You cannot change your own role. Ask another owner to do it.',
    };
  }
  if (member.role === 'owner' && actorRole !== 'owner') {
    return { ok: false, code: 'forbidden', message: 'Only an owner can change an owner role.' };
  }
  if (member.role === 'owner' && input.role !== 'owner') {
    const owners = await activeOwnerCount(db, input.organisationId);
    if (owners <= 1) {
      return {
        ok: false,
        code: 'last_owner',
        message: 'Transfer ownership before changing the last owner role.',
      };
    }
  }

  const now = input.now ?? new Date();
  await db
    .update(organisationMembers)
    .set({ role: input.role, updatedAt: now })
    .where(eq(organisationMembers.id, member.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'organisation.member_role_changed',
    entityType: 'organisation_member',
    entityId: member.id,
    organisationId: input.organisationId,
    metadata: { from: member.role, to: input.role, memberUserId: member.userId },
  });

  return { ok: true };
}

export async function removeMember(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    membershipId: string;
    now?: Date;
  },
): Promise<{ ok: true } | OrgFailure> {
  authorizeOrganisation(input.actor, input.organisationId, 'org.members.manage');

  const actorRole = getOrganisationRole(input.actor, input.organisationId);
  if (!actorRole) throw new AuthorisationError();

  const [member] = await db
    .select({
      id: organisationMembers.id,
      userId: organisationMembers.userId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.id, input.membershipId),
        eq(organisationMembers.organisationId, input.organisationId),
      ),
    )
    .limit(1);

  if (!member || member.status === 'removed') {
    return { ok: false, code: 'not_found', message: 'That member was not found.' };
  }
  if (member.userId === input.actor.userId) {
    return {
      ok: false,
      code: 'forbidden',
      message: 'Use "Leave organisation" to remove yourself.',
    };
  }
  if (member.role === 'owner' || member.role === 'admin') {
    if (actorRole !== 'owner') {
      return {
        ok: false,
        code: 'forbidden',
        message: 'Only an owner can remove an owner or admin.',
      };
    }
  }
  if (member.role === 'owner') {
    const owners = await activeOwnerCount(db, input.organisationId);
    if (owners <= 1) {
      return {
        ok: false,
        code: 'last_owner',
        message: 'Transfer ownership before removing the last owner.',
      };
    }
  }

  const now = input.now ?? new Date();
  await db
    .update(organisationMembers)
    .set({ status: 'removed', updatedAt: now })
    .where(eq(organisationMembers.id, member.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'organisation.member_removed',
    entityType: 'organisation_member',
    entityId: member.id,
    organisationId: input.organisationId,
    metadata: { memberUserId: member.userId, role: member.role },
  });

  return { ok: true };
}

export async function leaveOrganisation(
  db: AppDatabase,
  input: { userId: string; organisationId: string; now?: Date },
): Promise<{ ok: true } | OrgFailure> {
  const [member] = await db
    .select({
      id: organisationMembers.id,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.organisationId, input.organisationId),
        eq(organisationMembers.userId, input.userId),
      ),
    )
    .limit(1);

  if (!member || member.status !== 'active') {
    return { ok: false, code: 'not_found', message: 'You are not an active member.' };
  }
  if (member.role === 'owner') {
    const owners = await activeOwnerCount(db, input.organisationId);
    if (owners <= 1) {
      return {
        ok: false,
        code: 'last_owner',
        message: 'You are the only owner. Transfer ownership to another member before leaving.',
      };
    }
  }

  const now = input.now ?? new Date();
  await db
    .update(organisationMembers)
    .set({ status: 'removed', updatedAt: now })
    .where(eq(organisationMembers.id, member.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.userId,
    action: 'organisation.member_left',
    entityType: 'organisation_member',
    entityId: member.id,
    organisationId: input.organisationId,
    metadata: { role: member.role },
  });

  return { ok: true };
}

export async function transferOwnership(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    targetMembershipId: string;
    now?: Date;
  },
): Promise<{ ok: true } | OrgFailure> {
  const actorRole = getOrganisationRole(input.actor, input.organisationId);
  if (actorRole !== 'owner') {
    return {
      ok: false,
      code: 'forbidden',
      message: 'Only an organisation owner can transfer ownership.',
    };
  }

  const [target] = await db
    .select({
      id: organisationMembers.id,
      userId: organisationMembers.userId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(
      and(
        eq(organisationMembers.id, input.targetMembershipId),
        eq(organisationMembers.organisationId, input.organisationId),
      ),
    )
    .limit(1);

  if (!target || target.status !== 'active') {
    return { ok: false, code: 'not_found', message: 'That member was not found.' };
  }
  if (target.userId === input.actor.userId) {
    return { ok: false, code: 'conflict', message: 'You already own this organisation.' };
  }

  const now = input.now ?? new Date();

  await db.transaction(async (tx) => {
    await tx
      .update(organisationMembers)
      .set({ role: 'admin', updatedAt: now })
      .where(
        and(
          eq(organisationMembers.organisationId, input.organisationId),
          eq(organisationMembers.userId, input.actor.userId),
        ),
      );

    await tx
      .update(organisationMembers)
      .set({ role: 'owner', updatedAt: now })
      .where(eq(organisationMembers.id, target.id));
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'organisation.ownership_transferred',
    entityType: 'organisation_member',
    entityId: target.id,
    organisationId: input.organisationId,
    metadata: { from: input.actor.userId, to: target.userId },
  });

  return { ok: true };
}

export type PendingInvitationForUser = {
  invitationId: string;
  organisationName: string;
  organisationSlug: string;
  role: OrganisationMemberRole;
  expiresAt: Date;
  token: string;
};

/**
 * Pending invitations for an address. The raw token is not stored, so the
 * dashboard lists invitations without a link and points the user at the email.
 */
export async function listPendingInvitationsForEmail(
  db: AppDatabase,
  email: string,
  now: Date = new Date(),
): Promise<Omit<PendingInvitationForUser, 'token'>[]> {
  const rows = await db
    .select({
      invitationId: organisationInvitations.id,
      organisationName: organisations.name,
      organisationSlug: organisations.slug,
      role: organisationInvitations.role,
      expiresAt: organisationInvitations.expiresAt,
    })
    .from(organisationInvitations)
    .innerJoin(organisations, eq(organisations.id, organisationInvitations.organisationId))
    .where(
      and(
        sql`lower(${organisationInvitations.email}) = ${email.trim().toLowerCase()}`,
        eq(organisationInvitations.status, 'pending'),
      ),
    )
    .orderBy(organisationInvitations.createdAt);

  return rows.filter((row) => row.expiresAt > now);
}
