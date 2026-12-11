import { and, count, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  auditEvents,
  riskFindingEvidence,
  riskFindings,
  securityCases,
  securityEvents,
  securityPolicies,
  users,
} from '@/server/db/schema';
import type {
  RiskLevel,
  RiskReviewOutcome,
  RiskReviewStatus,
  SecurityEventCategory,
  SecurityEventTrust,
} from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { assertSecurityManage } from './access';
import { raiseAlertForFinding } from './alert-workflow';
import { insertSecurityEvent, markEventFailed, markEventsProcessed, pendingEvents } from './events';
import { notifyOrganisationOfFinding } from './organisation/notify';
import {
  POLICY_DEFINITIONS,
  evaluatePolicy,
  policyDefinition,
  type SecurityPolicyDefinition,
} from './policy';

/**
 * OLAJI risk intelligence.
 *
 * A finding is a statement about observations, not about a person: "this
 * account had 12 failed sign-ins in one hour" is recorded; "this account is
 * fraudulent" is not, and no column here can express it. Every finding carries
 * the policy and version that produced it, a required explanation, a separate
 * severity and confidence, and links to the exact events it rests on.
 *
 * Evaluation is deterministic and repeatable. Re-running it over the same
 * window inserts nothing, because the finding key is derived from the rule, the
 * subject and the window bucket.
 */

/**
 * What a rule watches, and which column identifies the subject.
 *
 * A rule may count more than one admitted event type when they describe the
 * same behaviour from different angles (a password reset and an address
 * verification are both recovery attempts). Every type must sit in the rule's
 * category, which a test enforces, so a rule cannot quietly widen the
 * vocabulary it observes.
 */
export type RiskSubject = 'user' | 'organisation' | 'integration';

export type RiskRule = {
  readonly signalType: string;
  readonly policy: SecurityPolicyDefinition;
  readonly category: SecurityEventCategory;
  readonly types: readonly string[];
  readonly subject: RiskSubject;
  readonly describe: (context: { observedCount: number; windowMinutes: number }) => string;
};

const SUBJECT_COLUMN = {
  user: securityEvents.actorUserId,
  organisation: securityEvents.organisationId,
  integration: securityEvents.actorIntegrationId,
} as const;

function policyFor(key: string): SecurityPolicyDefinition {
  const policy = policyDefinition(key);
  if (!policy) throw new Error(`Risk rule references unknown policy "${key}".`);
  return policy;
}

