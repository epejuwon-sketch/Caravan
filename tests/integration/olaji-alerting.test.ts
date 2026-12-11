import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditEvents,
  notifications,
  riskFindings,
  securityAlertActivity,
  securityAlerts,
  securityCaseActivity,
  securityCases,
  securityEventProcessing,
  securityEvents,
  securityPolicies,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { RiskLevel } from '@/server/db/schema/enums';
import { AuthorisationError, type Actor } from '@/modules/identity/permissions';
import { runMaintenance } from '@/modules/operations/maintenance';
import { recordSecurityEvent } from '@/modules/olaji/events';
import { runRiskEvaluation } from '@/modules/olaji/risk';
import { openCase } from '@/modules/olaji/cases';
import {
  acknowledgeAlert,
  addAlertNote,
  alertCounts,
  alertForFinding,
  assignAlert,
  deliverAlert,
  deliverReadyAlerts,
  escalateAlert,
  escalateDueAlerts,
  getAlert,
  linkAlertToCase,
  listAlerts,
  raiseAlertForFinding,
  reopenAlert,
  resolveAlert,
  suppressAlert,
} from '@/modules/olaji/alert-workflow';
import { escalationWindowMinutes } from '@/modules/olaji/alert-routing';
import { createTestDatabase } from './support';

/**
 * OLAJI milestone 3: alerting, escalation and response coordination.
 *
 * Fixtures are built directly so each test names the situation it needs — a
 * delivered alert, a quiet platform, a broken delivery — instead of inheriting
 * one from a previous test.
 */

let db: AppDatabase;
let close: () => Promise<void>;
let counter = 0;

function key(label = 'event'): string {
  counter += 1;
  return `test:${label}:${counter}`;
}

async function makeUser(
  label: string,
  platformRole: 'member' | 'admin' | 'owner' = 'member',
  status: 'active' | 'suspended' = 'active',
): Promise<string> {
  counter += 1;
  const [row] = await db
    .insert(users)
    .values({
      email: `${label}+${counter}@test.dev`,
      displayName: label,
      status,
      platformRole,
    })
    .returning({ id: users.id });
  return row!.id;
}

function adminActor(userId: string): Actor {
  return { userId, platformRole: 'admin', memberships: [] };
}

function memberActor(userId: string): Actor {
  return { userId, platformRole: 'member', memberships: [] };
}

async function makeFinding(
  input: {
    subjectUserId?: string | null;
    level?: RiskLevel;
    severity?: number;
    confidence?: number;
  } = {},
): Promise<string> {
  counter += 1;
  const [row] = await db
    .insert(riskFindings)
    .values({
      findingKey: key('finding'),
      signalType: 'repeated_failed_sign_in',
      level: input.level ?? 'high',
      severity: input.severity ?? 3,
      confidence: input.confidence ?? 70,
      explanation:
        'Twelve failed sign-in attempts were recorded against one account inside ten minutes, from the same address.',
      subjectUserId: input.subjectUserId ?? null,
      policyKey: 'olaji.repeated_failed_sign_in',
      policyVersion: 1,
      evaluatedAt: new Date(),
    })
    .returning({ id: riskFindings.id });
  return row!.id;
}

async function raise(
  input: {
    subjectUserId?: string | null;
    level?: RiskLevel;
    severity?: number;
    confidence?: number;
    caseOpen?: boolean;
    now?: Date;
  } = {},
): Promise<{ id: string; reference: string; priority: string; findingId: string }> {
  const findingId = await makeFinding(input);
  const raised = await raiseAlertForFinding(db, {
    findingId,
    signalType: 'repeated_failed_sign_in',
    category: 'identity',
    level: input.level ?? 'high',
    severity: input.severity ?? 3,
    confidence: input.confidence ?? 70,
    subjectUserId: input.subjectUserId ?? null,
    caseOpen: input.caseOpen ?? false,
    now: input.now,
  });
  return { ...raised!, findingId };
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
  // Users outlive a test (findings and audit rows reference them), so every
  // test starts with no staff at all and creates the recipients it needs.
  await db.update(users).set({ platformRole: 'member', status: 'active' });
  await db.delete(securityAlertActivity);
  await db.delete(securityAlerts);
  await db.delete(securityCaseActivity);
  await db.delete(riskFindings);
  await db.delete(securityCases);
  await db.delete(securityEventProcessing);
  await db.delete(securityEvents);
  await db.delete(securityPolicies);
  await db.delete(notifications);
  await db.delete(auditEvents);
});

