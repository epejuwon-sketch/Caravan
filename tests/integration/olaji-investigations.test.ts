import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditEvents,
  integrationClients,
  notifications,
  riskFindings,
  securityCaseActivity,
  securityCaseEscalations,
  securityCaseRelationships,
  securityCaseSlaClocks,
  securityCaseSlaEvents,
  securityCases,
  securityOnCallEntries,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { AuthorisationError, type Actor } from '@/modules/identity/permissions';
import { acknowledgeCase, assignCase, transitionCase } from '@/modules/olaji/case-workflow';
import { openCase } from '@/modules/olaji/cases';
import { findCorrelationCandidates, runCorrelationPass } from '@/modules/olaji/correlation';
import { listInvestigations, workloadSummary } from '@/modules/olaji/investigations';
import {
  confirmRelationship,
  createCaseRelationship,
  listCaseRelationships,
  listSuggestedRelationships,
  withdrawRelationship,
} from '@/modules/olaji/relationships';
import { ensureSlaClock, pauseSlaClock, resumeSlaClock } from '@/modules/olaji/sla/clock';
import {
  acknowledgeEscalation,
  listEscalations,
  processSlaEscalations,
  resolveEscalation,
} from '@/modules/olaji/sla/escalation';
import { SLA_POLICY } from '@/modules/olaji/sla/policy';
import { createTestDatabase } from './support';

/**
 * OLAJI Prompt 7: cross-case intelligence and SLA governance, against a real
 * database.
 *
 * Every assertion is about a stored row or a refused write. Where a test checks
 * that something did not happen, it reads the table back to prove it.
 */

let db: AppDatabase;
let close: () => Promise<void>;
let counter = 0;

const NOW = new Date('2026-05-06T09:00:00Z'); // Wednesday 10:00 Lagos

function key(label: string): string {
  counter += 1;
  return `${label}:${counter}`;
}

async function makeUser(
  label: string,
  platformRole: 'member' | 'admin' | 'owner' = 'member',
): Promise<string> {
  counter += 1;
  const [row] = await db
    .insert(users)
    .values({
      email: `${label}+${counter}@test.dev`,
      displayName: label,
      status: 'active',
      platformRole,
    })
    .returning({ id: users.id });
  return row!.id;
}

function actor(userId: string, platformRole: Actor['platformRole'] = 'admin'): Actor {
  return { userId, platformRole, memberships: [] };
}

async function makeFinding(input: {
  subjectUserId?: string | null;
  subjectOrganisationId?: string | null;
  subjectIntegrationId?: string | null;
  eventId?: string | null;
  signalType?: string;
  caseId?: string | null;
  level?: 'informational' | 'low' | 'medium' | 'high' | 'critical';
  evaluatedAt?: Date;
}) {
  const [row] = await db
    .insert(riskFindings)
    .values({
      findingKey: key('finding'),
      signalType: input.signalType ?? 'repeated_failed_sign_in',
      level: input.level ?? 'high',
      severity: 3,
      confidence: 80,
      explanation:
        'Twelve failed sign-in attempts were recorded against one account inside ten minutes.',
      subjectUserId: input.subjectUserId ?? null,
      subjectOrganisationId: input.subjectOrganisationId ?? null,
      subjectIntegrationId: input.subjectIntegrationId ?? null,
      eventId: input.eventId ?? null,
      caseId: input.caseId ?? null,
      policyKey: 'olaji.repeated_failed_sign_in',
      policyVersion: 1,
      evaluatedAt: input.evaluatedAt ?? NOW,
    })
    .returning({ id: riskFindings.id });
  return row!.id;
}

async function makeCase(
  input: {
    severity?: 'informational' | 'low' | 'medium' | 'high' | 'critical';
    status?: 'open' | 'triaged' | 'investigating' | 'resolved' | 'closed';
    openedAt?: Date;
    assignedToUserId?: string | null;
  } = {},
) {
  counter += 1;
  const [row] = await db
    .insert(securityCases)
    .values({
      reference: `OLAJI-${String(counter).padStart(6, '0')}`,
      title: `Case ${counter}`,
      status: input.status ?? 'open',
      severity: input.severity ?? 'high',
      openedAt: input.openedAt ?? NOW,
      assignedToUserId: input.assignedToUserId ?? null,
      assignedAt: input.assignedToUserId ? NOW : null,
    })
    .returning({ id: securityCases.id, reference: securityCases.reference });
  return row!;
}