export const RISK_RULES: readonly RiskRule[] = [
  {
    signalType: 'repeated_failed_sign_in',
    policy: policyFor('olaji.auth.failed_sign_in_pressure'),
    category: 'identity',
    types: ['identity.sign_in_failed'],
    subject: 'user',
    describe: ({ observedCount, windowMinutes }) =>
      `${observedCount} failed sign-in attempts were recorded for this account within ${windowMinutes} minutes. ` +
      'This is a pressure signal, not proof of intent: mistyping a password produces the same pattern, ' +
      'and only a person who knows the account can say which it is.',
  },
  {
    signalType: 'repeated_denied_integration_request',
    policy: policyFor('olaji.integration.denied_request_pressure'),
    category: 'integration',
    types: ['integration.request_denied'],
    subject: 'integration',
    describe: ({ observedCount, windowMinutes }) =>
      `${observedCount} requests from this integration principal were refused at the API boundary within ${windowMinutes} minutes. ` +
      'A misconfigured client retries in exactly this way; so does a caller probing for a scope it was not granted. ' +
      'Review the principal and its recent activity before concluding either.',
  },
  {
    signalType: 'repeated_account_recovery_request',
    policy: policyFor('olaji.identity.recovery_request_pressure'),
    category: 'identity',
    types: ['identity.password_reset_requested', 'identity.email_verification_requested'],
    subject: 'user',
    describe: ({ observedCount, windowMinutes }) =>
      `${observedCount} account-recovery requests (password reset or address verification) were recorded for this account within ${windowMinutes} minutes. ` +
      'Someone locked out of their own account requests a reset more than once; a person trying to reach an inbox they do not own does too. ' +
      'Confirm with the account holder before treating this as anything more than pressure.',
  },
  {
    signalType: 'repeated_application_deletion',
    policy: policyFor('olaji.application.removal_pressure'),
    category: 'application',
    types: ['application.deleted'],
    subject: 'user',
    describe: ({ observedCount, windowMinutes }) =>
      `${observedCount} applications were deleted by this account within ${windowMinutes} minutes. ` +
      'Withdrawing an application and starting again is allowed; the same sequence can also be used to escape a review that was going badly. ' +
      'Check what the deleted applications contained and whether any had been reviewed.',
  },
  {
    signalType: 'repeated_document_replacement',
    policy: policyFor('olaji.document.replacement_pressure'),
    category: 'document',
    types: ['document.updated', 'document.deleted'],
    subject: 'user',
    describe: ({ observedCount, windowMinutes }) =>
      `${observedCount} document updates or deletions were recorded for this account within ${windowMinutes} minutes. ` +
      'Correcting an upload, or replacing a scan a reviewer asked to be clearer, produces the same count. ' +
      'This rule never inspects document contents; it counts recorded changes only.',
  },
  {
    signalType: 'repeated_document_access_denial',
    policy: policyFor('olaji.document.access_denial_pressure'),
    category: 'document',
    types: ['document.access_denied'],
    subject: 'user',
    describe: ({ observedCount, windowMinutes }) =>
      `${observedCount} attempts to open documents belonging to another account or organisation were refused within ${windowMinutes} minutes. ` +
      'A stale link on a shared device explains one refusal; repeated refusals against documents that exist suggest someone is testing identifiers. ' +
      'No document was read in any of these attempts, or they would not have been refused.',
  },
  {
    signalType: 'repeated_organisation_ownership_change',
    policy: policyFor('olaji.organisation.ownership_churn'),
    category: 'account',
    types: ['account.ownership_transferred'],
    subject: 'organisation',
    describe: ({ observedCount, windowMinutes }) =>
      `Ownership of this organisation changed ${observedCount} times within ${windowMinutes} minutes. ` +
      'A planned handover happens once and is documented; repeated transfers in a short period are consistent with a dispute or a compromised owner account. ' +
      'Speak to the named owners before drawing a conclusion.',
  },
  {
    signalType: 'repeated_organisation_privilege_change',
    policy: policyFor('olaji.organisation.privilege_churn'),
    category: 'account',
    types: ['account.member_role_changed', 'account.member_removed'],
    subject: 'organisation',
    describe: ({ observedCount, windowMinutes }) =>
      `${observedCount} role changes or member removals were recorded for this organisation within ${windowMinutes} minutes. ` +
      'Setting up a team produces this in one sitting; so does a member quietly granting themselves a stronger role. ' +
      'Read the individual changes, not just the count.',
  },
  {
    signalType: 'repeated_payment_webhook_rejection',
    policy: policyFor('olaji.payment.webhook_rejection_pressure'),
    category: 'payment',
    types: ['payment.webhook_rejected'],
    subject: 'organisation',
    describe: ({ observedCount, windowMinutes }) =>
      `${observedCount} payment-provider webhooks were refused for this organisation within ${windowMinutes} minutes. ` +
      'A rotated signing secret or a misconfigured endpoint explains a run of refusals; so does a forged callback trying to settle a payment. ' +
      'No entitlement or balance was changed by any refused webhook.',
  },
  {
    signalType: 'repeated_integration_payload_mismatch',
    policy: policyFor('olaji.integration.payload_tampering'),
    category: 'integration',
    types: ['integration.action_tampered'],
    subject: 'integration',
    describe: ({ observedCount, windowMinutes }) =>
      `${observedCount} integration requests failed signature or payload verification within ${windowMinutes} minutes. ` +
      'A client that re-serialises its body produces this innocently; an attempt to alter an approved action produces it deliberately. ' +
      'The request was refused either way; review the client before re-enabling it.',
  },
];

const MAX_EVIDENCE = 20;

/**
 * Registers the in-code policy versions in the database, so a finding's policy
 * reference always resolves to a stored row. Idempotent: an existing version is
 * left untouched, including its activation time.
 */
export async function ensurePolicyVersions(
  db: AppDatabase,
  options: { now?: Date; actorUserId?: string | null } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  let written = 0;

  for (const policy of POLICY_DEFINITIONS) {
    const inserted = await db
      .insert(securityPolicies)
      .values({
        key: policy.key,
        version: policy.version,
        name: policy.name,
        description: policy.description,
        status: 'active',
        definition: {
          windowMinutes: policy.windowMinutes,
          thresholds: policy.thresholds,
          maxOutcome: policy.maxOutcome,
          mayRestrict: policy.mayRestrict,
        },
        mayRestrict: policy.mayRestrict,
        createdByUserId: options.actorUserId ?? null,
        activatedAt: now,
      })
      .onConflictDoNothing({ target: [securityPolicies.key, securityPolicies.version] })
      .returning({ id: securityPolicies.id });
    written += inserted.length;
  }

  return written;
}

