import { describe, expect, it } from 'vitest';
import {
  AuthorisationError,
  PERMISSIONS,
  PLATFORM_ROLE_PERMISSIONS,
  ORGANISATION_ROLE_PERMISSIONS,
  authorizeOrganisation,
  authorizePlatform,
  canPlatform,
  getOrganisationRole,
  isActiveOrganisationMember,
  type Actor,
} from '@/modules/identity/permissions';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

function actor(overrides: Partial<Actor> = {}): Actor {
  return {
    userId: 'user-1',
    platformRole: 'member',
    memberships: [],
    ...overrides,
  };
}

describe('platform role permissions', () => {
  it('grants every role public discovery and self-service permissions', () => {
    for (const role of Object.keys(
      PLATFORM_ROLE_PERMISSIONS,
    ) as (keyof typeof PLATFORM_ROLE_PERMISSIONS)[]) {
      expect(canPlatform(role, 'opportunity.read.public')).toBe(true);
      expect(canPlatform(role, 'self.applications.manage')).toBe(true);
    }
  });

  it('does not let ordinary members verify or publish opportunities', () => {
    expect(canPlatform('member', 'platform.opportunities.verify')).toBe(false);
    expect(canPlatform('member', 'platform.opportunities.publish')).toBe(false);
    expect(canPlatform('member', 'platform.users.manage')).toBe(false);
  });

  it('lets reviewers verify but not publish or manage users', () => {
    expect(canPlatform('reviewer', 'platform.opportunities.verify')).toBe(true);
    expect(canPlatform('reviewer', 'platform.opportunities.publish')).toBe(false);
    expect(canPlatform('reviewer', 'platform.users.manage')).toBe(false);
    expect(canPlatform('reviewer', 'platform.audit.read')).toBe(false);
  });

  it('separates administrator duties from owner-only duties', () => {
    expect(canPlatform('admin', 'platform.users.manage')).toBe(true);
    expect(canPlatform('admin', 'platform.opportunities.publish')).toBe(true);
    expect(canPlatform('admin', 'platform.settings.manage')).toBe(true);
    expect(canPlatform('admin', 'platform.integrations.manage')).toBe(false);
    expect(canPlatform('admin', 'platform.billing.manage')).toBe(false);
  });

  it('gives platform owners every platform-scope permission', () => {
    const platformAndSelf = PERMISSIONS.filter(
      (permission) =>
        permission.startsWith('platform.') ||
        permission.startsWith('self.') ||
        permission === 'opportunity.read.public',
    );

    expect(platformAndSelf.length).toBeGreaterThan(0);
    for (const permission of platformAndSelf) {
      expect(canPlatform('owner', permission)).toBe(true);
    }
  });

  it('never grants organisation permissions through a platform role', () => {
    for (const role of Object.keys(
      PLATFORM_ROLE_PERMISSIONS,
    ) as (keyof typeof PLATFORM_ROLE_PERMISSIONS)[]) {
      expect(canPlatform(role, 'org.members.manage')).toBe(false);
      expect(canPlatform(role, 'org.billing.manage')).toBe(false);
    }
  });
});