describe('raising alerts', () => {
  it('raises exactly one alert per finding and records why', async () => {
    const { id, reference, findingId } = await raise({ level: 'critical', confidence: 90 });

    expect(reference).toMatch(/^ALERT-\d{6,}$/);

    const [stored] = await db.select().from(securityAlerts).where(eq(securityAlerts.id, id));
    expect(stored?.state).toBe('ready');
    expect(stored?.priority).toBe('urgent');
    expect(stored?.routingPolicyKey).toBe('olaji.alert.routing');
    expect(stored?.routingPolicyVersion).toBe(1);
    expect(stored?.routingExplanation.length).toBeGreaterThan(30);

    // Raising again for the same finding is a no-op, not a second alert.
    const again = await raiseAlertForFinding(db, {
      findingId,
      signalType: 'repeated_failed_sign_in',
      category: 'identity',
      level: 'critical',
      severity: 3,
      confidence: 90,
      subjectUserId: null,
      caseOpen: false,
    });
    expect(again).toBeNull();

    const rows = await db.select().from(securityAlerts);
    expect(rows).toHaveLength(1);

    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'security.alert.raised'));
    expect(audit?.actorType).toBe('system');
    expect(audit?.entityId).toBe(id);
  });

  it('applies the routing policy to the stored priority', async () => {
    const capped = await raise({ level: 'critical', confidence: 10 });
    const quiet = await raise({ level: 'informational', confidence: 95 });
    const onCase = await raise({ level: 'critical', confidence: 90, caseOpen: true });

    const rows = await db.select().from(securityAlerts);
    const byId = new Map(rows.map((row) => [row.id, row]));

    expect(byId.get(capped.id)?.priority).toBe('normal');
    expect(byId.get(quiet.id)?.priority).toBe('low');
    expect(byId.get(onCase.id)?.priority).toBe('high');
  });
});

describe('delivery', () => {
  it('delivers in-app to staff who can read security, and never to the subject', async () => {
    const staff = await makeUser('staff-admin', 'admin');
    await makeUser('second-admin', 'owner');
    await makeUser('plain-member', 'member');
    const subject = await makeUser('subject', 'admin');

    const { id } = await raise({ subjectUserId: subject });

    const outcome = await deliverAlert(db, { alertId: id });
    expect(outcome).toEqual({ status: 'delivered', recipients: 2, outbound: 0 });

    const [alert] = await db.select().from(securityAlerts).where(eq(securityAlerts.id, id));
    expect(alert?.state).toBe('delivered');
    expect(alert?.deliveredAt).not.toBeNull();
    expect(alert?.recipientCount).toBe(2);
    expect(alert?.deliveryAttempts).toBe(1);

    const delivered = await db.select().from(notifications);
    expect(delivered).toHaveLength(2);
    expect(delivered.map((row) => row.userId)).toContain(staff);
    expect(delivered.map((row) => row.userId)).not.toContain(subject);
    expect(delivered[0]?.type).toBe('security.alert_raised');
    expect(delivered[0]?.entityId).toBe(id);

    const activity = await db.select().from(securityAlertActivity);
    expect(activity.some((entry) => entry.kind === 'delivered')).toBe(true);
    expect(activity.some((entry) => entry.kind === 'created')).toBe(true);
  });

  it('does not deliver twice when the same alert is processed again', async () => {
    await makeUser('staff-admin', 'admin');
    const { id } = await raise({});

    const first = await deliverAlert(db, { alertId: id });
    const second = await deliverAlert(db, { alertId: id });

    expect(first.status).toBe('delivered');
    expect(second.status).toBe('skipped');

    const delivered = await db.select().from(notifications);
    expect(delivered).toHaveLength(1);
  });

  it('records a delivery failure when nobody can receive it, and retries later', async () => {
    const { id } = await raise({});

    const failed = await deliverAlert(db, { alertId: id });
    expect(failed.status).toBe('failed');

    const [alert] = await db.select().from(securityAlerts).where(eq(securityAlerts.id, id));
    expect(alert?.state).toBe('delivery_failed');
    expect(alert?.lastDeliveryError).toMatch(/No active platform staff/);

    // A person with the permission appears; the next pass delivers.
    await makeUser('new-admin', 'admin');
    const retried = await deliverAlert(db, { alertId: id });
    expect(retried.status).toBe('delivered');

    const [after] = await db.select().from(securityAlerts).where(eq(securityAlerts.id, id));
    expect(after?.state).toBe('delivered');
    expect(after?.deliveryAttempts).toBe(2);
    expect(after?.lastDeliveryError).toBeNull();
  });

  it('stops retrying once the attempt budget is spent', async () => {
    await makeUser('staff-admin', 'admin');
    const { id } = await raise({});
    await db.update(securityAlerts).set({ deliveryAttempts: 5 }).where(eq(securityAlerts.id, id));

    const outcome = await deliverAlert(db, { alertId: id });
    expect(outcome.status).toBe('skipped');

    const report = await deliverReadyAlerts(db);
    expect(report.examined).toBe(0);
  });

  it('delivers a batch and reports each outcome', async () => {
    await makeUser('staff-admin', 'admin');
    await raise({});
    await raise({});

    const report = await deliverReadyAlerts(db);
    expect(report.examined).toBe(2);
    expect(report.delivered).toBe(2);
    expect(report.failed).toBe(0);
  });
});

