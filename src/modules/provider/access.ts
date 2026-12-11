/**
 * Provider-side access resolution.
 *
 * A provider account belongs to an organisation. Every provider read starts by
 * re-reading that membership from the database, so an organisation id or an
 * application id taken from a request can never reach another provider's
 * records. Applicant-side access stays in `workspace/applications`; this module
 * answers the different question "is this actor acting for the provider that
 * owns this programme?".
 */
import { and, asc, eq, inArray, isNull, or } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applications,
  fundingProviders,
  opportunities,
  organisationMembers,
  organisations,
  partnerAccessGrants,
  providerAccounts,
  providerReviewers,
  users,
} from '@/server/db/schema';

export type ProviderAccount = typeof providerAccounts.$inferSelect;

/** Organisation categories that can legitimately act as a funding provider. */
export const PROVIDER_ORGANISATION_TYPES: readonly OrganisationType[] = [
  'government',
  'foundation',
  'investor',
  'university',
  'research_institute',
  'ngo',
  'hospital',
  'cooperative',
  'other',
];
import type { OrganisationMemberRole, OrganisationType } from '@/server/db/schema/enums';
import {
  AuthorisationError,
  canOrganisation,
  getOrganisationRole,
  type Actor,
  type Permission,
} from '@/modules/identity/permissions';

export type ProviderOrganisationSummary = {
  organisationId: string;
  organisationSlug: string;
  organisationName: string;
  organisationType: string;
  providerId: string;
  providerName: string;
  providerSlug: string;
  status: ProviderAccount['status'];
  verifiedAt: Date | null;
  expiresAt: Date | null;
  role: OrganisationMemberRole;
  programmeCount: number;
  applicationCount: number;
};

export type ProviderContext = {
  account: ProviderAccount;
  organisation: {
    id: string;
    name: string;
    slug: string;
    type: string;
    countryCode: string;
    websiteUrl: string | null;
    description: string | null;
    registrationNumber: string | null;
  };
  provider: {
    id: string;
    name: string;
    slug: string;
    type: string;
    websiteUrl: string | null;
  };
  role: OrganisationMemberRole;
  /** True only while the account's verification is current. */
  verified: boolean;
};

/** Verification expires after a year unless an administrator renews it. */
export const PROVIDER_VERIFICATION_VALID_DAYS = 365;

export function isVerifiedProvider(account: ProviderAccount, now = new Date()): boolean {
  if (account.status !== 'verified') return false;
  if (!account.verifiedAt) return false;
  if (account.expiresAt && account.expiresAt.getTime() <= now.getTime()) return false;
  return true;
}

/**
 * Loads the provider account for an organisation the actor belongs to.
 * Returns null for "missing", "not a member" and "not a provider account" alike,
 * so identifiers cannot be probed for existence.
 */
export async function getProviderContext(
  db: AppDatabase,
  actor: Actor,
  organisationSlug: string,
  permission: Permission = 'provider.read',
  now = new Date(),
): Promise<ProviderContext | null> {
  const [row] = await db
    .select({
      account: providerAccounts,
      organisation: {
        id: organisations.id,
        name: organisations.name,
        slug: organisations.slug,
        type: organisations.type,
        countryCode: organisations.countryCode,
        websiteUrl: organisations.websiteUrl,
        description: organisations.description,
        registrationNumber: organisations.registrationNumber,
      },
      provider: {
        id: fundingProviders.id,
        name: fundingProviders.name,
        slug: fundingProviders.slug,
        type: fundingProviders.type,
        websiteUrl: fundingProviders.websiteUrl,
      },
    })
    .from(providerAccounts)
    .innerJoin(organisations, eq(organisations.id, providerAccounts.organisationId))
    .innerJoin(fundingProviders, eq(fundingProviders.id, providerAccounts.providerId))
    .where(and(eq(organisations.slug, organisationSlug), isNull(organisations.deletedAt)))
    .limit(1);

  if (!row) return null;

  const role = getOrganisationRole(actor, row.organisation.id);
  if (!role || !canOrganisation(role, permission)) return null;

  return {
    account: row.account,
    organisation: row.organisation,
    provider: row.provider,
    role,
    verified: isVerifiedProvider(row.account, now),
  };
}

