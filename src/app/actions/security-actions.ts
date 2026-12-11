'use server';

import { revalidatePath } from 'next/cache';
import { requireViewer, type ActionResult } from '@/modules/identity/current-user';
import { AuthorisationError } from '@/modules/identity/permissions';
import {
  canReadSecurity,
  createSecurityCase,
  recordAlertAcknowledgement,
  recordAlertAssignment,
  recordAlertCaseLink,
  recordAlertEscalation,
  recordAlertNote,
  recordAlertReopen,
  recordAlertResolution,
  recordAlertSuppression,
  processSecurityQueue,
  recordCaseAssignment,
  recordCaseFindingAttach,
  recordCaseFindingDetach,
  recordCaseNote,
  recordCaseSeverity,
  recordCaseTransition,
  recordFindingReview,
  recordOutcome,
  changeRuleState,
} from '@/modules/olaji/admin';
import {
  configureChannel,
  confirmDestinationCode,
  requestDestinationCode,
} from '@/modules/olaji/channels/admin';
import { sendTestDelivery } from '@/modules/olaji/channels/delivery';
import type { DestinationChannel } from '@/modules/olaji/channels/destinations';
import { removeOnCallEntry, setOnCallEntry } from '@/modules/olaji/channels/on-call';
import type { NotificationChannel } from '@/modules/olaji/channels/contract';
import type { RiskLevel, RiskReviewOutcome, SecurityCaseStatus } from '@/server/db/schema/enums';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb } from './helpers';

/**
 * OLAJI server actions. Each one re-checks the caller's permission and the
 * double-submit token: a hidden form field is never the authority.
 */

function forbidden(): ActionResult {
  return {
    status: 'error',
    message: 'Security intelligence is limited to platform security staff.',
  };
}