describe('response coordination', () => {
  async function deliveredAlert(options: { subjectUserId?: string | null } = {}) {
    const staff = await makeUser('duty-admin', 'admin');
    const { id, reference, findingId } = await raise({ ...options, level: 'high', confidence: 80 });
    const outcome = await deliverAlert(db, { alertId: id });
    expect(outcome.status).toBe('delivered');
    return { staff, id, reference, findingId };
  }

  it('acknowledges, assigns, escalates and resolves, each with a reason', async () => {
    const { staff, id } = await deliveredAlert();
    const actor = adminActor(staff);

    const acked = await acknowledgeAlert(db, {
      actor,
      alertId: id,
      note: 'Reading the sign-in trail now.',
      assigneeUserId: staff,
    });
    expect(acked).toEqual({ ok: true, state: 'acknowledged' });

    const escalated = await escalateAlert(db, {
      actor,
      alertId: id,
      note: 'Two accounts on the same address; needs a second pair of eyes.',
    });
    expect(escalated).toEqual({ ok: true, state: 'escalated' });

    const [afterEscalation] = await db
      .select()
      .from(securityAlerts)
      .where(eq(securityAlerts.id, id));
    expect(afterEscalation?.priority).toBe('urgent');
    expect(afterEscalation?.escalationCount).toBe(1);
    expect(afterEscalation?.escalatedAt).not.toBeNull();

    const resolved = await resolveAlert(db, {
      actor,
      alertId: id,
      resolution: 'The owner was locked out after a password manager change. No further action.',
    });
    expect(resolved).toEqual({ ok: true, state: 'resolved' });

    const [afterResolution] = await db
      .select()
      .from(securityAlerts)
      .where(eq(securityAlerts.id, id));
    expect(afterResolution?.resolvedAt).not.toBeNull();
    expect(afterResolution?.resolution).toMatch(/password manager/);

    const auditActions = (await db.select().from(auditEvents)).map((row) => row.action);
    expect(auditActions).toContain('security.alert.acknowledged');
    expect(auditActions).toContain('security.alert.escalated');
    expect(auditActions).toContain('security.alert.resolved');
  });

  it('refuses a duplicate acknowledgement and a resolution without a reason', async () => {
    const { staff, id } = await deliveredAlert();
    const actor = adminActor(staff);

    const first = await acknowledgeAlert(db, { actor, alertId: id });
    expect(first.ok).toBe(true);

    const second = await acknowledgeAlert(db, { actor, alertId: id });
    expect(second).toMatchObject({ ok: false, code: 'conflict' });

    const empty = await resolveAlert(db, { actor, alertId: id, resolution: 'short' });
    expect(empty).toMatchObject({ ok: false, code: 'invalid' });
  });

  it('suppresses only before delivery, with a written reason', async () => {
    const staff = await makeUser('duty-admin', 'admin');
    const actor = adminActor(staff);

    const { id } = await raise({});
    const suppressed = await suppressAlert(db, {
      actor,
      alertId: id,
      reason: 'Duplicate of the alert raised by the same rule a minute earlier.',
    });
    expect(suppressed).toEqual({ ok: true, state: 'suppressed' });

    const [row] = await db.select().from(securityAlerts).where(eq(securityAlerts.id, id));
    expect(row?.suppressionReason).toMatch(/Duplicate/);

    const noReason = await suppressAlert(db, { actor, alertId: id, reason: 'no' });
    expect(noReason).toMatchObject({ ok: false, code: 'invalid' });

    const delivered = await deliveredAlert();
    const tooLate = await suppressAlert(db, {
      actor,
      alertId: delivered.id,
      reason: 'Changed my mind after people were told about it.',
    });
    expect(tooLate).toMatchObject({ ok: false, code: 'conflict' });
  });

  it('reopens a resolved alert and clears the resolution it replaces', async () => {
    const { staff, id } = await deliveredAlert();
    const actor = adminActor(staff);

    await acknowledgeAlert(db, { actor, alertId: id });
    await resolveAlert(db, {
      actor,
      alertId: id,
      resolution: 'Concluded after reading the trail.',
    });

    const reopened = await reopenAlert(db, {
      actor,
      alertId: id,
      note: 'The account owner reported a second wave of attempts.',
    });
    expect(reopened).toEqual({ ok: true, state: 'acknowledged' });

    const [row] = await db.select().from(securityAlerts).where(eq(securityAlerts.id, id));
    expect(row?.resolvedAt).toBeNull();
    expect(row?.resolution).toBeNull();
  });

  it('only assigns to staff who can read security', async () => {
    const { staff, id } = await deliveredAlert();
    const member = await makeUser('plain-member', 'member');

    const refused = await assignAlert(db, {
      actor: adminActor(staff),
      alertId: id,
      assigneeUserId: member,
      note: 'Handing this to someone without the permission.',
    });
    expect(refused).toMatchObject({ ok: false, code: 'invalid' });

    const accepted = await assignAlert(db, {
      actor: adminActor(staff),
      alertId: id,
      assigneeUserId: staff,
      note: 'Taking this one myself.',
    });
    expect(accepted).toMatchObject({ ok: true });
  });

  it('requires the security write permission for every alert action', async () => {
    const { id } = await deliveredAlert();
    const member = await makeUser('plain-member', 'member');

    await expect(acknowledgeAlert(db, { actor: memberActor(member), alertId: id })).rejects.toThrow(
      AuthorisationError,
    );
    await expect(
      resolveAlert(db, { actor: memberActor(member), alertId: id, resolution: 'Nothing to see.' }),
    ).rejects.toThrow(AuthorisationError);
  });

  it('keeps notes inside the alert record and out of the notification text', async () => {
    const { staff, id } = await deliveredAlert();
    const actor = adminActor(staff);

    await acknowledgeAlert(db, {
      actor,
      alertId: id,
      note: 'Checked the address against abuse reports.',
    });
    await addAlertNote(db, {
      actor,
      alertId: id,
      note: 'Spoke to the account owner; they confirmed the attempts.',
    });

    const detail = await getAlert(db, id);
    expect(
      detail?.activity.some((entry) => entry.note?.includes('Spoke to the account owner')),
    ).toBe(true);

    const sent = await db.select().from(notifications);
    for (const row of sent) {
      expect(row.body).not.toContain('Spoke to the account owner');
      expect(row.body).not.toContain('Checked the address');
    }
  });

  it('links alerts to a case when the case is opened, and on request', async () => {
    const staff = await makeUser('duty-admin', 'admin');
    const actor = adminActor(staff);
    const { id, findingId } = await raise({});

    const opened = await openCase(db, {
      actor,
      title: 'Repeated failed sign-ins on one account',
      findingIds: [findingId],
    });
    expect(opened.ok).toBe(true);

    const [linked] = await db.select().from(securityAlerts).where(eq(securityAlerts.id, id));
    expect(linked?.caseId).toBe(opened.ok ? opened.id : null);

    const activity = await db.select().from(securityAlertActivity);
    expect(activity.some((entry) => entry.kind === 'case_linked')).toBe(true);

    // A second alert can be linked to the same case by hand.
    const other = await raise({});
    const second = await openCase(db, { actor, title: 'Second enquiry for linking' });
    expect(second.ok).toBe(true);
    if (!second.ok) return;

    const result = await linkAlertToCase(db, {
      actor,
      alertId: other.id,
      caseId: second.id,
    });
    expect(result).toMatchObject({ ok: true });

    const missing = await linkAlertToCase(db, {
      actor,
      alertId: other.id,
      caseId: '00000000-0000-0000-0000-000000000000',
    });
    expect(missing).toMatchObject({ ok: false, code: 'not_found' });
  });

  it('exposes the alert for a finding so the two records can be followed', async () => {
    const { id, reference, findingId } = await raise({});
    const found = await alertForFinding(db, findingId);
    expect(found).toEqual({ id, reference, state: 'ready' });
    expect(await alertForFinding(db, '00000000-0000-0000-0000-000000000000')).toBeNull();
  });
});

