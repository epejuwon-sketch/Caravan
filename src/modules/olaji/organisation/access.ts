import {
  AuthorisationError,
  canOrganisation,
  getOrganisationRole,
  type Actor,
} from '@/modules/identity/permissions';

/**
 * Organisation security access rules.
 *
 * Two separate capabilities, neither of which reaches platform security:
 * `org.security.read` opens this organisation's own console, `org.security.manage`
 * changes its preferences. Both require an *active* membership of the exact
 * organisation, resolved from the actor's stored memberships rather than from
 * anything in the request.
 */

const DENIED = 'Organisation security is limited to members of this organisation.';

export function canReadOrganisationSecurity(actor: Actor, organisationId: string): boolean {
  const role = getOrganisationRole(actor, organisationId);
  return role !== null && canOrganisation(role, 'org.security.read');
}

export function canManageOrganisationSecurity(actor: Actor, organisationId: string): boolean {
  const role = getOrganisationRole(actor, organisationId);
  return role !== null && canOrganisation(role, 'org.security.manage');
}

/**
 * The same sentence for "not a member", "not permitted" and "no such
 * organisation", so a refused request cannot be used to learn whether an
 * organisation exists or who belongs to it.
 */
export function assertOrganisationSecurityRead(actor: Actor, organisationId: string): void {
  if (!canReadOrganisationSecurity(actor, organisationId)) {
    throw new AuthorisationError(DENIED);
  }
}

export function assertOrganisationSecurityManage(actor: Actor, organisationId: string): void {
  if (!canManageOrganisationSecurity(actor, organisationId)) {
    throw new AuthorisationError(DENIED);
  }
}
