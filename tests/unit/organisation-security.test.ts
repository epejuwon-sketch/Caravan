import { describe, expect, it } from 'vitest';
import {
  AuthorisationError,
  ORGANISATION_ROLE_PERMISSIONS,
  PERMISSIONS,
  canOrganisation,
  canPlatform,
  getOrganisationRole,
  type Actor,
} from '@/modules/identity/permissions';
import {
  assertOrganisationSecurityManage,
  assertOrganisationSecurityRead,
  canManageOrganisationSecurity,
  canReadOrganisationSecurity,
} from '@/modules/olaji/organisation/access';
import { csvCell } from '@/modules/olaji/organisation/csv';
import { organisationSecuritySettingsSchema } from '@/modules/olaji/organisation/settings';

const ORG = '11111111-1111-4111-8111-111111111111';
const OTHER_ORG = '22222222-2222-4222-8222-222222222222';

function actor(
  role: 'owner' | 'admin' | 'member' | 'reviewer',
  organisationId = ORG,
  status: 'active' | 'suspended' | 'invited' | 'removed' = 'active',
  platformRole: Actor['platformRole'] = 'member',
): Actor {
  return {
    userId: 'user-1',
    platformRole,
    memberships: [{ organisationId, role, status }],
  };
}

describe('organisation security permissions', () => {
  it('is a declared capability that every role can be checked against', () => {
    expect(PERMISSIONS).toContain('org.security.read');
    expect(PERMISSIONS).toContain('org.security.manage');
  });

  it('lets owners and administrators read and manage, and members read only', () => {
    for (const role of ['owner', 'admin'] as const) {
      expect(canOrganisation(role, 'org.security.read')).toBe(true);
      expect(canOrganisation(role, 'org.security.manage')).toBe(true);
    }
    expect(canOrganisation('member', 'org.security.read')).toBe(true);
    expect(canOrganisation('member', 'org.security.manage')).toBe(false);
  });

  it('keeps the console away from a reviewer', () => {
    expect(canOrganisation('reviewer', 'org.security.read')).toBe(false);
    expect(canOrganisation('reviewer', 'org.security.manage')).toBe(false);
    expect(ORGANISATION_ROLE_PERMISSIONS.reviewer).not.toContain('org.security.read');
  });

  it('requires an active membership of the exact organisation', () => {
    expect(canReadOrganisationSecurity(actor('owner'), ORG)).toBe(true);
    expect(canReadOrganisationSecurity(actor('owner'), OTHER_ORG)).toBe(false);
    expect(canReadOrganisationSecurity(actor('owner', ORG, 'suspended'), ORG)).toBe(false);
    expect(canReadOrganisationSecurity(actor('owner', ORG, 'invited'), ORG)).toBe(false);
    expect(canManageOrganisationSecurity(actor('member'), ORG)).toBe(false);
  });

  it('is not granted by a platform role', () => {
    const platformOwner: Actor = { userId: 'user-2', platformRole: 'owner', memberships: [] };
    expect(canPlatform(platformOwner.platformRole, 'platform.security.read')).toBe(true);
    expect(canReadOrganisationSecurity(platformOwner, ORG)).toBe(false);
    expect(canManageOrganisationSecurity(platformOwner, ORG)).toBe(false);
  });

  it('refuses with one sentence that does not reveal whether the organisation exists', () => {
    const outsider: Actor = { userId: 'user-3', platformRole: 'member', memberships: [] };

    const messages: string[] = [];
    for (const organisationId of [ORG, '99999999-9999-4999-8999-999999999999']) {
      try {
        assertOrganisationSecurityRead(outsider, organisationId);
      } catch (error) {
        expect(error).toBeInstanceOf(AuthorisationError);
        messages.push((error as Error).message);
      }
      try {
        assertOrganisationSecurityManage(outsider, organisationId);
      } catch (error) {
        messages.push((error as Error).message);
      }
    }

    expect(new Set(messages).size).toBe(1);
    expect(messages[0]).not.toMatch(/exist|unknown|invalid/i);
  });

  it('resolves the role from the membership table, not from the request', () => {
    const suspended = actor('admin', ORG, 'suspended');
    expect(getOrganisationRole(suspended, ORG)).toBeNull();
  });
});

describe('security preference validation', () => {
  it('accepts the two detail levels and rejects anything else', () => {
    const base = { contactUserId: null, notifyNewFindings: true };
    expect(
      organisationSecuritySettingsSchema.safeParse({ ...base, memberDetail: 'summary' }).success,
    ).toBe(true);
    expect(
      organisationSecuritySettingsSchema.safeParse({ ...base, memberDetail: 'detailed' }).success,
    ).toBe(true);
    expect(
      organisationSecuritySettingsSchema.safeParse({ ...base, memberDetail: 'everything' }).success,
    ).toBe(false);
  });

  it('requires a uuid for the contact or an explicit null', () => {
    expect(
      organisationSecuritySettingsSchema.safeParse({
        contactUserId: 'not-a-uuid',
        notifyNewFindings: true,
        memberDetail: 'summary',
      }).success,
    ).toBe(false);
    expect(
      organisationSecuritySettingsSchema.safeParse({
        contactUserId: ORG,
        notifyNewFindings: true,
        memberDetail: 'summary',
      }).success,
    ).toBe(true);
  });
});

describe('report CSV cells', () => {
  it('quotes and escapes every cell', () => {
    expect(csvCell('plain')).toBe('"plain"');
    expect(csvCell('say "hello"')).toBe('"say ""hello"""');
    expect(csvCell(12)).toBe('"12"');
  });

  it('defuses a formula in the organisation name', () => {
    expect(csvCell('=HYPERLINK("http://evil.example")')).toBe(
      '"\'=HYPERLINK(""http://evil.example"")"',
    );
    expect(csvCell('+1+1')).toBe('"\'+1+1"');
    expect(csvCell('-2')).toBe('"\'-2"');
    expect(csvCell('@SUM(A1)')).toBe('"\'@SUM(A1)"');
  });
});