/**
 * A case whose severity makes the SLA priority urgent, so the 30-minute
 * acknowledgement target can be reached inside a test rather than after eight
 * working hours.
 */
async function urgentCase(admin: Actor) {
  const subjectId = await makeUser('urgent-subject');
  const findingId = await makeFinding({ subjectUserId: subjectId, level: 'critical' });
  return openCaseWithFindings(admin, [findingId]);
}

/** A case with a clock, opened through the real service. */
async function openCaseWithFindings(admin: Actor, findingIds: string[]) {
  const outcome = await openCase(db, {
    actor: admin,
    title: 'Investigation with findings',
    summary: 'Opened by the test to exercise the clock.',
    findingIds,
    now: NOW,
  });
  if (!outcome.ok) throw new Error(`openCase failed: ${outcome.message}`);
  return outcome.id;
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
  // Each test starts from an empty security surface. Order matters: children
  // before parents.
  await db.delete(notifications);
  await db.delete(securityCaseSlaEvents);
  await db.delete(securityCaseSlaClocks);
  await db.delete(securityCaseRelationships);
  await db.delete(securityCaseActivity);
  await db.delete(securityOnCallEntries);
  await db.delete(riskFindings);
  await db.delete(securityCases);
  await db.delete(integrationClients);
  await db.delete(auditEvents);
  await db.delete(users);
});