describe('escalation over time', () => {
  it('escalates a delivered alert once its window passes, and only once', async () => {
    await makeUser('duty-admin', 'admin');
    const start = new Date('2026-02-01T09:00:00Z');
    const { id } = await raise({ level: 'high', now: start });
    await deliverAlert(db, { alertId: id, now: start });

    const justBefore = new Date(start.getTime() + (escalationWindowMinutes('high') - 1) * 60_000);
    expect((await escalateDueAlerts(db, { now: justBefore })).escalated).toBe(0);

    const due = new Date(start.getTime() + (escalationWindowMinutes('high') + 1) * 60_000);
    const first = await escalateDueAlerts(db, { now: due });
    expect(first.escalated).toBe(1);
    expect(first.references).toHaveLength(1);

    const [row] = await db.select().from(securityAlerts).where(eq(securityAlerts.id, id));
    expect(row?.state).toBe('escalated');
    expect(row?.priority).toBe('urgent');
    expect(row?.escalationCount).toBe(1);

    const second = await escalateDueAlerts(db, { now: due });
    expect(second.escalated).toBe(0);
  });

  it('reports what it would escalate in a dry run without changing anything', async () => {
    await makeUser('duty-admin', 'admin');
    const start = new Date('2026-02-01T09:00:00Z');
    const { id } = await raise({ level: 'medium', now: start });
    await deliverAlert(db, { alertId: id, now: start });

    const later = new Date(start.getTime() + (escalationWindowMinutes('normal') + 1) * 60_000);
    const report = await escalateDueAlerts(db, { now: later, dryRun: true });
    expect(report).toMatchObject({ escalated: 1, dryRun: true });

    const [row] = await db.select().from(securityAlerts).where(eq(securityAlerts.id, id));
    expect(row?.state).toBe('delivered');
    expect(row?.escalationCount).toBe(0);
  });

  it('leaves an acknowledged alert alone until its window passes', async () => {
    const staff = await makeUser('duty-admin', 'admin');
    const start = new Date('2026-02-01T09:00:00Z');
    const { id } = await raise({ level: 'critical', now: start });
    await deliverAlert(db, { alertId: id, now: start });
    await acknowledgeAlert(db, { actor: adminActor(staff), alertId: id, now: start });

    const report = await escalateDueAlerts(db, {
      now: new Date(start.getTime() + (escalationWindowMinutes('urgent') + 1) * 60_000),
    });
    expect(report.escalated).toBe(1);

    const [row] = await db.select().from(securityAlerts).where(eq(securityAlerts.id, id));
    expect(row?.state).toBe('escalated');
  });
});

