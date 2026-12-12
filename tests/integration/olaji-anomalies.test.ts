import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditEvents,
  riskFindingEvidence,
  riskFindings,
  securityEventProcessing,
  securityEvents,
  securityPolicies,
  securityRuleSettings,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { ANOMALY_RULES, runAnomalyEvaluation } from '@/modules/olaji/anomalies';
import { recordSecurityEvent } from '@/modules/olaji/events';
import { loadSecurityIntelligence } from '@/modules/olaji/intelligence';
import { recordFindingOutcome, runRiskEvaluation } from '@/modules/olaji/risk';
import { listRuleHistory, listRuleRegistry, setRuleState } from '@/modules/olaji/rules';
import { createTestDatabase } from './support';

/**
 * OLAJI milestone 4: behavioural baselines, sequences, reviewer conclusions and
 * the rule registry, exercised against a real database.
 *
 * Every fixture is a stored security event. Nothing is stubbed, so a passing
 * test means the queries, the arithmetic and the constraints agree.
 */

let db: AppDatabase;
let close: () => Promise<void>;
let counter = 0;

const DAY_MS = 24 * 60 * 60 * 1000;

function key(label = 'event'): string {
  counter += 1;
  return `test:${label}:${counter}`;
}

async function makeUser(label: string): Promise<string> {
  counter += 1;
  const [row] = await db
    .insert(users)
    .values({
      email: `${label}+${counter}@test.dev`,
      displayName: label,
      status: 'active',
      platformRole: 'member',
    })
    .returning({ id: users.id });
  return row!.id;
}

function adminActor(userId: string): Actor {
  return { userId, platformRole: 'admin', memberships: [] };
}

async function event(input: {
  category: 'identity' | 'application' | 'account' | 'document' | 'payment' | 'integration';
  type: string;
  actorUserId?: string | null;
  organisationId?: string | null;
  actorIntegrationId?: string | null;
  targetId?: string | null;
  occurredAt: Date;
}) {
  return recordSecurityEvent(db, {
    eventKey: key(input.type),
    category: input.category,
    type: input.type,
    occurredAt: input.occurredAt,
    actorUserId: input.actorUserId ?? null,
    organisationId: input.organisationId ?? null,
    actorIntegrationId: input.actorIntegrationId ?? null,
    targetId: input.targetId ?? null,
    targetType: input.targetId ? 'application' : null,
    sourceModule: 'test',
    trust: 'authoritative',
  });
}

/** A quiet history: one failed sign-in a day for four weeks. */
async function seedQuietHistory(userId: string, now: Date): Promise<void> {
  for (let day = 28; day >= 1; day -= 1) {
    await event({
      category: 'identity',
      type: 'identity.sign_in_failed',
      actorUserId: userId,
      occurredAt: new Date(now.getTime() - day * DAY_MS),
    });
  }
}

beforeAll(async () => {
  const created = await createTestDatabase();
  db = created.db;
  close = async () => {
    await created.client.close();
  };
});

afterAll(async () => {
  await close();
});

beforeEach(async () => {
  await db.delete(riskFindingEvidence);
  await db.delete(riskFindings);
  await db.delete(securityEventProcessing);
  await db.delete(securityEvents);
  await db.delete(securityPolicies);
  await db.delete(securityRuleSettings);
  await db.delete(auditEvents);
});

