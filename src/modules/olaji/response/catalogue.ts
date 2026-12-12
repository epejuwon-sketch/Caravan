import type { Permission } from '@/modules/identity/permissions';
import type { SecurityResponseAction, SecurityResponseTargetType } from '@/server/db/schema/enums';

/**
 * The response-action allowlist.
 *
 * An entry exists here only when CARAVAN already has a service that performs
 * exactly this, on exactly one identified record, with its own authorisation
 * check. The catalogue is the single source of truth for what OLAJI may
 * propose, how many people must agree, and whether the result can be undone.
 *
 * What is deliberately missing, and must stay missing:
 *
 * - account suspension or banning, organisation deletion, membership changes;
 * - anything that moves money, changes billing, or edits a payment record;
 * - publishing or withdrawing an opportunity;
 * - deleting documents, applications or cases;
 * - any "run this query / call this URL" escape hatch.
 *
 * Those are not unimplemented features waiting for a later prompt. A security
 * response may not do them at all: they are either irreversible in a way the
 * platform cannot audit as a response, or they belong to another module's
 * authorised workflow with its own evidence requirements.
 */

export type ResponseImpact = 'low' | 'medium' | 'high';

export type ContainmentWindow = {
  /** Applied when the requester does not choose a shorter period. */
  readonly defaultMinutes: number;
  /** A restriction may never outlast this without a fresh human decision. */
  readonly maxMinutes: number;
};

export type ResponseActionDefinition = {
  readonly action: SecurityResponseAction;
  readonly label: string;
  /** One sentence a reviewer can act on. */
  readonly summary: string;
  readonly targetType: SecurityResponseTargetType;
  /**
   * Permissions the executor must hold *in addition to* `platform.security.manage`.
   * Execution re-checks them; approval never implies them.
   */
  readonly executorPermissions: readonly Permission[];
  readonly requiredApprovals: 1 | 2;
  readonly reversible: boolean;
  /**
   * Whether the maintenance runner may execute this once approved. An approval
   * is never also the push for a broad action, and the runner never stands in
   * for a permission it cannot hold: anything needing
   * `platform.integrations.manage` waits for a person who has it.
   */
  readonly autoExecute: boolean;
  readonly containment: ContainmentWindow | null;
  readonly impact: ResponseImpact;
  /** Shown before approval, in plain words. */
  readonly consequences: string;
  /** What recovery means, and what it cannot promise. */
  readonly recoveryNote: string;
};

export const RESPONSE_ACTIONS: readonly ResponseActionDefinition[] = [
  {
    action: 'session_revoke',
    label: 'Revoke one session',
    summary: 'Ends one signed-in session. The person stays signed in everywhere else.',
    targetType: 'session',
    executorPermissions: [],
    requiredApprovals: 1,
    reversible: false,
    autoExecute: true,
    containment: null,
    impact: 'low',
    consequences:
      'The session stops working immediately. It cannot be restored: the person signs in again with their own credentials. No other session, password or role is touched.',
    recoveryNote:
      'Not reversible, and not reversible on purpose. Re-issuing a session is the account holder’s action, not a security response.',
  },
  {
    action: 'session_revoke_all',
    label: 'Revoke every session of one account',
    summary:
      'Signs one account out everywhere. Used when a session may be in someone else’s hands.',
    targetType: 'user_sessions',
    executorPermissions: [],
    requiredApprovals: 2,
    reversible: false,
    autoExecute: false,
    containment: null,
    impact: 'medium',
    consequences:
      'Every active session of that account ends at once. The person must sign in again on every device. Their password, role, memberships and organisation access are unchanged.',
    recoveryNote:
      'Not reversible. Signing in again is the account holder’s action, and a second approver must agree before this runs.',
  },
  {
    action: 'integration_token_revoke',
    label: 'Revoke one integration token',
    summary: 'Stops one machine credential. Other tokens of the same principal keep working.',
    targetType: 'integration_token',
    executorPermissions: ['platform.integrations.manage'],
    requiredApprovals: 1,
    reversible: false,
    // A machine credential is revoked by a person who holds the integration
    // permission, never by the runner on somebody's behalf.
    autoExecute: false,
    containment: null,
    impact: 'low',
    consequences:
      'Requests using this token fail from the next call. The token cannot be un-revoked: a replacement must be issued deliberately, which records who issued it.',
    recoveryNote:
      'Not reversible. A revoked credential is never restored; a new token is issued through the integration console.',
  },
  {
    action: 'integration_principal_suspend',
    label: 'Suspend an integration principal',
    summary:
      'Stops a machine identity for a bounded period, then restores it if nothing else changed it.',
    targetType: 'integration_principal',
    executorPermissions: ['platform.integrations.manage'],
    requiredApprovals: 2,
    reversible: true,
    autoExecute: false,
    containment: {
      defaultMinutes: 60,
      maxMinutes: 24 * 60,
    },
    impact: 'high',
    consequences:
      'Every token of this principal is revoked and all of its requests are refused for the containment period. Automation that depends on it stops until the period ends. When it ends, OLAJI resumes the principal only if it is still exactly as this response left it; otherwise a person is asked to decide.',
    recoveryNote:
      'Reversible within the containment window, by resuming the principal. If an administrator changed the principal in the meantime, OLAJI creates a recovery task instead of undoing their decision.',
  },
];

