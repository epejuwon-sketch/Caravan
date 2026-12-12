import type { OrganisationMemberRole, PlatformRole } from '@/server/db/schema/enums';

/**
 * Capability-oriented permission names. A permission describes *what* an actor
 * may do; the scope (platform-wide, one organisation, or their own records) is
 * decided by which guard is used.
 */
export const PERMISSIONS = [
  // Self-service (any signed-in user)
  'self.profile.manage',
  'self.applications.manage',
  'self.documents.manage',
  // Own subscription, own invoices, own payment attempts.
  'self.billing.manage',
  'opportunity.read.public',

  // Platform administration
  'platform.users.manage',
  'platform.review.queue',
  'platform.opportunities.create',
  'platform.opportunities.update',
  'platform.opportunities.verify',
  'platform.opportunities.approve',
  'platform.opportunities.publish',
  'platform.opportunities.moderate',
  'platform.sources.manage',
  'platform.ingestion.run',
  'platform.ingestion.review',
  'platform.audit.read',
  'platform.settings.manage',
  'platform.taxonomy.manage',
  // Read-only oversight of organisation records. Deliberately separate from any
  // organisation-scope permission and from application document access.
  'platform.organisations.read',
  // Provider verification decisions. Deliberately platform-admin only: a provider
  // member must never be able to approve its own claim.
  'platform.providers.verify',
  // Machine-identity control. Owner-only: a compromised admin account must not be
  // able to mint an integration credential or release the kill switch.
  'platform.integrations.manage',
  'platform.billing.manage',
  // Operational reporting and data-quality review. Financial sections inside the
  // analytics console additionally require `platform.billing.manage`.
  'platform.analytics.read',
  // OLAJI security intelligence. Reading exposes other people's security
  // records, so it is platform staff only; writing covers review decisions and
  // case creation. Neither permission can change anyone's access.
  'platform.security.read',
  'platform.security.manage',
  // Approving a proposed security response. Deliberately separate from
  // `manage`: whoever may propose an action must not also be the only person
  // who can authorise it.
  'platform.security.approve',
  // The Contact Sales inbox. Reading an enquiry exposes a member of the public's
  // name and email, so it is staff-only and never granted at organisation scope.
  'platform.sales.manage',

  // Organisation administration
  'org.read',
  'org.update',
  'org.members.manage',
  'org.applications.read',
  'org.applications.manage',
  'org.reviews.read',
  'org.reviews.manage',
  'org.audit.read',
  'org.billing.manage',
  'org.billing.read',
  // Organisation security console. Reading shows this organisation's own
  // security record and nothing else; managing changes the organisation's
  // preferences. Neither permission reaches platform-wide security, and
  // neither can change anyone's access.
  'org.security.read',
  'org.security.manage',

  // Funding provider portal. These describe what a member may do *inside a
  // provider account*; the account itself must still be verified where the
  // action requires it.
  'provider.read',
  'provider.programmes.manage',
  'provider.programmes.submit',
  'provider.applications.read',
  'provider.applications.review',
  'provider.decisions.record',
  'provider.messages.send',
  'provider.verification.submit',
  'provider.settings.manage',

  // Approved partner access. A grant, never a blanket role capability.
  'partner.read',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const SELF_SERVICE: readonly Permission[] = [
  'self.profile.manage',
  'self.applications.manage',
  'self.documents.manage',
  // Own subscription, own invoices, own payment attempts.
  'self.billing.manage',
  'opportunity.read.public',
];

/** Every platform-scope capability. Organisation capabilities are deliberately excluded. */
const PLATFORM_SCOPED: readonly Permission[] = PERMISSIONS.filter((permission) =>
  permission.startsWith('platform.'),
);

export const PLATFORM_ROLE_PERMISSIONS: Record<PlatformRole, readonly Permission[]> = {
  owner: [...SELF_SERVICE, ...PLATFORM_SCOPED],
  admin: [
    ...SELF_SERVICE,
    'platform.users.manage',
    'platform.review.queue',
    'platform.opportunities.create',
    'platform.opportunities.update',
    'platform.opportunities.verify',
    'platform.opportunities.approve',
    'platform.opportunities.publish',
    'platform.opportunities.moderate',
    'platform.sources.manage',
    'platform.ingestion.run',
    'platform.ingestion.review',
    'platform.audit.read',
    'platform.settings.manage',
    'platform.taxonomy.manage',
    'platform.organisations.read',
    'platform.providers.verify',
    'platform.analytics.read',
    'platform.security.read',
    'platform.security.manage',
    'platform.security.approve',
    'platform.sales.manage',
  ],
  reviewer: [
    ...SELF_SERVICE,
    'platform.review.queue',
    'platform.opportunities.update',
    'platform.opportunities.verify',
    'platform.opportunities.approve',
    'platform.opportunities.moderate',
    'platform.sources.manage',
    'platform.ingestion.run',
    'platform.ingestion.review',
    'platform.analytics.read',
  ],
  member: [...SELF_SERVICE],
};

export const ORGANISATION_ROLE_PERMISSIONS: Record<OrganisationMemberRole, readonly Permission[]> =
  {
    owner: [
      ...SELF_SERVICE,
      'org.read',
      'org.update',
      'org.members.manage',
      'org.applications.read',
      'org.applications.manage',
      'org.reviews.read',
      'org.reviews.manage',
      'org.audit.read',
      'org.billing.manage',
      'org.billing.read',
      'org.security.read',
      'org.security.manage',
      'provider.read',
      'provider.programmes.manage',
      'provider.programmes.submit',
      'provider.applications.read',
      'provider.applications.review',
      'provider.decisions.record',
      'provider.messages.send',
      'provider.verification.submit',
      'provider.settings.manage',
      'partner.read',
    ],
    admin: [
      ...SELF_SERVICE,
      'org.read',
      'org.update',
      'org.members.manage',
      'org.applications.read',
      'org.applications.manage',
      'org.reviews.read',
      'org.reviews.manage',
      'org.audit.read',
      'org.billing.read',
      'org.security.read',
      'org.security.manage',
      'provider.read',
      'provider.programmes.manage',
      'provider.programmes.submit',
      'provider.applications.read',
      'provider.applications.review',
      'provider.decisions.record',
      'provider.messages.send',
      'provider.verification.submit',
      'provider.settings.manage',
      'partner.read',
    ],
    // A reviewer holds no blanket application permission: access is granted per
    // application through an active review assignment. See docs/ORG_REVIEWS.md.
    // Reviewers can read and assess provider-side applications, but they cannot
    // record the provider's decision, manage programmes or change the account.
    reviewer: [
      ...SELF_SERVICE,
      'org.read',
      'org.reviews.read',
      'provider.read',
      'provider.applications.read',
      'provider.applications.review',
      'provider.messages.send',
      'partner.read',
    ],
    // Every member may read the organisation's own security record; only owners
    // and administrators may change its preferences.
    member: [...SELF_SERVICE, 'org.read', 'org.security.read', 'provider.read', 'partner.read'],
  };

export type OrganisationMembership = {
  organisationId: string;
  role: OrganisationMemberRole;
  status: 'invited' | 'active' | 'suspended' | 'removed';
};

export type Actor = {
  userId: string;
  platformRole: PlatformRole;
  memberships: readonly OrganisationMembership[];
};

export class AuthorisationError extends Error {
  constructor(message = 'You do not have permission to perform this action.') {
    super(message);
    this.name = 'AuthorisationError';
  }
}

export function canPlatform(role: PlatformRole, permission: Permission): boolean {
  return PLATFORM_ROLE_PERMISSIONS[role].includes(permission);
}

export function canOrganisation(role: OrganisationMemberRole, permission: Permission): boolean {
  return ORGANISATION_ROLE_PERMISSIONS[role].includes(permission);
}

/** Platform-scope guard. Organisation-scope permissions are never granted here. */
export function authorizePlatform(actor: Actor, permission: Permission): void {
  if (!canPlatform(actor.platformRole, permission)) {
    throw new AuthorisationError();
  }
}

/**
 * Organisation-scope guard. Always requires an *active* membership of the exact
 * organisation, so changing an identifier in a request cannot reach another
 * organisation's records (IDOR protection).
 */
export function authorizeOrganisation(
  actor: Actor,
  organisationId: string,
  permission: Permission,
): void {
  const membership = actor.memberships.find(
    (candidate) => candidate.organisationId === organisationId && candidate.status === 'active',
  );

  if (!membership || !canOrganisation(membership.role, permission)) {
    throw new AuthorisationError();
  }
}

/** True when the actor is an active member of the organisation, whatever their role. */
export function isActiveOrganisationMember(actor: Actor, organisationId: string): boolean {
  return actor.memberships.some(
    (membership) => membership.organisationId === organisationId && membership.status === 'active',
  );
}

/** Effective organisation role, or null when there is no active membership. */
export function getOrganisationRole(
  actor: Actor,
  organisationId: string,
): OrganisationMemberRole | null {
  const membership = actor.memberships.find(
    (candidate) => candidate.organisationId === organisationId && candidate.status === 'active',
  );
  return membership?.role ?? null;
}