export type RiskEvaluationReport = {
  ranAt: string;
  examined: number;
  processed: number;
  failed: number;
  findingsCreated: number;
  findingsSkipped: number;
  policiesRegistered: number;
};

type SubjectGroup = {
  rule: RiskRule;
  subjectId: string;
  eventIds: string[];
};

/**
 * Runs every rule over the pending queue.
 *
 * One pass per run, bounded by `limit`. Each group is evaluated in its own
 * transaction: the finding, its evidence and the derived "OLAJI looked at this"
 * event either all land or none do. A failure marks the events failed and keeps
 * going, so one bad group cannot stall the queue.
 */
export async function runRiskEvaluation(
  db: AppDatabase,
  options: { now?: Date; limit?: number } = {},
): Promise<RiskEvaluationReport> {
  const now = options.now ?? new Date();
  const policiesRegistered = await ensurePolicyVersions(db, { now });
  const events = await pendingEvents(db, { limit: options.limit ?? 200 });

  const groups = new Map<string, SubjectGroup>();
  const unattributed: string[] = [];

  for (const event of events) {
    const rule = RISK_RULES.find(
      (candidate) => candidate.category === event.category && candidate.types.includes(event.type),
    );
    const subjectId = rule
      ? rule.subject === 'user'
        ? event.actorUserId
        : rule.subject === 'organisation'
          ? event.organisationId
          : event.actorIntegrationId
      : null;

    if (!rule || !subjectId) {
      unattributed.push(event.id);
      continue;
    }

    const key = `${rule.signalType}:${subjectId}`;
    const existing = groups.get(key);
    if (existing) {
      existing.eventIds.push(event.id);
    } else {
      groups.set(key, { rule, subjectId, eventIds: [event.id] });
    }
  }

  const report: RiskEvaluationReport = {
    ranAt: now.toISOString(),
    examined: events.length,
    processed: 0,
    failed: 0,
    findingsCreated: 0,
    findingsSkipped: 0,
    policiesRegistered,
  };

  report.processed += await markEventsProcessed(db, unattributed, { now });

  for (const group of groups.values()) {
    try {
      const created = await evaluateGroup(db, group, now);
      report.processed += await markEventsProcessed(db, group.eventIds, { now });
      if (created) report.findingsCreated += 1;
      else report.findingsSkipped += 1;
    } catch (error) {
      report.failed += group.eventIds.length;
      for (const eventId of group.eventIds) {
        await markEventFailed(db, eventId, error, { now });
      }
    }
  }

  return report;
}

async function evaluateGroup(db: AppDatabase, group: SubjectGroup, now: Date): Promise<boolean> {
  const windowStart = new Date(now.getTime() - group.rule.policy.windowMinutes * 60 * 1000);
  const subjectColumn = SUBJECT_COLUMN[group.rule.subject];

  const [totals] = await db
    .select({ total: count() })
    .from(securityEvents)
    .where(
      and(
        inArray(securityEvents.type, [...group.rule.types]),
        eq(subjectColumn, group.subjectId),
        gte(securityEvents.occurredAt, windowStart),
        lte(securityEvents.occurredAt, now),
      ),
    );

  const observedCount = Number(totals?.total ?? 0);
  if (observedCount === 0) return false;

  const evidenceRows = await db
    .select({
      id: securityEvents.id,
      type: securityEvents.type,
      occurredAt: securityEvents.occurredAt,
      trust: securityEvents.trust,
    })
    .from(securityEvents)
    .where(
      and(
        inArray(securityEvents.type, [...group.rule.types]),
        eq(subjectColumn, group.subjectId),
        gte(securityEvents.occurredAt, windowStart),
        lte(securityEvents.occurredAt, now),
      ),
    )
    .orderBy(desc(securityEvents.occurredAt))
    .limit(MAX_EVIDENCE);

  const decision = evaluatePolicy(group.rule.policy, {
    observedCount,
    evidenceCount: evidenceRows.length,
    trustLevels: evidenceRows.map((row) => row.trust as SecurityEventTrust),
    humanReviewed: false,
  });

  // Below the lowest threshold the policy says "allow": nothing is recorded, so
  // a quiet account never acquires a finding just for existing.
  if (!decision.matched) return false;

  const bucket = Math.floor(now.getTime() / (group.rule.policy.windowMinutes * 60 * 1000));
  const findingKey = `${group.rule.signalType}:${group.subjectId}:${bucket}`;
  const explanation = group.rule.describe({
    observedCount,
    windowMinutes: group.rule.policy.windowMinutes,
  });

  const recorded = await recordFinding(
    db,
    {
      findingKey,
      signalType: group.rule.signalType,
      category: group.rule.category,
      level: decision.level,
      severity: decision.severity,
      confidence: decision.confidence,
      explanation,
      subject: { type: group.rule.subject, id: group.subjectId },
      policyKey: decision.policyKey,
      policyVersion: decision.policyVersion,
      evidence: evidenceRows,
      derivedEventType: 'abuse.observation_pressure',
      derivedMetadata: {
        observedTypes: group.rule.types,
        observedCount,
      },
    },
    now,
  );

  return recorded !== null;
}