export function findResponseAction(action: string): ResponseActionDefinition | null {
  return RESPONSE_ACTIONS.find((definition) => definition.action === action) ?? null;
}

export function isResponseAction(value: string): value is SecurityResponseAction {
  return findResponseAction(value) !== null;
}

export function actionsForTargetType(
  targetType: SecurityResponseTargetType,
): ResponseActionDefinition[] {
  return RESPONSE_ACTIONS.filter((definition) => definition.targetType === targetType);
}

/**
 * Bounds shared by the service, the maintenance runner and the interface, so a
 * screen cannot promise a window the runner will not honour.
 */
export const RESPONSE_POLICY = {
  /** An approval is only usable inside this window after submission. */
  approvalWindowMinutes: 24 * 60,
  /** A claim older than this is treated as abandoned and recovered. */
  claimTimeoutMinutes: 10,
  /** Execution attempts, including recoveries. A proposal never retries forever. */
  maxExecutionAttempts: 3,
  /** Rows one maintenance step touches in a single run. */
  batchSize: 25,
  /** Minimum written reason lengths. */
  minReasonLength: 20,
  minDecisionReasonLength: 10,
} as const;

export function clampContainmentMinutes(
  definition: ResponseActionDefinition,
  requested: number | null | undefined,
): number {
  if (!definition.containment) return 0;
  const value = requested ?? definition.containment.defaultMinutes;
  return Math.min(Math.max(Math.trunc(value), 5), definition.containment.maxMinutes);
}

export function describeApproval(definition: ResponseActionDefinition): string {
  if (definition.requiredApprovals === 1) {
    return 'One independent approver who is not the requester.';
  }
  return 'Two independent approvers, neither of whom is the requester or the other approver.';
}

export function describeExecution(definition: ResponseActionDefinition): string {
  if (definition.executorPermissions.length > 0) {
    return 'Executed by a person who also holds the integration permission, not by the scheduler.';
  }
  if (definition.autoExecute) {
    return 'Executed by the maintenance runner once approved, or immediately by an operator.';
  }
  return 'Executed by an operator after approval; the scheduler will not run it.';
}

export function describeContainment(definition: ResponseActionDefinition): string {
  if (!definition.containment) return 'Permanent. This action has no containment window.';
  return `Bounded: ${definition.containment.defaultMinutes} minutes by default, at most ${Math.round(
    definition.containment.maxMinutes / 60,
  )} hours, then restored or handed to a person.`;
}
