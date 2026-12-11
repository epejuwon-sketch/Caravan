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
  'platform.integrations.manage',
  'platform.billing.manage',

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
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const SELF_SERVICE: readonly Permission[] = [
  'self.profile.manage',
  'self.applications.manage',
  'self.documents.manage',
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
    ],
    // A reviewer holds no blanket application permission: access is granted per
    // application through an active review assignment. See docs/ORG_REVIEWS.md.
    reviewer: [...SELF_SERVICE, 'org.read', 'org.reviews.read'],
    member: [...SELF_SERVICE, 'org.read'],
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