describe('counts', () => {
  it('counts open, unacknowledged, escalated, failed and due alerts', async () => {
    const staff = await makeUser('duty-admin', 'admin');
    const actor = adminActor(staff);
    const start = new Date('2026-03-01T09:00:00Z');

    const open = await raise({ now: start });
    const escalated = await raise({ level: 'high', now: start });
    await deliverAlert(db, { alertId: escalated.id, now: start });
    await acknowledgeAlert(db, { actor, alertId: escalated.id, now: start });
    await escalateAlert(db, {
      actor,
      alertId: escalated.id,
      note: 'Escalating for a second pair of eyes.',
      now: start,
    });

    const due = await raise({ level: 'medium', now: start });
    await deliverAlert(db, { alertId: due.id, now: start });

    const resolved = await raise({ now: start });
    await deliverAlert(db, { alertId: resolved.id, now: start });
    await acknowledgeAlert(db, { actor, alertId: resolved.id, now: start });
    await resolveAlert(db, {
      actor,
      alertId: resolved.id,
      resolution: 'Closed after checking the trail.',
      now: start,
    });

    const later = new Date(start.getTime() + 25 * 3_600_000);
    const counts = await alertCounts(db, { now: later });

    expect(counts.open).toBe(3); // ready + escalated + delivered, resolved excluded
    expect(counts.escalated).toBe(1);
    expect(counts.dueForEscalation).toBe(1);
    expect(counts.deliveryFailed).toBe(0);
    expect(counts.unacknowledged).toBeGreaterThanOrEqual(1);
    expect(open.id).toBeTruthy();

    const queue = await listAlerts(db, { state: 'escalated' });
    expect(queue.map((row) => row.id)).toEqual([escalated.id]);
  });
});