export async function processSecurityQueueAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const outcome = await processSecurityQueue(db, { actor: viewer.actor });
    if (!outcome.ok) return { status: 'error', message: outcome.message };

    revalidatePath('/admin/security');
    revalidatePath('/admin/security/cases');

    const { audit, evaluation, anomalies } = outcome;
    return {
      status: 'success',
      message: `Examined ${evaluation.examined} pending event(s); ${evaluation.findingsCreated + anomalies.findingsCreated} finding(s) created.`,
      notice: `Baseline rules: ${anomalies.rulesEvaluated} evaluated, ${anomalies.findingsCreated} finding(s); ${anomalies.skippedCovered} deferred to an absolute rule, ${anomalies.skippedInsufficientBaseline} skipped for thin history. ${audit.scanned} audit record(s) read, ${audit.inserted} new security event(s).`,
      // Risk-evaluation failures are already recorded against the event they
      // touched; a baseline rule fails as a whole, so its reason is reported here.
      details:
        anomalies.failures.length > 0
          ? anomalies.failures.map((failure) => `${failure.rule}: ${failure.message}`)
          : undefined,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function reviewFindingAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const findingId = field(formData, 'findingId');
  const status = field(formData, 'status');
  if (status !== 'in_review' && status !== 'confirmed' && status !== 'dismissed') {
    return { status: 'error', message: 'Choose a review decision.' };
  }

  try {
    const result = await recordFindingReview(db, {
      actor: viewer.actor,
      findingId,
      status,
      note: field(formData, 'note'),
    });

    if (!result.ok) {
      return {
        status: 'error',
        message: result.message,
        fieldErrors: result.code === 'invalid' ? { note: ['At least 10 characters.'] } : undefined,
      };
    }

    revalidatePath('/admin/security');
    revalidatePath(`/admin/security/findings/${findingId}`);
    return {
      status: 'success',
      message:
        result.status === 'in_review'
          ? 'Marked as in review. This changes nothing about the subject’s access.'
          : `Finding ${result.status}. The decision and your note are recorded in the audit trail.`,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function openSecurityCaseAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const findingIds = formData
    .getAll('findingId')
    .filter((value): value is string => typeof value === 'string' && value.length > 0);

  try {
    const result = await createSecurityCase(db, {
      actor: viewer.actor,
      title: field(formData, 'title'),
      summary: field(formData, 'summary') || undefined,
      findingIds,
    });

    if (!result.ok) {
      return {
        status: 'error',
        message: result.message,
        fieldErrors: result.code === 'invalid' ? result.fieldErrors : undefined,
      };
    }

    revalidatePath('/admin/security');
    revalidatePath('/admin/security/cases');
    if (findingIds[0]) revalidatePath(`/admin/security/findings/${findingIds[0]}`);

    return { status: 'success', message: `Case ${result.reference} opened.` };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

const CASE_STATUSES: readonly SecurityCaseStatus[] = [
  'open',
  'triaged',
  'investigating',
  'resolved',
  'closed',
];

const RISK_LEVELS: readonly RiskLevel[] = ['informational', 'low', 'medium', 'high', 'critical'];

function caseOutcome(
  result: { ok: true; status: SecurityCaseStatus } | { ok: false; code: string; message: string },
  success: string,
  caseId: string,
): ActionResult {
  if (!result.ok) return { status: 'error', message: result.message };
  revalidatePath('/admin/security/cases');
  revalidatePath(`/admin/security/cases/${caseId}`);
  revalidatePath('/admin/security');
  return { status: 'success', message: success };
}

export async function caseTransitionAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');
  const to = field(formData, 'to');
  if (!CASE_STATUSES.includes(to as SecurityCaseStatus)) {
    return { status: 'error', message: 'Choose a valid case status.' };
  }

  try {
    const result = await recordCaseTransition(db, {
      actor: viewer.actor,
      caseId,
      to: to as SecurityCaseStatus,
      note: field(formData, 'note'),
    });
    return caseOutcome(result, `Case moved to ${to}. The change is on the timeline.`, caseId);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function caseAssignAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');
  const assignee = field(formData, 'assigneeUserId');

  try {
    const result = await recordCaseAssignment(db, {
      actor: viewer.actor,
      caseId,
      assigneeUserId: assignee || null,
      note: field(formData, 'note'),
    });
    return caseOutcome(result, assignee ? 'Case assigned.' : 'Assignment cleared.', caseId);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function caseSeverityAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');
  const severity = field(formData, 'severity');
  if (!RISK_LEVELS.includes(severity as RiskLevel)) {
    return { status: 'error', message: 'Choose a valid severity.' };
  }

  try {
    const result = await recordCaseSeverity(db, {
      actor: viewer.actor,
      caseId,
      severity: severity as RiskLevel,
      note: field(formData, 'note'),
    });
    return caseOutcome(result, `Severity set to ${severity}.`, caseId);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function caseNoteAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');

  try {
    const result = await recordCaseNote(db, {
      actor: viewer.actor,
      caseId,
      body: field(formData, 'body'),
    });
    return caseOutcome(result, 'Note added to the case timeline.', caseId);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function caseAttachFindingAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');
  const findingId = field(formData, 'findingId');
  if (!findingId) return { status: 'error', message: 'Choose a finding to attach.' };

  try {
    const result = await recordCaseFindingAttach(db, {
      actor: viewer.actor,
      caseId,
      findingId,
      note: field(formData, 'note') || undefined,
    });
    revalidatePath(`/admin/security/findings/${findingId}`);
    return caseOutcome(result, 'Finding attached to the case.', caseId);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function caseDetachFindingAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const caseId = field(formData, 'caseId');
  const findingId = field(formData, 'findingId');

  try {
    const result = await recordCaseFindingDetach(db, {
      actor: viewer.actor,
      caseId,
      findingId,
      note: field(formData, 'note'),
    });
    revalidatePath(`/admin/security/findings/${findingId}`);
    return caseOutcome(result, 'Finding removed from the case.', caseId);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

/* ------------------------------------------------------------------ alerts */

type AlertResult = { ok: true; state: string } | { ok: false; code: string; message: string };

/**
 * Shared plumbing for every alert action: the double-submit token, the caller's
 * permission and the database handle are checked once, then the service that
 * owns the transition runs. The success message says what actually happened.
 */
async function alertAction(
  formData: FormData,
  run: (
    viewer: Awaited<ReturnType<typeof requireViewer>>,
    db: NonNullable<ReturnType<typeof tryGetDb>>,
  ) => Promise<AlertResult>,
  success: string,
  alertId: string,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  try {
    const result = await run(viewer, db);
    if (!result.ok) return { status: 'error', message: result.message };

    revalidatePath('/admin/security');
    revalidatePath('/admin/security/alerts');
    revalidatePath(`/admin/security/alerts/${alertId}`);
    return { status: 'success', message: success };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function alertAcknowledgeAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const alertId = field(formData, 'alertId');
  return alertAction(
    formData,
    (viewer, db) =>
      recordAlertAcknowledgement(db, {
        actor: viewer.actor,
        alertId,
        note: field(formData, 'note') || undefined,
        assigneeUserId: field(formData, 'assigneeUserId') || undefined,
      }),
    'Alert acknowledged. It stays open until you resolve it.',
    alertId,
  );
}

export async function alertAssignAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const alertId = field(formData, 'alertId');
  const assignee = field(formData, 'assigneeUserId');
  return alertAction(
    formData,
    (viewer, db) =>
      recordAlertAssignment(db, {
        actor: viewer.actor,
        alertId,
        assigneeUserId: assignee || null,
        note: field(formData, 'note'),
      }),
    assignee ? 'Alert assigned.' : 'Alert unassigned.',
    alertId,
  );
}

export async function alertNoteAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const alertId = field(formData, 'alertId');
  return alertAction(
    formData,
    (viewer, db) =>
      recordAlertNote(db, {
        actor: viewer.actor,
        alertId,
        note: field(formData, 'note'),
      }),
    'Note added to the alert timeline.',
    alertId,
  );
}

export async function alertEscalateAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const alertId = field(formData, 'alertId');
  return alertAction(
    formData,
    (viewer, db) =>
      recordAlertEscalation(db, {
        actor: viewer.actor,
        alertId,
        note: field(formData, 'note'),
      }),
    'Alert escalated. The reason is on the timeline and in the audit trail.',
    alertId,
  );
}

export async function alertResolveAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const alertId = field(formData, 'alertId');
  return alertAction(
    formData,
    (viewer, db) =>
      recordAlertResolution(db, {
        actor: viewer.actor,
        alertId,
        resolution: field(formData, 'resolution'),
      }),
    'Alert resolved. Nothing about the subject’s access changed.',
    alertId,
  );
}

export async function alertSuppressAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const alertId = field(formData, 'alertId');
  return alertAction(
    formData,
    (viewer, db) =>
      recordAlertSuppression(db, {
        actor: viewer.actor,
        alertId,
        reason: field(formData, 'reason'),
      }),
    'Alert suppressed with your written reason.',
    alertId,
  );
}

export async function alertReopenAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const alertId = field(formData, 'alertId');
  return alertAction(
    formData,
    (viewer, db) =>
      recordAlertReopen(db, {
        actor: viewer.actor,
        alertId,
        note: field(formData, 'note'),
      }),
    'Alert reopened and acknowledged by you.',
    alertId,
  );
}

export async function alertLinkCaseAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const alertId = field(formData, 'alertId');
  const caseId = field(formData, 'caseId');
  if (!caseId) return { status: 'error', message: 'Choose a case to link.' };

  return alertAction(
    formData,
    (viewer, db) =>
      recordAlertCaseLink(db, {
        actor: viewer.actor,
        alertId,
        caseId,
      }),
    'Alert linked to the case.',
    alertId,
  );
}

const REVIEW_OUTCOMES: readonly RiskReviewOutcome[] = [
  'confirmed_violation',
  'benign',
  'insufficient_evidence',
  'duplicate',
  'needs_investigation',
];

/**
 * Records a reviewer's conclusion about a finding. The outcome decides the
 * workflow state; the reviewer never sets both, so the two cannot disagree.
 */
export async function findingOutcomeAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const findingId = field(formData, 'findingId');
  const rawOutcome = field(formData, 'outcome');
  const outcome = REVIEW_OUTCOMES.find((value) => value === rawOutcome);
  if (!outcome) return { status: 'error', message: 'Choose a review outcome.' };

  try {
    const result = await recordOutcome(db, {
      actor: viewer.actor,
      findingId,
      outcome,
      note: field(formData, 'note'),
    });

    if (!result.ok) {
      return {
        status: 'error',
        message: result.message,
        fieldErrors: result.code === 'invalid' ? { note: ['At least 10 characters.'] } : undefined,
      };
    }

    revalidatePath('/admin/security');
    revalidatePath('/admin/security/intelligence');
    revalidatePath(`/admin/security/findings/${findingId}`);
    return {
      status: 'success',
      message: 'Outcome recorded. The finding keeps the rule version that raised it.',
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

/** Pauses or resumes one rule. Requires a written reason. */
export async function ruleStateAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const ruleKey = field(formData, 'ruleKey');
  const enabled = field(formData, 'enabled') === 'true';
  if (!ruleKey) return { status: 'error', message: 'Choose a rule.' };

  try {
    const result = await changeRuleState(db, {
      actor: viewer.actor,
      ruleKey,
      enabled,
      reason: field(formData, 'reason'),
    });

    if (!result.ok) {
      return {
        status: 'error',
        message: result.message,
        fieldErrors:
          result.code === 'invalid' ? { reason: ['At least 10 characters.'] } : undefined,
      };
    }

    revalidatePath('/admin/security/rules');
    revalidatePath('/admin/security');
    return {
      status: 'success',
      message: enabled ? 'Rule resumed.' : 'Rule paused. Existing findings are unchanged.',
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

/* ------------------------------------------------- outbound notification */

const CHANNELS: readonly NotificationChannel[] = ['in_app', 'email', 'sms', 'pager', 'push'];
const DESTINATION_CHANNELS: readonly DestinationChannel[] = ['email', 'sms', 'pager'];

function parseChannel(value: string | null): NotificationChannel | null {
  return value && (CHANNELS as readonly string[]).includes(value)
    ? (value as NotificationChannel)
    : null;
}

export async function channelConfigureAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const channel = parseChannel(field(formData, 'channel'));
  if (!channel) return { status: 'error', message: 'Choose a channel.' };

  try {
    const result = await configureChannel(db, {
      actor: viewer.actor,
      channel,
      enabled: field(formData, 'enabled') === 'true',
      provider: field(formData, 'provider') || null,
      senderIdentity: field(formData, 'senderIdentity') || null,
      reason: field(formData, 'reason'),
    });

    if (!result.ok) return { status: 'error', message: result.reason };

    revalidatePath('/admin/security/channels');
    return {
      status: 'success',
      message: `Saved. The channel is now: ${result.status.replace(/_/g, ' ')}.`,
      notice: result.reason,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function channelTestAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const channel = parseChannel(field(formData, 'channel'));
  if (!channel) return { status: 'error', message: 'Choose a channel.' };

  try {
    const result = await sendTestDelivery(db, {
      channel,
      userId: viewer.actor.userId,
    });

    revalidatePath('/admin/security/channels');

    if (!result.ok) {
      return {
        status: 'error',
        message: 'The test message was not accepted.',
        notice: 'A failed test never marks a channel verified.',
        details: [result.reason],
      };
    }

    return {
      status: 'success',
      message: `The ${result.channel} provider accepted a test message.`,
      notice: `Provider: ${result.provider}. Accepted means the provider took the message; it is not proof that anyone received or read it.`,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function destinationCodeAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const channel = field(formData, 'channel');
  if (!channel || !(DESTINATION_CHANNELS as readonly string[]).includes(channel)) {
    return { status: 'error', message: 'Choose email, SMS or paging.' };
  }

  try {
    const result = await requestDestinationCode(db, {
      actor: viewer.actor,
      channel: channel as DestinationChannel,
      destination: field(formData, 'destination'),
    });

    revalidatePath('/admin/security/on-call');

    if (!result.ok) return { status: 'error', message: result.reason };

    return {
      status: 'success',
      message: 'Confirmation code sent.',
      notice: result.note,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function destinationConfirmAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const channel = field(formData, 'channel');
  if (!channel || !(DESTINATION_CHANNELS as readonly string[]).includes(channel)) {
    return { status: 'error', message: 'Choose email, SMS or paging.' };
  }

  try {
    const result = await confirmDestinationCode(db, {
      actor: viewer.actor,
      channel: channel as DestinationChannel,
      code: field(formData, 'code'),
    });

    revalidatePath('/admin/security/on-call');

    return result.ok
      ? { status: 'success', message: 'Destination confirmed.' }
      : { status: 'error', message: result.reason };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function onCallSetAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const channel = parseChannel(field(formData, 'channel'));
  const userId = field(formData, 'userId');
  const position = Number(field(formData, 'position'));

  if (!channel) return { status: 'error', message: 'Choose a channel.' };
  if (!userId) return { status: 'error', message: 'Choose a reviewer.' };
  if (!Number.isInteger(position) || position < 1 || position > 20) {
    return { status: 'error', message: 'Position must be a whole number from 1 to 20.' };
  }

  try {
    const result = await setOnCallEntry(db, {
      actorUserId: viewer.actor.userId,
      userId,
      channel,
      position,
      active: field(formData, 'active') !== 'false',
    });

    revalidatePath('/admin/security/on-call');

    return result.ok
      ? { status: 'success', message: 'Roster updated.' }
      : { status: 'error', message: result.reason };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}

export async function onCallRemoveAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrf = await guardCsrf(formData);
  if (csrf) return csrf;

  const viewer = await requireViewer();
  if (!canReadSecurity(viewer.actor)) return forbidden();

  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const channel = parseChannel(field(formData, 'channel'));
  const userId = field(formData, 'userId');
  if (!channel || !userId) return { status: 'error', message: 'Choose a roster entry.' };

  try {
    const removed = await removeOnCallEntry(db, { userId, channel });
    revalidatePath('/admin/security/on-call');
    return removed
      ? { status: 'success', message: 'Removed from the roster.' }
      : { status: 'error', message: 'That entry no longer exists.' };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbidden();
    throw error;
  }
}