describe('organisation role permissions', () => {
  it('keeps organisation roles inside organisation scope', () => {
    for (const role of Object.keys(
      ORGANISATION_ROLE_PERMISSIONS,
    ) as (keyof typeof ORGANISATION_ROLE_PERMISSIONS)[]) {
      expect(ORGANISATION_ROLE_PERMISSIONS[role]).not.toContain('platform.opportunities.publish');
      expect(ORGANISATION_ROLE_PERMISSIONS[role]).not.toContain('platform.users.manage');
    }
  });

  it('reserves billing and member management to organisation owners and admins', () => {
    const member = actor({
      memberships: [{ organisationId: ORG_A, role: 'member', status: 'active' }],
    });

    expect(() => authorizeOrganisation(member, ORG_A, 'org.members.manage')).toThrow(
      AuthorisationError,
    );
    expect(() => authorizeOrganisation(member, ORG_A, 'org.billing.manage')).toThrow(
      AuthorisationError,
    );

    const owner = actor({
      memberships: [{ organisationId: ORG_A, role: 'owner', status: 'active' }],
    });
    expect(() => authorizeOrganisation(owner, ORG_A, 'org.members.manage')).not.toThrow();
    expect(() => authorizeOrganisation(owner, ORG_A, 'org.billing.manage')).not.toThrow();
  });

  it('blocks an organisation administrator from another organisation', () => {
    const adminOfA = actor({
      memberships: [{ organisationId: ORG_A, role: 'admin', status: 'active' }],
    });

    expect(() => authorizeOrganisation(adminOfA, ORG_A, 'org.applications.read')).not.toThrow();
    expect(() => authorizeOrganisation(adminOfA, ORG_B, 'org.applications.read')).toThrow(
      AuthorisationError,
    );
    expect(isActiveOrganisationMember(adminOfA, ORG_B)).toBe(false);
    expect(getOrganisationRole(adminOfA, ORG_B)).toBeNull();
  });

  it('ignores invited, suspended and removed memberships', () => {
    for (const status of ['invited', 'suspended', 'removed'] as const) {
      const member = actor({ memberships: [{ organisationId: ORG_A, role: 'admin', status }] });
      expect(() => authorizeOrganisation(member, ORG_A, 'org.read')).toThrow(AuthorisationError);
      expect(getOrganisationRole(member, ORG_A)).toBeNull();
    }
  });

  it('gives reviewers the review queue but no blanket application access', () => {
    const reviewer = actor({
      memberships: [{ organisationId: ORG_A, role: 'reviewer', status: 'active' }],
    });

    // A reviewer reaches an application only through an active assignment, which
    // findAccessibleApplication enforces. The role itself carries no blanket read.
    expect(() => authorizeOrganisation(reviewer, ORG_A, 'org.reviews.read')).not.toThrow();
    expect(() => authorizeOrganisation(reviewer, ORG_A, 'org.applications.read')).toThrow(
      AuthorisationError,
    );
    expect(() => authorizeOrganisation(reviewer, ORG_A, 'org.applications.manage')).toThrow(
      AuthorisationError,
    );
    expect(() => authorizeOrganisation(reviewer, ORG_A, 'org.reviews.manage')).toThrow(
      AuthorisationError,
    );
  });

  it('lets organisation admins configure and complete reviews', () => {
    const admin = actor({
      memberships: [{ organisationId: ORG_A, role: 'admin', status: 'active' }],
    });

    expect(() => authorizeOrganisation(admin, ORG_A, 'org.reviews.read')).not.toThrow();
    expect(() => authorizeOrganisation(admin, ORG_A, 'org.reviews.manage')).not.toThrow();
  });

  it('rejects platform permissions at organisation scope', () => {
    const owner = actor({
      memberships: [{ organisationId: ORG_A, role: 'owner', status: 'active' }],
    });
    expect(() => authorizeOrganisation(owner, ORG_A, 'platform.opportunities.verify')).toThrow(
      AuthorisationError,
    );
  });
});

describe('platform guard', () => {
  it('throws for a member attempting a reviewer action', () => {
    expect(() => authorizePlatform(actor(), 'platform.review.queue')).toThrow(AuthorisationError);
  });

  it('allows a reviewer into the review queue', () => {
    expect(() =>
      authorizePlatform(actor({ platformRole: 'reviewer' }), 'platform.review.queue'),
    ).not.toThrow();
  });
});

describe('opportunity administration permissions', () => {
  it('separates verification, approval, creation and taxonomy management', () => {
    expect(canPlatform('member', 'platform.opportunities.approve')).toBe(false);
    expect(canPlatform('member', 'platform.opportunities.create')).toBe(false);
    expect(canPlatform('member', 'platform.taxonomy.manage')).toBe(false);

    expect(canPlatform('reviewer', 'platform.opportunities.verify')).toBe(true);
    expect(canPlatform('reviewer', 'platform.opportunities.approve')).toBe(true);
    expect(canPlatform('reviewer', 'platform.opportunities.create')).toBe(false);
    expect(canPlatform('reviewer', 'platform.taxonomy.manage')).toBe(false);

    expect(canPlatform('admin', 'platform.opportunities.create')).toBe(true);
    expect(canPlatform('admin', 'platform.taxonomy.manage')).toBe(true);
    expect(canPlatform('admin', 'platform.integrations.manage')).toBe(false);
  });

  it('keeps integration and billing management with the platform owner only', () => {
    expect(canPlatform('owner', 'platform.integrations.manage')).toBe(true);
    expect(canPlatform('owner', 'platform.billing.manage')).toBe(true);
    expect(canPlatform('admin', 'platform.billing.manage')).toBe(false);
  });

  it('refuses platform capabilities to every non-staff role', () => {
    for (const permission of PERMISSIONS.filter((entry) => entry.startsWith('platform.'))) {
      expect(canPlatform('member', permission)).toBe(false);
    }
  });
});