/**
 * Writes a finding, its evidence, its alert and OLAJI's own derived event in
 * one transaction.
 *
 * The four writes belong together: a finding without its evidence is not
 * reviewable, and a finding nobody was told about is not operationally useful.
 * If any write fails the transaction rolls back and the caller can retry, which
 * is safe because the finding key is unique.
 */
export type FindingDraft = {
  findingKey: string;
  signalType: string;
  category: SecurityEventCategory;
  level: RiskLevel;
  severity: number;
  confidence: number;
  explanation: string;
  subject: { type: RiskSubject; id: string };
  policyKey: string;
  policyVersion: number;
  evidence: readonly { id: string; type: string; occurredAt: Date }[];
  /** Which derived event records OLAJI's conclusion. */
  derivedEventType: string;
  derivedMetadata?: Record<string, unknown>;
};

/** Returns the new finding id, or null when this key was already recorded. */
export async function recordFinding(
  db: AppDatabase,
  draft: FindingDraft,
  now: Date,
): Promise<string | null> {
  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(riskFindings)
      .values({
        findingKey: draft.findingKey,
        eventId: draft.evidence[0]?.id ?? null,
        signalType: draft.signalType,
        level: draft.level,
        severity: draft.severity,
        confidence: draft.confidence,
        explanation: draft.explanation,
        subjectUserId: draft.subject.type === 'user' ? draft.subject.id : null,
        subjectOrganisationId: draft.subject.type === 'organisation' ? draft.subject.id : null,
        subjectIntegrationId: draft.subject.type === 'integration' ? draft.subject.id : null,
        policyKey: draft.policyKey,
        policyVersion: draft.policyVersion,
        evaluatedAt: now,
      })
      .onConflictDoNothing({ target: riskFindings.findingKey })
      .returning({ id: riskFindings.id });

    if (inserted.length === 0) return null;
    const findingId = inserted[0]!.id;

    if (draft.evidence.length > 0) {
      await tx
        .insert(riskFindingEvidence)
        .values(
          draft.evidence.map((row) => ({
            findingId,
            eventId: row.id,
            note: `${row.type} observed at ${row.occurredAt.toISOString()}`,
          })),
        )
        .onConflictDoNothing();
    }

    await raiseAlertForFinding(tx, {
      findingId,
      signalType: draft.signalType,
      category: draft.category,
      level: draft.level,
      severity: draft.severity,
      confidence: draft.confidence,
      subjectUserId: draft.subject.type === 'user' ? draft.subject.id : null,
      caseOpen: false,
      now,
    });

    await insertSecurityEvent(
      tx,
      {
        eventKey: `derived:${draft.findingKey}`,
        category: 'abuse',
        type: draft.derivedEventType,
        occurredAt: now,
        actorType: 'system',
        actorUserId: draft.subject.type === 'user' ? draft.subject.id : null,
        actorIntegrationId: draft.subject.type === 'integration' ? draft.subject.id : null,
        organisationId: draft.subject.type === 'organisation' ? draft.subject.id : null,
        sourceModule: 'olaji.risk',
        trust: 'derived',
        metadata: {
          signalType: draft.signalType,
          level: draft.level,
          policyKey: draft.policyKey,
          policyVersion: draft.policyVersion,
          findingId,
          ...draft.derivedMetadata,
        },
      },
      { now },
    );

    // An organisation that has chosen a security contact hears about a finding
    // that names it. In-app only, and only through the organisation's own
    // setting: a platform-level finding never reaches an organisation.
    if (draft.subject.type === 'organisation') {
      await notifyOrganisationOfFinding(tx, {
        organisationId: draft.subject.id,
        findingId,
        now,
      });
    }

    return findingId;
  });
}

