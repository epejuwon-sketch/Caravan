import { and, count, desc, eq, gte, inArray, lte } from 'drizzle-orm';
import { z } from 'zod';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  riskFindingEvidence,
  riskFindings,
  securityEvents,
  securityPolicies,
} from '@/server/db/schema';
import type {
  RiskLevel,
  RiskReviewStatus,
  SecurityEventCategory,
  SecurityEventTrust,
} from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { assertSecurityManage } from './access';
import { insertSecurityEvent, markEventFailed, markEventsProcessed, pendingEvents } from './events';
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

/** What a rule watches, and which column identifies the subject. */
export type RiskRule = {
  readonly signalType: string;
  readonly policy: SecurityPolicyDefinition;
  readonly category: string;
  readonly type: string;
  readonly subject: 'user' | 'integration';
  readonly describe: (context: { observedCount: number; windowMinutes: number }) => string;
};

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
    type: 'identity.sign_in_failed',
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
    type: 'integration.request_denied',
    subject: 'integration',
    describe: ({ observedCount, windowMinutes }) =>
      `${observedCount} requests from this integration principal were refused at the API boundary within ${windowMinutes} minutes. ` +
      'A misconfigured client retries in exactly this way; so does a caller probing for a scope it was not granted. ' +
      'Review the principal and its recent activity before concluding either.',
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
      (candidate) => candidate.category === event.category && candidate.type === event.type,
    );
    const subjectId =
      rule?.subject === 'user'
        ? event.actorUserId
        : rule?.subject === 'integration'
          ? event.actorIntegrationId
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
  const subjectColumn =
    group.rule.subject === 'user' ? securityEvents.actorUserId : securityEvents.actorIntegrationId;

  const [totals] = await db
    .select({ total: count() })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.type, group.rule.type),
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
      occurredAt: securityEvents.occurredAt,
      trust: securityEvents.trust,
    })
    .from(securityEvents)
    .where(
      and(
        eq(securityEvents.type, group.rule.type),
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

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(riskFindings)
      .values({
        findingKey,
        eventId: group.eventIds[0] ?? null,
        signalType: group.rule.signalType,
        level: decision.level,
        severity: decision.severity,
        confidence: decision.confidence,
        explanation,
        subjectUserId: group.rule.subject === 'user' ? group.subjectId : null,
        subjectIntegrationId: group.rule.subject === 'integration' ? group.subjectId : null,
        policyKey: decision.policyKey,
        policyVersion: decision.policyVersion,
        evaluatedAt: now,
      })
      .onConflictDoNothing({ target: riskFindings.findingKey })
      .returning({ id: riskFindings.id });

    if (inserted.length === 0) return false;
    const findingId = inserted[0]!.id;

    if (evidenceRows.length > 0) {
      await tx
        .insert(riskFindingEvidence)
        .values(
          evidenceRows.map((row) => ({
            findingId,
            eventId: row.id,
            note: `${group.rule.type} observed at ${row.occurredAt.toISOString()}`,
          })),
        )
        .onConflictDoNothing();
    }

    // OLAJI's own conclusion is stored as a derived event, so a later reviewer
    // can see what the system thought and when, separately from the facts.
    await insertSecurityEvent(
      tx,
      {
        eventKey: `derived:${findingKey}`,
        category: 'abuse',
        type: 'abuse.observation_pressure',
        occurredAt: now,
        actorType: 'system',
        actorUserId: group.rule.subject === 'user' ? group.subjectId : null,
        actorIntegrationId: group.rule.subject === 'integration' ? group.subjectId : null,
        sourceModule: 'olaji.risk',
        trust: 'derived',
        metadata: {
          signalType: group.rule.signalType,
          observedCount,
          level: decision.level,
          policyKey: decision.policyKey,
          policyVersion: decision.policyVersion,
          findingId,
        },
      },
      { now },
    );

    return true;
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

/* ------------------------------------------------------------------ reads */

export type FindingSummary = {
  id: string;
  level: RiskLevel;
  signalType: string;
  confidence: number;
  severity: number;
  reviewStatus: RiskReviewStatus;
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

export async function getFinding(
  db: AppDatabase,
  findingId: string,
): Promise<{ finding: FindingSummary; evidence: FindingEvidenceRow[] } | null> {
  const [row] = await db
    .select(FINDING_COLUMNS)
    .from(riskFindings)
    .where(eq(riskFindings.id, findingId))
    .limit(1);

  if (!row) return null;

  const [counts, evidence] = await Promise.all([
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
  ]);

  return { finding: { ...row, evidenceCount: counts.get(row.id) ?? 0 }, evidence };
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
