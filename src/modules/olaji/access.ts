import { AuthorisationError, canPlatform, type Actor } from '@/modules/identity/permissions';

/**
 * OLAJI access rules, in one place so every entry point shares them.
 *
 * These live apart from `admin.ts` (which owns rate limiting and orchestration)
 * so the services themselves — `reviewFinding`, `openCase` — can enforce
 * authorisation without importing the module that calls them.
 *
 * Neither permission can change anyone's access. `read` sees security records;
 * `manage` reviews findings and opens cases. Suspending an account remains an
 * identity-module action with its own guard and audit trail.
 */

const DENIED = 'Security intelligence is limited to platform security staff.';

export function canReadSecurity(actor: Actor): boolean {
  return canPlatform(actor.platformRole, 'platform.security.read');
}

export function canWriteSecurity(actor: Actor): boolean {
  return canPlatform(actor.platformRole, 'platform.security.manage');
}

export function assertSecurityRead(actor: Actor): void {
  if (!canReadSecurity(actor)) {
    throw new AuthorisationError(DENIED);
  }
}

export function assertSecurityManage(actor: Actor): void {
  if (!canWriteSecurity(actor)) {
    throw new AuthorisationError(DENIED);
  }
}

/**
 * Approving a response is a different act from proposing or executing one.
 * `platform.security.approve` exists so a deployment can grant review authority
 * without granting the ability to run an action, and so the person who raised a
 * proposal is never the only person who can authorise it.
 */
export function canApproveSecurity(actor: Actor): boolean {
  return canPlatform(actor.platformRole, 'platform.security.approve');
}

export function assertSecurityApprove(actor: Actor): void {
  if (!canApproveSecurity(actor)) {
    throw new AuthorisationError(
      'Approving a security response is limited to designated approvers.',
    );
  }
}