/** Every provider account the actor may read, for the portal index. */
export async function listProviderAccountsForActor(
  db: AppDatabase,
  actor: Actor,
): Promise<ProviderOrganisationSummary[]> {
  const roles = new Map(
    actor.memberships
      .filter((membership) => membership.status === 'active')
      .filter((membership) => canOrganisation(membership.role, 'provider.read'))
      .map((membership) => [membership.organisationId, membership.role]),
  );
  if (roles.size === 0) return [];

  const rows = await db
    .select({
      account: providerAccounts,
      organisationId: organisations.id,
      organisationSlug: organisations.slug,
      organisationName: organisations.name,
      organisationType: organisations.type,
      providerId: fundingProviders.id,
      providerName: fundingProviders.name,
      providerSlug: fundingProviders.slug,
    })
    .from(providerAccounts)
    .innerJoin(organisations, eq(organisations.id, providerAccounts.organisationId))
    .innerJoin(fundingProviders, eq(fundingProviders.id, providerAccounts.providerId))
    .where(isNull(organisations.deletedAt))
    .orderBy(asc(organisations.name));

  const result: ProviderOrganisationSummary[] = [];

  for (const row of rows) {
    const role = roles.get(row.organisationId);
    if (!role) continue;

    const programmes = await db
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.ownerOrganisationId, row.organisationId),
          isNull(opportunities.deletedAt),
        ),
      );

    const programmeIds = programmes.map((programme) => programme.id);
    const applicationRows =
      programmeIds.length === 0
        ? []
        : await db
            .select({ id: applications.id })
            .from(applications)
            .where(
              and(
                isNull(applications.deletedAt),
                or(...programmeIds.map((id) => eq(applications.opportunityId, id))),
              ),
            );

    result.push({
      organisationId: row.organisationId,
      organisationSlug: row.organisationSlug,
      organisationName: row.organisationName,
      organisationType: row.organisationType,
      providerId: row.providerId,
      providerName: row.providerName,
      providerSlug: row.providerSlug,
      status: row.account.status,
      verifiedAt: row.account.verifiedAt,
      expiresAt: row.account.expiresAt,
      role,
      programmeCount: programmes.length,
      applicationCount: applicationRows.length,
    });
  }

  return result;
}

export type ProviderApplicationAccess = {
  application: typeof applications.$inferSelect;
  opportunity: typeof opportunities.$inferSelect;
  account: ProviderAccount;
  role: OrganisationMemberRole;
  canReview: boolean;
  canDecide: boolean;
  canMessage: boolean;
};

/**
 * Authorises a provider member against one application.
 *
 * Access requires all of: an active membership of the organisation that owns the
 * programme, a provider account whose provider matches the programme, and the
 * requested permission. Applicant-side membership never grants this.
 */
export async function findProviderApplication(
  db: AppDatabase,
  actor: Actor,
  applicationId: string,
  permission: 'read' | 'review' | 'decide' | 'message' = 'read',
): Promise<ProviderApplicationAccess | null> {
  const [row] = await db
    .select({ application: applications, opportunity: opportunities })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .where(and(eq(applications.id, applicationId), isNull(applications.deletedAt)))
    .limit(1);

  if (!row) return null;

  const ownerOrganisationId = row.opportunity.ownerOrganisationId;
  if (!ownerOrganisationId) return null;

  const role = getOrganisationRole(actor, ownerOrganisationId);
  if (!role || !canOrganisation(role, 'provider.applications.read')) return null;

  const [account] = await db
    .select()
    .from(providerAccounts)
    .where(eq(providerAccounts.organisationId, ownerOrganisationId))
    .limit(1);

  if (!account) return null;
  // A programme can only be managed by the provider account it names.
  if (row.opportunity.providerId && row.opportunity.providerId !== account.providerId) return null;

  const canReview = canOrganisation(role, 'provider.applications.review');
  const canDecide = canOrganisation(role, 'provider.decisions.record');
  const canMessage = canOrganisation(role, 'provider.messages.send');

  if (permission === 'review' && !canReview) return null;
  if (permission === 'decide' && !canDecide) return null;
  if (permission === 'message' && !canMessage) return null;

  return {
    application: row.application,
    opportunity: row.opportunity,
    account,
    role,
    canReview,
    canDecide,
    canMessage,
  };
}

/** Active provider members whose role allows reviewing. */
export async function listProviderReviewerCandidates(
  db: AppDatabase,
  organisationId: string,
): Promise<{ userId: string; displayName: string; role: OrganisationMemberRole }[]> {
  const rows = await db
    .select({
      userId: organisationMembers.userId,
      displayName: users.displayName,
      role: organisationMembers.role,
    })
    .from(organisationMembers)
    .innerJoin(users, eq(users.id, organisationMembers.userId))
    .where(
      and(
        eq(organisationMembers.organisationId, organisationId),
        eq(organisationMembers.status, 'active'),
      ),
    )
    .orderBy(asc(users.displayName));

  return rows.filter((row) => canOrganisation(row.role, 'provider.applications.review'));
}