/* ------------------------------------------------------------------ review */

export const findingReviewSchema = z.object({
  findingId: z.string().uuid(),
  status: z.enum(['in_review', 'confirmed', 'dismissed']),
  note: z.string().trim().min(10).max(1000),
});

export type ReviewFindingResult =
  | { ok: true; status: RiskReviewStatus }
  | { ok: false; code: 'not_found' | 'invalid' | 'conflict'; message: string };

/**
 * Records a human decision about a finding.
 *
 * Review never changes a user's access. It records that a person looked, what
 * they concluded and why. `dismissed` and `confirmed` both require a note: a
 * closed finding with no reasoning is not auditable.
 */
export async function reviewFinding(
  db: AppDatabase,
  input: {
    actor: Actor;
    findingId: string;
    status: 'in_review' | 'confirmed' | 'dismissed';
    note: string;
    now?: Date;
  },
): Promise<ReviewFindingResult> {
  assertSecurityManage(input.actor);

  const parsed = findingReviewSchema.safeParse({
    findingId: input.findingId,
    status: input.status,
    note: input.note,
  });
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'A review note of at least 10 characters is required.',
    };
  }

  const now = input.now ?? new Date();
  const [finding] = await db
    .select({ id: riskFindings.id, status: riskFindings.reviewStatus, level: riskFindings.level })
    .from(riskFindings)
    .where(eq(riskFindings.id, parsed.data.findingId))
    .limit(1);

  if (!finding) {
    return { ok: false, code: 'not_found', message: 'That finding does not exist.' };
  }

  const terminal = finding.status === 'confirmed' || finding.status === 'dismissed';
  if (terminal && finding.status !== parsed.data.status) {
    return {
      ok: false,
      code: 'conflict',
      message:
        'This finding is already closed. Reopen it deliberately rather than overwriting a decision.',
    };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(riskFindings)
      .set({
        reviewStatus: parsed.data.status,
        // The status-only path records no outcome; leaving a stale one behind
        // would contradict the new state.
        reviewOutcome: null,
        reviewedByUserId: input.actor.userId,
        reviewedAt: now,
        reviewNote: parsed.data.note,
        updatedAt: now,
      })
      .where(eq(riskFindings.id, parsed.data.findingId));

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: `security.finding.${parsed.data.status}`,
      entityType: 'risk_finding',
      entityId: parsed.data.findingId,
      metadata: { previousStatus: finding.status, level: finding.level },
    });
  });

  return { ok: true, status: parsed.data.status };
}

/* --------------------------------------------------------------- outcomes */

export const REVIEW_OUTCOME_VALUES = [
  'confirmed_violation',
  'benign',
  'insufficient_evidence',
  'duplicate',
  'needs_investigation',
] as const;

/**
 * The workflow state each conclusion belongs to. A conclusion is a reason; the
 * status is the state of the review. Keeping the mapping in one place means the
 * database check and the service can never disagree about which pairs are legal.
 */
const OUTCOME_STATUS: Record<RiskReviewOutcome, 'in_review' | 'confirmed' | 'dismissed'> = {
  confirmed_violation: 'confirmed',
  benign: 'dismissed',
  duplicate: 'dismissed',
  insufficient_evidence: 'dismissed',
  needs_investigation: 'in_review',
};

export const findingOutcomeSchema = z.object({
  findingId: z.string().uuid(),
  outcome: z.enum(REVIEW_OUTCOME_VALUES),
  note: z.string().trim().min(10).max(1000),
});

export type RecordOutcomeResult =
  | { ok: true; status: 'in_review' | 'confirmed' | 'dismissed'; outcome: RiskReviewOutcome }
  | { ok: false; code: 'not_found' | 'invalid' | 'conflict'; message: string };

/**
 * Records a reviewer's conclusion.
 *
 * The outcome is stored next to the workflow state it implies, with the policy
 * and version that produced the finding, so rule quality can be reported
 * without reading free text. Recording an outcome never changes access, never
 * modifies a rule, and never feeds back into detection: the rule that produced
 * the finding keeps running exactly as shipped.
 */