describe('baseline deviation', () => {
  it('raises a finding when a quiet account suddenly produces a burst', async () => {
    const userId = await makeUser('quiet-burst');
    const now = new Date('2026-03-10T12:00:00.000Z');
    await seedQuietHistory(userId, now);

    for (let i = 0; i < 6; i += 1) {
      await event({
        category: 'identity',
        type: 'identity.sign_in_failed',
        actorUserId: userId,
        occurredAt: new Date(now.getTime() - (i + 1) * 60_000),
      });
    }

    const report = await runAnomalyEvaluation(db, { now });
    expect(report.failures).toEqual([]);
    expect(report.findingsCreated).toBe(1);
    expect(report.failed).toBe(0);

    const [finding] = await db
      .select()
      .from(riskFindings)
      .where(eq(riskFindings.signalType, 'baseline_auth_failure_spike'));

    expect(finding).toBeDefined();
    expect(finding!.subjectUserId).toBe(userId);
    expect(finding!.policyKey).toBe('olaji.baseline.auth_failure_spike');
    // The explanation states the count and the subject's own ordinary level,
    // so a reviewer can check the arithmetic without opening the rule.
    expect(finding!.explanation).toContain('6 failed sign-in');
    expect(finding!.explanation).toContain('Ordinary activity for this subject sits at or below');

    const evidence = await db
      .select()
      .from(riskFindingEvidence)
      .where(eq(riskFindingEvidence.findingId, finding!.id));
    expect(evidence.length).toBe(6);
  });

  it('records nothing for an account with no history, however many events arrive', async () => {
    const userId = await makeUser('brand-new');
    const now = new Date('2026-03-10T12:00:00.000Z');

    for (let i = 0; i < 8; i += 1) {
      await event({
        category: 'identity',
        type: 'identity.sign_in_failed',
        actorUserId: userId,
        occurredAt: new Date(now.getTime() - (i + 1) * 60_000),
      });
    }

    const report = await runAnomalyEvaluation(db, { now });
    expect(report.findingsCreated).toBe(0);
    expect(report.skippedInsufficientBaseline).toBeGreaterThan(0);
  });

  it('records nothing when the burst is inside the account own normal range', async () => {
    const userId = await makeUser('noisy-account');
    const now = new Date('2026-03-10T12:00:00.000Z');

    // Four failures every day for four weeks: a burst of four is ordinary here.
    for (let day = 28; day >= 1; day -= 1) {
      for (let i = 0; i < 4; i += 1) {
        await event({
          category: 'identity',
          type: 'identity.sign_in_failed',
          actorUserId: userId,
          occurredAt: new Date(now.getTime() - day * DAY_MS - i * 60_000),
        });
      }
    }
    for (let i = 0; i < 4; i += 1) {
      await event({
        category: 'identity',
        type: 'identity.sign_in_failed',
        actorUserId: userId,
        occurredAt: new Date(now.getTime() - (i + 1) * 60_000),
      });
    }

    const report = await runAnomalyEvaluation(db, { now });
    expect(report.findingsCreated).toBe(0);
  });

  it('is idempotent: a second pass over the same window records nothing new', async () => {
    const userId = await makeUser('idempotent');
    const now = new Date('2026-03-10T12:00:00.000Z');
    await seedQuietHistory(userId, now);
    for (let i = 0; i < 6; i += 1) {
      await event({
        category: 'identity',
        type: 'identity.sign_in_failed',
        actorUserId: userId,
        occurredAt: new Date(now.getTime() - (i + 1) * 60_000),
      });
    }

    const first = await runAnomalyEvaluation(db, { now });
    const second = await runAnomalyEvaluation(db, { now });
    expect(first.findingsCreated).toBe(1);
    expect(second.findingsCreated).toBe(0);
  });

  it('defers to an absolute rule that already reported the same behaviour', async () => {
    const userId = await makeUser('already-reported');
    const now = new Date('2026-03-10T12:00:00.000Z');
    await seedQuietHistory(userId, now);
    for (let i = 0; i < 6; i += 1) {
      await event({
        category: 'identity',
        type: 'identity.sign_in_failed',
        actorUserId: userId,
        occurredAt: new Date(now.getTime() - (i + 1) * 60_000),
      });
    }

    await db.insert(riskFindings).values({
      findingKey: `repeated_failed_sign_in:${userId}:1`,
      signalType: 'repeated_failed_sign_in',
      level: 'medium',
      severity: 3,
      confidence: 70,
      explanation: 'Six failed sign-ins in an hour.',
      subjectUserId: userId,
      policyKey: 'olaji.auth.failed_sign_in_pressure',
      policyVersion: 1,
      evaluatedAt: now,
    });

    const report = await runAnomalyEvaluation(db, { now });
    expect(report.findingsCreated).toBe(0);
    expect(report.skippedCovered).toBe(1);
  });

  it('stops raising findings when an operator pauses the rule, and says why', async () => {
    const admin = await makeUser('rule-operator');
    const userId = await makeUser('paused-subject');
    const now = new Date('2026-03-10T12:00:00.000Z');
    await seedQuietHistory(userId, now);
    for (let i = 0; i < 6; i += 1) {
      await event({
        category: 'identity',
        type: 'identity.sign_in_failed',
        actorUserId: userId,
        occurredAt: new Date(now.getTime() - (i + 1) * 60_000),
      });
    }

    const paused = await setRuleState(db, {
      actor: adminActor(admin),
      ruleKey: 'olaji.baseline.auth_failure_spike',
      enabled: false,
      reason: 'Investigating a shared office IP; pausing until the network is confirmed.',
      now,
    });
    expect(paused.ok).toBe(true);

    const report = await runAnomalyEvaluation(db, { now });
    expect(report.findingsCreated).toBe(0);
    expect(report.rulesPaused).toBeGreaterThan(0);

    const registry = await listRuleRegistry(db);
    const entry = registry.find((rule) => rule.signalType === 'baseline_auth_failure_spike');
    expect(entry?.enabled).toBe(false);
    expect(entry?.pausedReason).toContain('shared office IP');

    const history = await listRuleHistory(db, { ruleKey: 'olaji.baseline.auth_failure_spike' });
    expect(history).toHaveLength(1);
    expect(history[0]!.action).toBe('security.rule.paused');
  });

  it('refuses to pause a rule that this build does not ship', async () => {
    const admin = await makeUser('unknown-rule');
    const result = await setRuleState(db, {
      actor: adminActor(admin),
      ruleKey: 'olaji.invented.rule',
      enabled: false,
      reason: 'This rule does not exist in the registry.',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('unknown_rule');
  });

  it('refuses a rule change without a usable reason', async () => {
    const admin = await makeUser('no-reason');
    const result = await setRuleState(db, {
      actor: adminActor(admin),
      ruleKey: 'olaji.baseline.auth_failure_spike',
      enabled: false,
      reason: 'because',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('invalid');
  });
});

describe('repeated sequence', () => {
  it('notices one reviewer reopening the same application repeatedly', async () => {
    const reviewer = await makeUser('reopener');
    const applicationId = '11111111-1111-4111-8111-111111111111';
    const now = new Date('2026-03-10T12:00:00.000Z');

    for (let i = 0; i < 3; i += 1) {
      await event({
        category: 'application',
        type: 'application.review_reopened',
        actorUserId: reviewer,
        targetId: applicationId,
        occurredAt: new Date(now.getTime() - (i + 1) * DAY_MS),
      });
    }

    const report = await runAnomalyEvaluation(db, { now });
    expect(report.findingsCreated).toBe(1);

    const [finding] = await db
      .select()
      .from(riskFindings)
      .where(eq(riskFindings.signalType, 'repeated_review_reopen'));
    expect(finding?.subjectUserId).toBe(reviewer);
    expect(finding?.explanation).toContain('reopened 3 times');
  });

  it('does not group reopenings of different applications', async () => {
    const reviewer = await makeUser('scattered');
    const now = new Date('2026-03-10T12:00:00.000Z');

    for (let i = 0; i < 3; i += 1) {
      await event({
        category: 'application',
        type: 'application.review_reopened',
        actorUserId: reviewer,
        targetId: `2222222${i}-2222-4222-8222-22222222222${i}`,
        occurredAt: new Date(now.getTime() - (i + 1) * DAY_MS),
      });
    }

    const report = await runAnomalyEvaluation(db, { now });
    expect(report.findingsCreated).toBe(0);
  });
});

describe('reviewer conclusions', () => {
  async function seedFinding(now: Date) {
    const userId = await makeUser('finding-subject');
    const [row] = await db
      .insert(riskFindings)
      .values({
        findingKey: `seed:${userId}`,
        signalType: 'baseline_auth_failure_spike',
        level: 'medium',
        severity: 3,
        confidence: 70,
        explanation: 'Six failed sign-ins in an hour.',
        subjectUserId: userId,
        policyKey: 'olaji.baseline.auth_failure_spike',
        policyVersion: 1,
        evaluatedAt: now,
      })
      .returning({ id: riskFindings.id });
    return row!.id;
  }

  it('stores the conclusion with the state it implies, and audits it', async () => {
    const admin = await makeUser('reviewer');
    const now = new Date('2026-03-10T12:00:00.000Z');
    const findingId = await seedFinding(now);

    const result = await recordFindingOutcome(db, {
      actor: adminActor(admin),
      findingId,
      outcome: 'benign',
      note: 'The account holder was travelling and mistyped the password several times.',
      now,
    });
    expect(result.ok).toBe(true);

    const [stored] = await db.select().from(riskFindings).where(eq(riskFindings.id, findingId));
    expect(stored?.reviewStatus).toBe('dismissed');
    expect(stored?.reviewOutcome).toBe('benign');

    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'security.finding.outcome_recorded'));
    expect(audit).toBeDefined();
    expect(audit!.metadata).toMatchObject({ outcome: 'benign', status: 'dismissed' });
  });

  it('refuses to overwrite a closed decision with a different conclusion', async () => {
    const admin = await makeUser('reviewer-2');
    const now = new Date('2026-03-10T12:00:00.000Z');
    const findingId = await seedFinding(now);

    await recordFindingOutcome(db, {
      actor: adminActor(admin),
      findingId,
      outcome: 'benign',
      note: 'Explained by a locked-out user retrying.',
      now,
    });

    const conflict = await recordFindingOutcome(db, {
      actor: adminActor(admin),
      findingId,
      outcome: 'confirmed_violation',
      note: 'Changed my mind after reading the evidence again.',
      now,
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.code).toBe('conflict');
  });

  it('keeps the finding open when the conclusion is that it needs investigation', async () => {
    const admin = await makeUser('reviewer-3');
    const now = new Date('2026-03-10T12:00:00.000Z');
    const findingId = await seedFinding(now);

    await recordFindingOutcome(db, {
      actor: adminActor(admin),
      findingId,
      outcome: 'needs_investigation',
      note: 'Escalating to the organisation administrator before concluding anything.',
      now,
    });

    const [stored] = await db.select().from(riskFindings).where(eq(riskFindings.id, findingId));
    expect(stored?.reviewStatus).toBe('in_review');
    expect(stored?.reviewOutcome).toBe('needs_investigation');
  });
});

describe('security intelligence report', () => {
  it('counts only what is stored, and suppresses small cohorts', async () => {
    const admin = await makeUser('reporter');
    const now = new Date('2026-03-10T12:00:00.000Z');

    const findingIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const [row] = await db
        .insert(riskFindings)
        .values({
          findingKey: `report:${i}`,
          signalType: 'baseline_auth_failure_spike',
          level: 'low',
          severity: 2,
          confidence: 55,
          explanation: 'A stored observation.',
          policyKey: 'olaji.baseline.auth_failure_spike',
          policyVersion: 1,
          evaluatedAt: new Date(now.getTime() - i * 60_000),
        })
        .returning({ id: riskFindings.id });
      findingIds.push(row!.id);
    }

    await recordFindingOutcome(db, {
      actor: adminActor(admin),
      findingId: findingIds[0]!,
      outcome: 'benign',
      note: 'Mistyped password, confirmed with the account holder.',
      now,
    });

    const report = await loadSecurityIntelligence(db, {
      preset: '30d',
      timezone: 'UTC',
      now,
    });

    expect(report.findings.total).toBe(3);
    expect(report.findings.reviewed).toBe(1);
    expect(report.findings.awaitingReview).toBe(2);
    expect(report.findings.outcomes.find((row) => row.outcome === 'benign')?.count).toBe(1);

    const rule = report.rules.find((entry) => entry.signalType === 'baseline_auth_failure_spike');
    expect(rule?.findings).toBe(3);
    expect(rule?.reviewed).toBe(1);
    // One reviewed finding is not a cohort: the breakdown is withheld.
    expect(rule?.suppressed).toBe(true);
    expect(rule?.outcomes).toBeNull();
    expect(report.suppressedRules).toBeGreaterThan(0);

    // A day with no findings reads as zero rather than being omitted.
    expect(report.detection.length).toBeGreaterThan(0);
    expect(report.detection.every((day) => day.findings >= 0)).toBe(true);
  });

  it('reports zero rather than inventing a trend on an empty platform', async () => {
    const now = new Date('2026-03-10T12:00:00.000Z');
    const report = await loadSecurityIntelligence(db, { preset: '7d', timezone: 'UTC', now });

    expect(report.findings.total).toBe(0);
    expect(report.alerts.raised).toBe(0);
    expect(report.cases.opened).toBe(0);
    expect(report.rules).toEqual([]);
    expect(report.detection.every((day) => day.findings === 0)).toBe(true);
  });
});

describe('rule registry', () => {
  it('describes every shipped rule with a version and an evidence requirement', async () => {
    const registry = await listRuleRegistry(db);
    expect(registry.length).toBeGreaterThanOrEqual(ANOMALY_RULES.length);

    for (const rule of registry) {
      expect(rule.key.startsWith('olaji.')).toBe(true);
      expect(rule.version).toBeGreaterThanOrEqual(1);
      expect(rule.evidenceRequirement.length).toBeGreaterThan(20);
      expect(rule.thresholds.length).toBeGreaterThan(0);
      expect(rule.enabled).toBe(true);
    }

    const kinds = new Set(registry.map((rule) => rule.kind));
    expect(kinds.has('threshold')).toBe(true);
    expect(kinds.has('baseline')).toBe(true);
    expect(kinds.has('sequence')).toBe(true);
  });
});

describe('detection stays deterministic under the absolute rules', () => {
  it('still raises the absolute finding for a burst that also deviates', async () => {
    const userId = await makeUser('both-rules');
    const now = new Date('2026-03-10T12:00:00.000Z');
    await seedQuietHistory(userId, now);
    for (let i = 0; i < 6; i += 1) {
      await event({
        category: 'identity',
        type: 'identity.sign_in_failed',
        actorUserId: userId,
        occurredAt: new Date(now.getTime() - (i + 1) * 60_000),
      });
    }

    const evaluation = await runRiskEvaluation(db, { now });
    expect(evaluation.findingsCreated).toBeGreaterThanOrEqual(1);

    const absolute = await db
      .select()
      .from(riskFindings)
      .where(
        and(
          eq(riskFindings.subjectUserId, userId),
          eq(riskFindings.signalType, 'repeated_failed_sign_in'),
        ),
      );
    expect(absolute).toHaveLength(1);
  });
});