/** True when the actor holds an active review assignment on the application. */
export async function isProviderAssignedReviewer(
  db: AppDatabase,
  applicationId: string,
  userId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: providerReviewers.id })
    .from(providerReviewers)
    .where(
      and(
        eq(providerReviewers.applicationId, applicationId),
        eq(providerReviewers.userId, userId),
        isNull(providerReviewers.removedAt),
      ),
    )
    .limit(1);

  return Boolean(row);
}

export type PartnerGrant = {
  id: string;
  grantorOrganisationId: string;
  grantorName: string;
  scope: 'opportunity' | 'application';
  opportunityId: string | null;
  applicationId: string | null;
  note: string | null;
  expiresAt: Date | null;
};

function partnerOrganisationIds(actor: Actor): string[] {
  return actor.memberships
    .filter((membership) => membership.status === 'active')
    .filter((membership) => canOrganisation(membership.role, 'partner.read'))
    .map((membership) => membership.organisationId);
}

/** Active grants received by any organisation the actor belongs to. */
export async function listPartnerGrantsForActor(
  db: AppDatabase,
  actor: Actor,
  now = new Date(),
): Promise<PartnerGrant[]> {
  const organisationIds = partnerOrganisationIds(actor);
  if (organisationIds.length === 0) return [];

  const rows = await db
    .select({ grant: partnerAccessGrants, grantorName: organisations.name })
    .from(partnerAccessGrants)
    .innerJoin(organisations, eq(organisations.id, partnerAccessGrants.grantorOrganisationId))
    .where(
      and(
        or(...organisationIds.map((id) => eq(partnerAccessGrants.granteeOrganisationId, id))),
        isNull(partnerAccessGrants.revokedAt),
      ),
    )
    .orderBy(asc(partnerAccessGrants.createdAt));

  return rows
    .filter((row) => !row.grant.expiresAt || row.grant.expiresAt.getTime() > now.getTime())
    .map((row) => ({
      id: row.grant.id,
      grantorOrganisationId: row.grant.grantorOrganisationId,
      grantorName: row.grantorName,
      scope: row.grant.scope,
      opportunityId: row.grant.opportunityId,
      applicationId: row.grant.applicationId,
      note: row.grant.note,
      expiresAt: row.grant.expiresAt,
    }));
}

/**
 * True when an application was explicitly shared with one of the actor's
 * organisations. An opportunity-level grant deliberately does not qualify: it
 * shares the programme, not the applicant's private record.
 */
export async function hasPartnerGrantForApplication(
  db: AppDatabase,
  actor: Actor,
  applicationId: string,
  now = new Date(),
): Promise<boolean> {
  const organisationIds = partnerOrganisationIds(actor);
  if (organisationIds.length === 0) return false;

  const rows = await db
    .select({ id: partnerAccessGrants.id, expiresAt: partnerAccessGrants.expiresAt })
    .from(partnerAccessGrants)
    .where(
      and(
        or(...organisationIds.map((id) => eq(partnerAccessGrants.granteeOrganisationId, id))),
        eq(partnerAccessGrants.applicationId, applicationId),
        eq(partnerAccessGrants.scope, 'application'),
        isNull(partnerAccessGrants.revokedAt),
      ),
    )
    .limit(5);

  return rows.some((row) => !row.expiresAt || row.expiresAt.getTime() > now.getTime());
}

export function assertProviderPermission(
  role: OrganisationMemberRole,
  permission: Permission,
): void {
  if (!canOrganisation(role, permission)) {
    throw new AuthorisationError();
  }
}

export type ClaimableOrganisation = {
  id: string;
  name: string;
  slug: string;
  type: OrganisationType;
  role: OrganisationMemberRole;
};

/**
 * Provider-capable organisations the actor may start a claim for: they hold no provider
 * account yet, and the actor has the permission the claim requires.
 */
export async function listClaimableOrganisations(
  db: AppDatabase,
  actor: Actor,
): Promise<ClaimableOrganisation[]> {
  const rows = await db
    .select({
      id: organisations.id,
      name: organisations.name,
      slug: organisations.slug,
      type: organisations.type,
    })
    .from(organisations)
    .leftJoin(providerAccounts, eq(providerAccounts.organisationId, organisations.id))
    .where(
      and(
        isNull(organisations.deletedAt),
        isNull(providerAccounts.id),
        inArray(organisations.type, [...PROVIDER_ORGANISATION_TYPES]),
        inArray(
          organisations.id,
          actor.memberships.map((membership) => membership.organisationId),
        ),
      ),
    )
    .orderBy(organisations.name);

  return rows
    .map((row) => {
      const role = getOrganisationRole(actor, row.id);
      return role && canOrganisation(role, 'provider.verification.submit')
        ? { ...row, role }
        : null;
    })
    .filter((row): row is ClaimableOrganisation => row !== null);
}