export async function recordFindingOutcome(
  db: AppDatabase,
  input: {
    actor: Actor;
    findingId: string;
    outcome: RiskReviewOutcome;
    note: string;
    now?: Date;
  },
): Promise<RecordOutcomeResult> {
  assertSecurityManage(input.actor);

  const parsed = findingOutcomeSchema.safeParse({
    findingId: input.findingId,
    outcome: input.outcome,
    note: input.note,
  });
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid',
      message: 'Choose an outcome and give a reason of at least 10 characters.',
    };
  }

  const now = input.now ?? new Date();
  const [finding] = await db
    .select({
      id: riskFindings.id,
      status: riskFindings.reviewStatus,
      outcome: riskFindings.reviewOutcome,
      level: riskFindings.level,
      policyKey: riskFindings.policyKey,
      policyVersion: riskFindings.policyVersion,
    })
    .from(riskFindings)
    .where(eq(riskFindings.id, parsed.data.findingId))
    .limit(1);

  if (!finding) {
    return { ok: false, code: 'not_found', message: 'That finding does not exist.' };
  }

  const status = OUTCOME_STATUS[parsed.data.outcome];
  const closed = finding.status === 'confirmed' || finding.status === 'dismissed';
  if (closed && finding.status !== status) {
    return {
      ok: false,
      code: 'conflict',
      message:
        'This finding is already closed with a different conclusion. Reopen it deliberately rather than overwriting a decision.',
    };
  }

  await db.transaction(async (tx) => {
    await tx
      .update(riskFindings)
      .set({
        reviewStatus: status,
        reviewOutcome: parsed.data.outcome,
        reviewedByUserId: input.actor.userId,
        reviewedAt: now,
        reviewNote: parsed.data.note,
        updatedAt: now,
      })
      .where(eq(riskFindings.id, parsed.data.findingId));

    await recordAuditEvent(tx, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'security.finding.outcome_recorded',
      entityType: 'risk_finding',
      entityId: parsed.data.findingId,
      metadata: {
        previousStatus: finding.status,
        previousOutcome: finding.outcome,
        outcome: parsed.data.outcome,
        status,
        level: finding.level,
        policyKey: finding.policyKey,
        policyVersion: finding.policyVersion,
      },
    });
  });

  return { ok: true, status, outcome: parsed.data.outcome };
}

/* ------------------------------------------------------------------ reads */

export type FindingSummary = {
  id: string;
  level: RiskLevel;
  signalType: string;
  confidence: number;
  severity: number;
  reviewStatus: RiskReviewStatus;
  /** The reviewer's recorded conclusion, when one was given. */
  reviewOutcome: RiskReviewOutcome | null;
  explanation: string;
  policyKey: string;
  policyVersion: number;
  evaluatedAt: Date;
  subjectUserId: string | null;
  subjectIntegrationId: string | null;
  caseId: string | null;
  evidenceCount: number;
};

const FINDING_COLUMNS = {
  id: riskFindings.id,
  level: riskFindings.level,
  signalType: riskFindings.signalType,
  confidence: riskFindings.confidence,
  severity: riskFindings.severity,
  reviewStatus: riskFindings.reviewStatus,
  reviewOutcome: riskFindings.reviewOutcome,
  explanation: riskFindings.explanation,
  policyKey: riskFindings.policyKey,
  policyVersion: riskFindings.policyVersion,
  evaluatedAt: riskFindings.evaluatedAt,
  subjectUserId: riskFindings.subjectUserId,
  subjectIntegrationId: riskFindings.subjectIntegrationId,
  caseId: riskFindings.caseId,
} as const;

/**
 * Evidence totals in one grouped query rather than a correlated subquery per
 * row: the list is small, and a plain join is easier to reason about than SQL
 * assembled inside a projection.
 */
async function evidenceCounts(
  db: AppDatabase,
  findingIds: readonly string[],
): Promise<Map<string, number>> {
  if (findingIds.length === 0) return new Map();
  const rows = await db
    .select({ findingId: riskFindingEvidence.findingId, total: count() })
    .from(riskFindingEvidence)
    .where(inArray(riskFindingEvidence.findingId, [...findingIds]))
    .groupBy(riskFindingEvidence.findingId);
  return new Map(rows.map((row) => [row.findingId, Number(row.total)]));
}

