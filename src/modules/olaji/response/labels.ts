import type { BadgeVariant } from '@/components/ui/badge';
import type {
  SecurityResponseAction,
  SecurityResponseRecoveryState,
  SecurityResponseStatus,
  SecurityResponseTargetType,
} from '@/server/db/schema/enums';

/**
 * Display vocabulary for responses. Kept apart from the service so a screen and
 * a test describe a status the same way, and so no page invents its own wording
 * for "approved but not executed".
 */
export const RESPONSE_STATUS_LABELS: Record<SecurityResponseStatus, string> = {
  draft: 'Draft',
  submitted: 'Awaiting approval',
  approved: 'Approved, not executed',
  rejected: 'Rejected',
  expired: 'Expired',
  executing: 'Executing',
  completed: 'Executed',
  failed: 'Failed',
  reversed: 'Reversed',
};

export const RESPONSE_STATUS_BADGE: Record<SecurityResponseStatus, BadgeVariant> = {
  draft: 'muted',
  submitted: 'warning',
  approved: 'gold',
  rejected: 'danger',
  expired: 'muted',
  executing: 'warning',
  completed: 'positive',
  failed: 'danger',
  reversed: 'positive',
};

export const RECOVERY_STATE_LABELS: Record<SecurityResponseRecoveryState, string> = {
  not_required: 'No recovery needed',
  pending: 'Contained, restoration due',
  restored: 'Restored',
  conflicted: 'Changed by someone else',
  task_open: 'Recovery task open',
};

export const TARGET_TYPE_LABELS: Record<SecurityResponseTargetType, string> = {
  session: 'Session',
  user_sessions: 'Account sessions',
  integration_token: 'Integration token',
  integration_principal: 'Integration principal',
};

export const ACTION_LABELS: Record<SecurityResponseAction, string> = {
  session_revoke: 'Revoke one session',
  session_revoke_all: 'Revoke every session of one account',
  integration_token_revoke: 'Revoke one integration token',
  integration_principal_suspend: 'Suspend an integration principal',
};

export function responseActivityLabel(kind: string): string {
  const labels: Record<string, string> = {
    created: 'Draft created',
    submitted: 'Submitted for approval',
    approved: 'Approval recorded',
    rejected: 'Rejected',
    expired: 'Approval window closed',
    execution_started: 'Execution started',
    executed: 'Executed',
    execution_failed: 'Execution failed',
    containment_expired: 'Containment window closed',
    restored: 'Containment lifted',
    restoration_conflict: 'Restoration refused',
    recovery_task_created: 'Recovery task opened',
    recovery_task_completed: 'Recovery task closed',
    note: 'Note',
  };
  return labels[kind] ?? kind.replace(/_/g, ' ');
}