describe('alerts from evaluation', () => {
  it('raises an alert in the same transaction as the finding', async () => {
    const subject = await makeUser('subject');
    const now = new Date();

    for (let index = 0; index < 12; index += 1) {
      await recordSecurityEvent(db, {
        eventKey: key('signin'),
        category: 'identity',
        type: 'identity.sign_in_failed',
        occurredAt: new Date(now.getTime() - index * 5_000),
        actorUserId: subject,
        organisationId: null,
        actorIntegrationId: null,
        sourceModule: 'test',
        trust: 'authoritative',
      });
    }

    const report = await runRiskEvaluation(db, { now });
    expect(report.findingsCreated).toBeGreaterThanOrEqual(1);

    const findings = await db.select().from(riskFindings);
    const alerts = await db.select().from(securityAlerts);
    expect(alerts).toHaveLength(findings.length);

    for (const alert of alerts) {
      expect(alert.state).toBe('ready');
      expect(alert.priority).toBeTruthy();
      expect(alert.routingExplanation.length).toBeGreaterThan(20);
    }
  });
});

describe('maintenance', () => {
  it('delivers, escalates and purges alerts as one bounded run', async () => {
    await makeUser('duty-admin', 'admin');
    const start = new Date('2026-04-01T09:00:00Z');

    const ready = await raise({ now: start });
    const suppressed = await raise({ now: start });
    const actor = adminActor((await db.select({ id: users.id }).from(users).limit(1))[0]!.id);
    await suppressAlert(db, {
      actor,
      alertId: suppressed.id,
      reason: 'Duplicate raised by the same rule in the same window.',
      now: start,
    });
    await db
      .update(securityAlerts)
      .set({ updatedAt: new Date(start.getTime() - 400 * 24 * 3_600_000) })
      .where(eq(securityAlerts.id, suppressed.id));

    const report = await runMaintenance(db, {
      now: new Date(start.getTime() + 5 * 3_600_000),
      batchSize: 50,
    });

    const deliveredStep = report.steps.find((step) => step.name === 'security.alerts_delivered');
    expect(deliveredStep?.affected).toBe(1);
    expect(deliveredStep?.failed).toBeUndefined();

    const purgedStep = report.steps.find((step) => step.name === 'security.alerts_purged');
    expect(purgedStep?.affected).toBe(1);

    const remaining = await db.select().from(securityAlerts);
    expect(remaining.map((row) => row.id)).toEqual([ready.id]);
  });

  it('keeps running when one step fails', async () => {
    const report = await runMaintenance(db, { now: new Date() });
    expect(report.steps.every((step) => !step.failed)).toBe(true);

    // Break one table the retention step reads, then run again: that step must
    // report the failure and the steps after it must still run.
    await db.execute('alter table rate_limit_buckets rename to rate_limit_buckets_gone');
    try {
      const broken = await runMaintenance(db, { now: new Date() });
      const failed = broken.steps.find((step) => step.name === 'rate_limit.buckets_purged');
      expect(failed?.failed).toBe(true);
      expect(failed?.error).toBeTruthy();

      const later = broken.steps.find((step) => step.name === 'security.alerts_delivered');
      expect(later?.failed).toBeUndefined();
    } finally {
      await db.execute('alter table rate_limit_buckets_gone rename to rate_limit_buckets');
    }
  });
});