export async function listFindings(
  db: AppDatabase,
  options: {
    reviewStatus?: RiskReviewStatus | 'open_or_in_review';
    level?: RiskLevel;
    limit?: number;
  } = {},
): Promise<FindingSummary[]> {
  const limit = Math.min(Math.max(options.limit ?? 25, 1), 100);

  const conditions = [];
  if (options.reviewStatus === 'open_or_in_review') {
    conditions.push(inArray(riskFindings.reviewStatus, ['open', 'in_review']));
  } else if (options.reviewStatus) {
    conditions.push(eq(riskFindings.reviewStatus, options.reviewStatus));
  }
  if (options.level) conditions.push(eq(riskFindings.level, options.level));

  const rows = await db
    .select(FINDING_COLUMNS)
    .from(riskFindings)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(riskFindings.createdAt))
    .limit(limit);

  const counts = await evidenceCounts(
    db,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({ ...row, evidenceCount: counts.get(row.id) ?? 0 }));
}

export type FindingEvidenceRow = {
  eventId: string;
  type: string;
  category: SecurityEventCategory;
  occurredAt: Date;
  trust: SecurityEventTrust;
  sourceModule: string;
  note: string | null;
  metadata: Record<string, unknown>;
};

export type FindingAuditRow = {
  action: string;
  createdAt: Date;
  actorEmail: string | null;
  metadata: Record<string, unknown>;
};

/**
 * The finding's own history, read from the audit trail rather than duplicated.
 * Every review decision already writes there, so the page shows the same record
 * an auditor would find.
 */
export async function listFindingReviewHistory(
  db: AppDatabase,
  findingId: string,
  options: { limit?: number } = {},
): Promise<FindingAuditRow[]> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  return db
    .select({
      action: auditEvents.action,
      createdAt: auditEvents.createdAt,
      actorEmail: users.email,
      metadata: auditEvents.metadata,
    })
    .from(auditEvents)
    .leftJoin(users, eq(users.id, auditEvents.actorUserId))
    .where(and(eq(auditEvents.entityType, 'risk_finding'), eq(auditEvents.entityId, findingId)))
    .orderBy(desc(auditEvents.createdAt))
    .limit(limit);
}

export async function getFinding(
  db: AppDatabase,
  findingId: string,
): Promise<{
  finding: FindingSummary;
  evidence: FindingEvidenceRow[];
  caseReference: string | null;
} | null> {
  const [row] = await db
    .select(FINDING_COLUMNS)
    .from(riskFindings)
    .where(eq(riskFindings.id, findingId))
    .limit(1);

  if (!row) return null;

  const [counts, evidence, caseRow] = await Promise.all([
    evidenceCounts(db, [row.id]),
    db
      .select({
        eventId: securityEvents.id,
        type: securityEvents.type,
        category: securityEvents.category,
        occurredAt: securityEvents.occurredAt,
        trust: securityEvents.trust,
        sourceModule: securityEvents.sourceModule,
        note: riskFindingEvidence.note,
        metadata: securityEvents.metadata,
      })
      .from(riskFindingEvidence)
      .innerJoin(securityEvents, eq(securityEvents.id, riskFindingEvidence.eventId))
      .where(eq(riskFindingEvidence.findingId, findingId))
      .orderBy(desc(securityEvents.occurredAt))
      .limit(MAX_EVIDENCE),
    row.caseId
      ? db
          .select({ reference: securityCases.reference })
          .from(securityCases)
          .where(eq(securityCases.id, row.caseId))
          .limit(1)
      : Promise.resolve([]),
  ]);

  return {
    finding: { ...row, evidenceCount: counts.get(row.id) ?? 0 },
    evidence,
    caseReference: caseRow[0]?.reference ?? null,
  };
}

export type LevelCounts = Record<RiskLevel, number>;

export async function openFindingCounts(db: AppDatabase): Promise<LevelCounts> {
  const rows = await db
    .select({ level: riskFindings.level, total: count() })
    .from(riskFindings)
    .where(inArray(riskFindings.reviewStatus, ['open', 'in_review']))
    .groupBy(riskFindings.level);

  const counts: LevelCounts = {
    informational: 0,
    low: 0,
    medium: 0,
    high: 0,
    critical: 0,
  };
  for (const row of rows) counts[row.level] = Number(row.total);
  return counts;
}