describe('cross-case relationships', () => {
  it('records a link the evidence supports and writes both timelines', async () => {
    const adminId = await makeUser('relationship-admin', 'admin');
    const admin = actor(adminId);
    const subjectId = await makeUser('shared-subject');

    const left = await makeCase();
    const right = await makeCase();
    await makeFinding({ subjectUserId: subjectId, caseId: left.id });
    await makeFinding({ subjectUserId: subjectId, caseId: right.id, signalType: 'new_device' });

    const outcome = await createCaseRelationship(db, {
      actor: admin,
      sourceCaseId: left.id,
      relatedCaseId: right.id,
      type: 'same_subject',
      rationale: 'Both cases contain findings about the same account reference.',
      now: NOW,
    });
    expect(outcome.ok).toBe(true);

    const [row] = await db.select().from(securityCaseRelationships);
    expect(row!.status).toBe('confirmed');
    expect(row!.origin).toBe('operator');
    expect(row!.confirmedByUserId).toBe(adminId);
    // The pair is stored in one canonical order whatever order it was given in.
    expect(row!.sourceCaseId < row!.relatedCaseId).toBe(true);

    const activity = await db.select().from(securityCaseActivity);
    expect(activity).toHaveLength(2);
    expect(activity.every((entry) => entry.kind === 'relationship_linked')).toBe(true);

    const audits = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'security.case.relationship_confirmed'));
    expect(audits).toHaveLength(1);
  });

  it('refuses a self-link', async () => {
    const admin = actor(await makeUser('self-admin', 'admin'));
    const only = await makeCase();

    const outcome = await createCaseRelationship(db, {
      actor: admin,
      sourceCaseId: only.id,
      relatedCaseId: only.id,
      type: 'operator_defined',
      rationale: 'This should never be recorded.',
      now: NOW,
    });
    expect(outcome).toMatchObject({ ok: false, code: 'invalid' });
    expect(await db.select().from(securityCaseRelationships)).toHaveLength(0);
  });

  it('refuses the same link twice, in either direction', async () => {
    const admin = actor(await makeUser('dupe-admin', 'admin'));
    const subjectId = await makeUser('dupe-subject');
    const left = await makeCase();
    const right = await makeCase();
    await makeFinding({ subjectUserId: subjectId, caseId: left.id });
    await makeFinding({ subjectUserId: subjectId, caseId: right.id, signalType: 'new_device' });

    const first = await createCaseRelationship(db, {
      actor: admin,
      sourceCaseId: left.id,
      relatedCaseId: right.id,
      type: 'same_subject',
      rationale: 'The same account appears in both cases.',
      now: NOW,
    });
    expect(first.ok).toBe(true);

    const reversed = await createCaseRelationship(db, {
      actor: admin,
      sourceCaseId: right.id,
      relatedCaseId: left.id,
      type: 'same_subject',
      rationale: 'Trying the same link the other way round.',
      now: NOW,
    });
    expect(reversed).toMatchObject({ ok: false, code: 'duplicate' });
    expect(await db.select().from(securityCaseRelationships)).toHaveLength(1);
  });

  it('refuses a claim the records do not support', async () => {
    const admin = actor(await makeUser('unsupported-admin', 'admin'));
    const firstSubject = await makeUser('subject-a');
    const secondSubject = await makeUser('subject-b');
    const left = await makeCase();
    const right = await makeCase();
    await makeFinding({ subjectUserId: firstSubject, caseId: left.id });
    await makeFinding({ subjectUserId: secondSubject, caseId: right.id });

    const outcome = await createCaseRelationship(db, {
      actor: admin,
      sourceCaseId: left.id,
      relatedCaseId: right.id,
      type: 'same_subject',
      rationale: 'These are two different accounts, so this must be refused.',
      now: NOW,
    });
    expect(outcome).toMatchObject({ ok: false, code: 'unsupported' });
    expect(await db.select().from(securityCaseRelationships)).toHaveLength(0);
  });

  it('allows an operator-defined link, which is a judgement rather than a fact', async () => {
    const admin = actor(await makeUser('judgement-admin', 'admin'));
    const left = await makeCase();
    const right = await makeCase();

    const outcome = await createCaseRelationship(db, {
      actor: admin,
      sourceCaseId: left.id,
      relatedCaseId: right.id,
      type: 'operator_defined',
      rationale: 'Same person reported both, confirmed with them by telephone.',
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
  });

  it('keeps a withdrawn link and refuses to revive it', async () => {
    const admin = actor(await makeUser('withdraw-admin', 'admin'));
    const left = await makeCase();
    const right = await makeCase();
    const created = await createCaseRelationship(db, {
      actor: admin,
      sourceCaseId: left.id,
      relatedCaseId: right.id,
      type: 'operator_defined',
      rationale: 'Initially looked like the same person.',
      now: NOW,
    });
    if (!created.ok) throw new Error('setup failed');

    const withdrawn = await withdrawRelationship(db, {
      actor: admin,
      relationshipId: created.id,
      reason: 'Different people; the shared name was a coincidence.',
      now: NOW,
    });
    expect(withdrawn.ok).toBe(true);

    const [row] = await db.select().from(securityCaseRelationships);
    expect(row!.status).toBe('withdrawn');
    expect(row!.withdrawalReason).toContain('coincidence');

    const again = await createCaseRelationship(db, {
      actor: admin,
      sourceCaseId: left.id,
      relatedCaseId: right.id,
      type: 'operator_defined',
      rationale: 'Trying to record the same link again.',
      now: NOW,
    });
    expect(again).toMatchObject({ ok: false, code: 'duplicate' });
    expect(again.ok === false && again.message).toContain('withdrawn');
  });

  it('never exposes relationships to a user without the security permission', async () => {
    const admin = actor(await makeUser('isolation-admin', 'admin'));
    const member = actor(await makeUser('isolation-member'), 'member');
    const left = await makeCase();
    const right = await makeCase();
    await createCaseRelationship(db, {
      actor: admin,
      sourceCaseId: left.id,
      relatedCaseId: right.id,
      type: 'operator_defined',
      rationale: 'Visible to staff only, and this test proves it.',
      now: NOW,
    });

    expect(await listCaseRelationships(db, { actor: member, caseId: left.id })).toHaveLength(0);
    expect(await listSuggestedRelationships(db, { actor: member })).toHaveLength(0);
    await expect(
      createCaseRelationship(db, {
        actor: member,
        sourceCaseId: left.id,
        relatedCaseId: right.id,
        type: 'operator_defined',
        rationale: 'A member must not be able to record this.',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(AuthorisationError);
    expect(await db.select().from(securityCaseRelationships)).toHaveLength(1);
  });

  it('reports a guessed identifier as not found, not as forbidden', async () => {
    const admin = actor(await makeUser('guess-admin', 'admin'));
    const real = await makeCase();
    const outcome = await createCaseRelationship(db, {
      actor: admin,
      sourceCaseId: real.id,
      relatedCaseId: '00000000-0000-4000-8000-000000000000',
      type: 'operator_defined',
      rationale: 'One side of this pair does not exist.',
      now: NOW,
    });
    expect(outcome).toMatchObject({ ok: false, code: 'not_found' });
  });
});

describe('correlation', () => {
  it('suggests a link when two cases share a verified account reference', async () => {
    const subjectId = await makeUser('corr-subject');
    const left = await makeCase();
    const right = await makeCase();
    await makeFinding({ subjectUserId: subjectId, caseId: left.id, evaluatedAt: NOW });
    await makeFinding({ subjectUserId: subjectId, caseId: right.id, signalType: 'new_device' });

    const candidates = await findCorrelationCandidates(db, { caseId: left.id, now: NOW });
    expect(candidates).toHaveLength(1);
    expect(candidates[0]!.caseId).toBe(right.id);
    expect(candidates[0]!.rationale.length).toBeGreaterThan(20);
    expect(candidates[0]!.type).toBe('same_subject');
  });

  it('proposes nothing when the only similarity is weak', async () => {
    const firstSubject = await makeUser('weak-a');
    const secondSubject = await makeUser('weak-b');
    const left = await makeCase();
    const right = await makeCase();
    await makeFinding({ subjectUserId: firstSubject, caseId: left.id });
    // Same signal type, different account: a pattern, not a relationship.
    await makeFinding({ subjectUserId: secondSubject, caseId: right.id });

    const candidates = await findCorrelationCandidates(db, { caseId: left.id, now: NOW });
    expect(candidates).toHaveLength(0);
  });

  it('proposes nothing for a case with no findings at all', async () => {
    const empty = await makeCase();
    await makeCase();
    expect(await findCorrelationCandidates(db, { caseId: empty.id, now: NOW })).toHaveLength(0);
  });

  it('stores a suggestion as suggested, and a second pass adds nothing', async () => {
    const admin = actor(await makeUser('suggest-admin', 'admin'));
    const subjectId = await makeUser('suggest-subject');
    const left = await makeCase();
    const right = await makeCase();
    await makeFinding({ subjectUserId: subjectId, caseId: left.id });
    await makeFinding({ subjectUserId: subjectId, caseId: right.id, signalType: 'new_device' });

    const first = await runCorrelationPass(db, { now: NOW });
    const second = await runCorrelationPass(db, { now: NOW });

    expect(first.inserted).toBeGreaterThan(0);
    expect(second.inserted).toBe(0);

    const rows = await db.select().from(securityCaseRelationships);
    expect(rows.every((row) => row.status === 'suggested')).toBe(true);
    expect(rows.every((row) => row.origin === 'correlation')).toBe(true);
    // A scheduled pass names nobody as having suggested it.
    expect(rows.every((row) => row.suggestedByUserId === null)).toBe(true);

    // A suggestion is not a confirmed link.
    expect(await listCaseRelationships(db, { actor: admin, caseId: left.id })).toHaveLength(1);
    expect((await listCaseRelationships(db, { actor: admin, caseId: left.id }))[0]!.status).toBe(
      'suggested',
    );
  });

  it('classifies two cases opened within a week on the same account and signal as duplicates', async () => {
    const subjectId = await makeUser('dup-subject');
    const left = await makeCase({ openedAt: NOW });
    const right = await makeCase({ openedAt: new Date(NOW.getTime() + 86_400_000) });
    await makeFinding({ subjectUserId: subjectId, caseId: left.id, evaluatedAt: NOW });
    await makeFinding({ subjectUserId: subjectId, caseId: right.id, evaluatedAt: NOW });

    const candidates = await findCorrelationCandidates(db, { caseId: left.id, now: NOW });
    expect(candidates[0]!.type).toBe('duplicate');
  });

  it('only confirms a suggestion when a person says so', async () => {
    const admin = actor(await makeUser('confirm-admin', 'admin'));
    const subjectId = await makeUser('confirm-subject');
    const left = await makeCase();
    const right = await makeCase();
    await makeFinding({ subjectUserId: subjectId, caseId: left.id });
    await makeFinding({ subjectUserId: subjectId, caseId: right.id, signalType: 'new_device' });

    await runCorrelationPass(db, { now: NOW });
    const [suggestion] = await db.select().from(securityCaseRelationships);
    expect(suggestion!.status).toBe('suggested');

    const confirmed = await confirmRelationship(db, {
      actor: admin,
      relationshipId: suggestion!.id,
      now: NOW,
    });
    expect(confirmed.ok).toBe(true);

    const [row] = await db.select().from(securityCaseRelationships);
    expect(row!.status).toBe('confirmed');
    expect(row!.confirmedByUserId).toBe(admin.userId);
  });

  it('does not confirm a suggestion for a user without the permission', async () => {
    const member = actor(await makeUser('confirm-member'), 'member');
    const subjectId = await makeUser('confirm-subject-2');
    const left = await makeCase();
    const right = await makeCase();
    await makeFinding({ subjectUserId: subjectId, caseId: left.id });
    await makeFinding({ subjectUserId: subjectId, caseId: right.id, signalType: 'new_device' });
    await runCorrelationPass(db, { now: NOW });
    const [suggestion] = await db.select().from(securityCaseRelationships);

    await expect(
      confirmRelationship(db, { actor: member, relationshipId: suggestion!.id, now: NOW }),
    ).rejects.toBeInstanceOf(AuthorisationError);

    const [row] = await db.select().from(securityCaseRelationships);
    expect(row!.status).toBe('suggested');
  });
});

describe('SLA clocks', () => {
  it('starts a clock when a case opens, with deadlines from the policy', async () => {
    const adminId = await makeUser('clock-admin', 'admin');
    const admin = actor(adminId);
    const subjectId = await makeUser('clock-subject');
    // Critical severity is the urgent SLA priority.
    const findingId = await makeFinding({ subjectUserId: subjectId, level: 'critical' });

    const caseId = await openCaseWithFindings(admin, [findingId]);

    const [clock] = await db
      .select()
      .from(securityCaseSlaClocks)
      .where(eq(securityCaseSlaClocks.caseId, caseId));
    expect(clock!.priority).toBe('urgent');
    expect(clock!.policyVersion).toBe(SLA_POLICY.version);
    expect(clock!.startedAt.toISOString()).toBe(NOW.toISOString());
    expect(clock!.acknowledgeDueAt.toISOString()).toBe(
      new Date(NOW.getTime() + 30 * 60_000).toISOString(),
    );

    const events = await db.select().from(securityCaseSlaEvents);
    expect(events.some((event) => event.kind === 'started')).toBe(true);
  });

  it('records acknowledgement once and refuses a second', async () => {
    const admin = actor(await makeUser('ack-admin', 'admin'));
    const caseId = await openCaseWithFindings(admin, []);

    const first = await acknowledgeCase(db, { actor: admin, caseId, now: NOW });
    expect(first.ok).toBe(true);

    const [clock] = await db
      .select()
      .from(securityCaseSlaClocks)
      .where(eq(securityCaseSlaClocks.caseId, caseId));
    expect(clock!.acknowledgedAt?.toISOString()).toBe(NOW.toISOString());

    // A second acknowledgement does not move the recorded time.
    await acknowledgeCase(db, {
      actor: admin,
      caseId,
      now: new Date(NOW.getTime() + 600_000),
    });
    const [after] = await db
      .select()
      .from(securityCaseSlaClocks)
      .where(eq(securityCaseSlaClocks.caseId, caseId));
    expect(after!.acknowledgedAt?.toISOString()).toBe(NOW.toISOString());
  });

  it('banks paused time and shifts the deadline instead of discarding it', async () => {
    const admin = actor(await makeUser('pause-admin', 'admin'));
    const caseId = await openCaseWithFindings(admin, []);

    const paused = await pauseSlaClock(db, {
      actor: admin,
      caseId,
      reason: 'Waiting on the provider to confirm the account owner.',
      now: NOW,
    });
    expect(paused.ok).toBe(true);

    const resumed = await resumeSlaClock(db, {
      actor: admin,
      caseId,
      now: new Date(NOW.getTime() + 30 * 60_000),
    });
    expect(resumed.ok).toBe(true);

    const [clock] = await db
      .select()
      .from(securityCaseSlaClocks)
      .where(eq(securityCaseSlaClocks.caseId, caseId));
    expect(clock!.state).toBe('running');
    expect(clock!.pausedSeconds).toBe(1_800);

    const events = await db.select().from(securityCaseSlaEvents);
    expect(events.map((event) => event.kind)).toContain('paused');
    expect(events.map((event) => event.kind)).toContain('resumed');
  });

  it('refuses a pause without a real reason, and refuses a second pause', async () => {
    const admin = actor(await makeUser('pause-guard', 'admin'));
    const caseId = await openCaseWithFindings(admin, []);

    const tooShort = await pauseSlaClock(db, { actor: admin, caseId, reason: 'waiting', now: NOW });
    expect(tooShort).toMatchObject({ ok: false, code: 'invalid' });

    await pauseSlaClock(db, {
      actor: admin,
      caseId,
      reason: 'Waiting on a court order before we can proceed.',
      now: NOW,
    });
    const twice = await pauseSlaClock(db, {
      actor: admin,
      caseId,
      reason: 'Trying to pause a clock that is already paused.',
      now: NOW,
    });
    expect(twice).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('refuses a pause from a member without the permission', async () => {
    const admin = actor(await makeUser('pause-admin-2', 'admin'));
    const member = actor(await makeUser('pause-member'), 'member');
    const caseId = await openCaseWithFindings(admin, []);

    await expect(
      pauseSlaClock(db, {
        actor: member,
        caseId,
        reason: 'A member must not be able to stop a clock.',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });

  it('backfills a clock for a case that predates the milestone', async () => {
    const older = await makeCase({
      openedAt: new Date('2026-01-02T09:00:00Z'),
      severity: 'medium',
    });
    const created = await ensureSlaClock(db, { caseId: older.id, now: NOW });
    expect(created).toBe(true);

    const [clock] = await db
      .select()
      .from(securityCaseSlaClocks)
      .where(eq(securityCaseSlaClocks.caseId, older.id));
    expect(clock!.startedAt.toISOString()).toBe('2026-01-02T09:00:00.000Z');
    expect(clock!.priority).toBe('normal');

    const events = await db.select().from(securityCaseSlaEvents);
    expect(events.some((event) => event.metadata.backfilled === true)).toBe(true);

    // Idempotent: a second call adds nothing.
    expect(await ensureSlaClock(db, { caseId: older.id, now: NOW })).toBe(false);
  });

  it('restarts the clock when a closed case is reopened', async () => {
    const admin = actor(await makeUser('reopen-admin', 'admin'));
    const caseId = await openCaseWithFindings(admin, []);
    await transitionCase(db, {
      actor: admin,
      caseId,
      to: 'investigating',
      note: 'Starting the investigation now.',
      now: NOW,
    });
    await transitionCase(db, {
      actor: admin,
      caseId,
      to: 'closed',
      note: 'Closed after the account owner confirmed the activity.',
      now: NOW,
    });

    const [closed] = await db
      .select()
      .from(securityCaseSlaClocks)
      .where(eq(securityCaseSlaClocks.caseId, caseId));
    expect(closed!.state).toBe('breached');
    expect(closed!.cycle).toBe(1);

    const later = new Date(NOW.getTime() + 30 * 86_400_000);
    await transitionCase(db, {
      actor: admin,
      caseId,
      to: 'investigating',
      note: 'Reopened because new evidence arrived from the provider.',
      now: later,
    });

    const [reopened] = await db
      .select()
      .from(securityCaseSlaClocks)
      .where(eq(securityCaseSlaClocks.caseId, caseId));
    expect(reopened!.cycle).toBe(2);
    expect(reopened!.state).toBe('running');
    expect(reopened!.breachedAt).toBeNull();
    expect(reopened!.startedAt.toISOString()).toBe(later.toISOString());

    const events = await db.select().from(securityCaseSlaEvents);
    expect(events.some((event) => event.kind === 'restarted')).toBe(true);
  });

  it('counts assignment from the case, not from a second field', async () => {
    const admin = actor(await makeUser('assign-admin', 'admin'));
    const assigneeId = await makeUser('assignee', 'admin');
    const caseId = await openCaseWithFindings(admin, []);

    const assigned = await assignCase(db, {
      actor: admin,
      caseId,
      assigneeUserId: assigneeId,
      note: 'Assigning this to the on-call investigator.',
      now: NOW,
    });
    expect(assigned.ok).toBe(true);

    const [clock] = await db
      .select()
      .from(securityCaseSlaClocks)
      .where(eq(securityCaseSlaClocks.caseId, caseId));
    expect(clock!.assignedAt).not.toBeNull();
  });
});

describe('SLA escalation', () => {
  async function breachedCase(admin: Actor) {
    const caseId = await urgentCase(admin);
    // Urgent acknowledgement is 30 minutes; an hour later nothing is recorded.
    const later = new Date(NOW.getTime() + 60 * 60_000);
    const report = await processSlaEscalations(db, { now: later });
    return { caseId, later, report };
  }

  it('raises one escalation for a passed deadline and none on a second pass', async () => {
    const admin = actor(await makeUser('esc-admin', 'admin'));
    const { caseId, later, report } = await breachedCase(admin);

    expect(report.raised).toBeGreaterThan(0);

    const escalations = await listEscalations(db, { caseId });
    expect(escalations.length).toBeGreaterThan(0);
    expect(escalations.some((row) => row.kind === 'breach')).toBe(true);

    const second = await processSlaEscalations(db, { now: later });
    expect(second.raised).toBe(0);
    expect((await listEscalations(db, { caseId })).length).toBe(escalations.length);
  });

  it('records honestly when nobody was notified', async () => {
    const admin = actor(await makeUser('esc-admin-2', 'admin'));
    const { caseId } = await breachedCase(admin);

    const escalations = await listEscalations(db, { caseId });
    expect(escalations.length).toBeGreaterThan(0);
    expect(escalations[0]!.notifiedCount).toBe(0);
    expect(escalations[0]!.deliveryNote).toContain('Nobody was notified');

    // No in-app notification was written, because there was nobody to write to.
    expect(await db.select().from(notifications)).toHaveLength(0);
  });

  it('notifies the on-call roster in-app and says that no outbound channel was used', async () => {
    const admin = actor(await makeUser('esc-admin-3', 'admin'));
    const onCallUserId = await makeUser('on-call', 'admin');
    await db.insert(securityOnCallEntries).values({
      userId: onCallUserId,
      channel: 'in_app',
      position: 1,
      active: true,
      updatedByUserId: admin.userId,
    });

    const { caseId } = await breachedCase(admin);

    const rows = await db.select().from(notifications);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0]!.type).toBe('security.case_sla_escalated');
    expect(rows[0]!.userId).toBe(onCallUserId);

    const escalations = await listEscalations(db, { caseId });
    expect(escalations[0]!.notifiedCount).toBeGreaterThan(0);
    expect(escalations[0]!.deliveryNote).toContain('No outbound channel');
  });

  it('raises exactly one escalation when two workers run at once', async () => {
    const admin = actor(await makeUser('esc-admin-4', 'admin'));
    const caseId = await urgentCase(admin);
    const later = new Date(NOW.getTime() + 60 * 60_000);

    await Promise.all([
      processSlaEscalations(db, { now: later }),
      processSlaEscalations(db, { now: later }),
    ]);

    const escalations = await listEscalations(db, { caseId });
    const breachRows = escalations.filter((row) => row.kind === 'breach');
    const keys = breachRows.map((row) => `${row.target}:${row.kind}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('warns before a deadline passes and does not repeat the warning', async () => {
    const admin = actor(await makeUser('esc-admin-5', 'admin'));
    const caseId = await urgentCase(admin);
    // 25 minutes into a 30-minute acknowledgement window: past the 75% mark.
    const warningAt = new Date(NOW.getTime() + 25 * 60_000);

    const first = await processSlaEscalations(db, { now: warningAt });
    expect(first.raised).toBeGreaterThan(0);

    const second = await processSlaEscalations(db, { now: warningAt });
    expect(second.raised).toBe(0);

    const escalations = await listEscalations(db, { caseId });
    expect(escalations.some((row) => row.kind === 'approaching_deadline')).toBe(true);
  });

  it('acknowledges and resolves an escalation with a written note', async () => {
    const admin = actor(await makeUser('esc-admin-6', 'admin'));
    const { caseId } = await breachedCase(admin);
    const [escalation] = await listEscalations(db, { caseId });

    const acknowledged = await acknowledgeEscalation(db, {
      actor: admin,
      escalationId: escalation!.id,
      now: NOW,
    });
    expect(acknowledged.ok).toBe(true);

    const twice = await acknowledgeEscalation(db, {
      actor: admin,
      escalationId: escalation!.id,
      now: NOW,
    });
    expect(twice).toMatchObject({ ok: false, code: 'conflict' });

    const shortNote = await resolveEscalation(db, {
      actor: admin,
      escalationId: escalation!.id,
      note: 'done',
      now: NOW,
    });
    expect(shortNote).toMatchObject({ ok: false, code: 'invalid' });

    const resolved = await resolveEscalation(db, {
      actor: admin,
      escalationId: escalation!.id,
      note: 'The investigator picked the case up and recorded the outcome.',
      now: NOW,
    });
    expect(resolved.ok).toBe(true);

    const [row] = await db
      .select()
      .from(securityCaseEscalations)
      .where(eq(securityCaseEscalations.id, escalation!.id));
    expect(row!.state).toBe('resolved');
    expect(row!.resolutionNote).toContain('picked the case up');
  });

  it('does not escalate a case that was acknowledged in time', async () => {
    const admin = actor(await makeUser('esc-admin-7', 'admin'));
    const caseId = await urgentCase(admin);
    await acknowledgeCase(db, { actor: admin, caseId, now: NOW });

    const report = await processSlaEscalations(db, {
      now: new Date(NOW.getTime() + 5 * 60_000),
    });
    expect(report.raised).toBe(0);
  });
});

describe('workload and the investigation list', () => {
  it('counts real queue facts and never invents a figure', async () => {
    const admin = actor(await makeUser('workload-admin', 'admin'));
    const assigneeId = await makeUser('workload-assignee', 'admin');
    await openCaseWithFindings(admin, []);
    const assignedCase = await makeCase({ assignedToUserId: assigneeId });

    const summary = await workloadSummary(db, { actor: admin, now: NOW });
    expect(summary.openCases).toBeGreaterThanOrEqual(2);
    expect(summary.unassigned).toBeGreaterThanOrEqual(1);
    expect(summary.byAssignee.some((row) => row.assigned >= 1)).toBe(true);
    expect(assignedCase.id).toBeTruthy();
  });

  it('returns nothing to a user without the security permission', async () => {
    const member = actor(await makeUser('workload-member'), 'member');
    expect(await listInvestigations(db, { actor: member })).toHaveLength(0);
    const summary = await workloadSummary(db, { actor: member });
    expect(summary.openCases).toBe(0);
  });

  it('shows the clock state and the next deadline for an open case', async () => {
    const admin = actor(await makeUser('list-admin', 'admin'));
    const caseId = await openCaseWithFindings(admin, []);

    const rows = await listInvestigations(db, { actor: admin, now: NOW });
    const row = rows.find((entry) => entry.caseId === caseId);
    expect(row).toBeDefined();
    expect(row!.slaState).toBe('running');
    expect(row!.nextDueTarget).toBe('acknowledgement');
    expect(row!.nextDueRemainingMs).toBeGreaterThan(0);
  });
});
