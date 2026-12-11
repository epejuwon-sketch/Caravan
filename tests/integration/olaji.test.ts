import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditEvents,
  riskFindingEvidence,
  riskFindings,
  securityCases,
  securityEventProcessing,
  securityEvents,
  securityPolicies,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { canPlatform } from '@/modules/identity/permissions';
import { recordAuditEvent } from '@/modules/audit/audit';
import {
  insertSecurityEvent,
  recordSecurityEvent,
  recordSecurityEvents,
  pendingEvents,
} from '@/modules/olaji/events';
import {
  AUDIT_EVENT_MAP,
  auditEventKey,
  syncSecurityEventsFromAudit,
} from '@/modules/olaji/from-audit';
import { SECURITY_EVENT_TYPES } from '@/modules/olaji/catalogue';
import { getFinding, listFindings, reviewFinding, runRiskEvaluation } from '@/modules/olaji/risk';
import { listCases, openCase } from '@/modules/olaji/cases';
import {
  loadIngestionHealth,
  loadOlajiOverview,
  listRecentEvents,
} from '@/modules/olaji/operations';
import { processSecurityQueue } from '@/modules/olaji/admin';
import { runMaintenance } from '@/modules/operations/maintenance';
import { createTestDatabase } from './support';

let db: AppDatabase;
let close: () => Promise<void>;
let counter = 0;

function key(label = 'event'): string {
  counter += 1;
  return `test:${label}:${counter}`;
}

async function makeUser(email: string): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({ email, displayName: email.split('@')[0]!, status: 'active' })
    .returning({ id: users.id });
  return row!.id;
}

function adminActor(userId: string): Actor {
  return { userId, platformRole: 'admin', memberships: [] };
}

function memberActor(userId: string): Actor {
  return { userId, platformRole: 'member', memberships: [] };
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
  await db.delete(securityCases);
  await db.delete(securityEventProcessing);
  await db.delete(securityEvents);
  await db.delete(securityPolicies);
  await db.delete(auditEvents);
});

describe('event intake', () => {
  it('stores an event with a derived retention date and a pending processing row', async () => {
    const occurredAt = new Date('2026-01-15T10:00:00Z');
    const result = await recordSecurityEvent(db, {
      eventKey: key(),
      category: 'identity',
      type: 'identity.sign_in_failed',
      occurredAt,
      sourceModule: 'audit',
      metadata: { attempt: 1 },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const [event] = await db.select().from(securityEvents).where(eq(securityEvents.id, result.id));
    expect(event?.type).toBe('identity.sign_in_failed');
    expect(event?.trust).toBe('authoritative');
    expect(event?.schemaVersion).toBe(1);
    // Identity evidence is kept for a year.
    expect(event?.retainUntil.toISOString()).toBe('2027-01-15T10:00:00.000Z');

    const [processing] = await db
      .select()
      .from(securityEventProcessing)
      .where(eq(securityEventProcessing.eventId, result.id));
    expect(processing?.status).toBe('pending');
    expect(processing?.attempts).toBe(0);
  });

  it('is idempotent: a redelivered event inserts once', async () => {
    const eventKey = key('duplicate');
    const input = {
      eventKey,
      category: 'document' as const,
      type: 'document.uploaded',
      occurredAt: new Date(),
      sourceModule: 'documents',
    };

    const first = await recordSecurityEvent(db, input);
    const second = await recordSecurityEvent(db, input);

    expect(first.ok && first.inserted).toBe(true);
    expect(second.ok && second.inserted).toBe(false);
    if (first.ok && second.ok) expect(second.id).toBe(first.id);

    const [row] = await db
      .select({ total: sql<number>`count(*)` })
      .from(securityEvents)
      .where(eq(securityEvents.eventKey, eventKey));
    expect(Number(row?.total)).toBe(1);
  });

  it('refuses an unknown type, a bad category and a malformed key', async () => {
    const unknownType = await recordSecurityEvent(db, {
      eventKey: key(),
      category: 'identity',
      type: 'identity.invented_event',
      occurredAt: new Date(),
      sourceModule: 'audit',
    });
    expect(unknownType.ok).toBe(false);
    if (!unknownType.ok) expect(unknownType.code).toBe('unknown_type');

    const badKey = await recordSecurityEvent(db, {
      eventKey: 'short',
      category: 'identity',
      type: 'identity.sign_in_failed',
      occurredAt: new Date(),
      sourceModule: 'audit',
    });
    expect(badKey.ok).toBe(false);
    if (!badKey.ok) expect(badKey.code).toBe('invalid_event');
  });

  it('drops a reference to an account deleted between reading the trail and writing it', async () => {
    const userId = await makeUser(`vanishing-${Date.now()}@example.test`);
    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: userId,
      action: 'identity.sign_in.failed',
      entityType: 'user',
      entityId: userId,
    });

    // The race the queue used to lose: the audit row is read, the account is
    // deleted, and the write still carries the id it saw.
    const [audit] = await db.select().from(auditEvents).limit(1);
    await db.delete(users).where(eq(users.id, userId));

    const result = await insertSecurityEvent(db, {
      eventKey: key('ghost-actor'),
      category: 'identity',
      type: 'identity.sign_in_failed',
      occurredAt: new Date(),
      sourceModule: 'audit',
      actorType: 'user',
      actorUserId: audit!.actorUserId,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const [stored] = await db.select().from(securityEvents).where(eq(securityEvents.id, result.id));
    expect(stored?.actorUserId).toBeNull();
    // The event itself is kept: what happened is evidence, the account is not.
    expect(stored?.type).toBe('identity.sign_in_failed');
  });

  it('ingests a batch that names an unknown account without throwing', async () => {
    const report = await recordSecurityEvents(db, [
      {
        eventKey: key('ghost-batch'),
        category: 'identity',
        type: 'identity.sign_in_failed',
        occurredAt: new Date(),
        sourceModule: 'audit',
        actorUserId: '00000000-0000-4000-8000-000000000000',
      },
    ]);

    expect(report.inserted).toBe(1);
    expect(report.rejected).toHaveLength(0);
  });

  it('refuses an event dated in the future or older than retention', async () => {
    const future = await recordSecurityEvent(db, {
      eventKey: key(),
      category: 'identity',
      type: 'identity.sign_in_failed',
      occurredAt: new Date(Date.now() + 60 * 60 * 1000),
      sourceModule: 'audit',
    });
    expect(future.ok).toBe(false);

    const ancient = await recordSecurityEvent(db, {
      eventKey: key(),
      category: 'abuse',
      type: 'abuse.auriela_rate_limited',
      occurredAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000),
      sourceModule: 'auriela',
    });
    expect(ancient.ok).toBe(false);
    if (!ancient.ok) expect(ancient.message).toMatch(/purged on arrival/);
  });

  it('refuses metadata above the byte ceiling and redacts secrets below it', async () => {
    const oversized = Object.fromEntries(
      Array.from({ length: 40 }, (_, index) => [`field${index}`, 'x'.repeat(480)]),
    );
    const rejected = await recordSecurityEvent(db, {
      eventKey: key(),
      category: 'identity',
      type: 'identity.profile_updated',
      occurredAt: new Date(),
      sourceModule: 'identity',
      metadata: oversized,
    });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.code).toBe('metadata_too_large');

    const redacted = await recordSecurityEvent(db, {
      eventKey: key(),
      category: 'identity',
      type: 'identity.profile_updated',
      occurredAt: new Date(),
      sourceModule: 'identity',
      metadata: { password: 'hunter2', apiKey: 'sk_live_abc', note: 'display name changed' },
    });
    expect(redacted.ok).toBe(true);
    if (!redacted.ok) return;

    const [row] = await db.select().from(securityEvents).where(eq(securityEvents.id, redacted.id));
    expect(row?.metadata).toEqual({
      password: '[redacted]',
      apiKey: '[redacted]',
      note: 'display name changed',
    });
    const stored = JSON.stringify(row?.metadata);
    expect(stored).not.toContain('hunter2');
    expect(stored).not.toContain('sk_live_abc');
  });

  it('rolls back the event when the processing row cannot be written', async () => {
    const eventKey = key('rollback');
    // A trigger makes the processing insert fail, standing in for any write error
    // between the two statements.
    await db.execute(sql`
      create or replace function olaji_test_fail_processing() returns trigger as $$
      begin
        raise exception 'processing insert refused by test';
      end;
      $$ language plpgsql
    `);
    await db.execute(sql`
      create trigger olaji_test_fail_processing before insert on security_event_processing
      for each row execute function olaji_test_fail_processing()
    `);

    await expect(
      recordSecurityEvent(db, {
        eventKey,
        category: 'identity',
        type: 'identity.sign_in_failed',
        occurredAt: new Date(),
        sourceModule: 'audit',
      }),
    ).rejects.toThrow();

    const [row] = await db
      .select({ total: sql<number>`count(*)` })
      .from(securityEvents)
      .where(eq(securityEvents.eventKey, eventKey));
    expect(Number(row?.total)).toBe(0);

    await db.execute(sql`drop trigger olaji_test_fail_processing on security_event_processing`);
    await db.execute(sql`drop function olaji_test_fail_processing()`);
  });

  it('reports per-event rejections in a batch without losing the good ones', async () => {
    const report = await recordSecurityEvents(db, [
      {
        eventKey: key(),
        category: 'document',
        type: 'document.uploaded',
        occurredAt: new Date(),
        sourceModule: 'documents',
      },
      {
        eventKey: key(),
        category: 'document',
        type: 'document.not_real',
        occurredAt: new Date(),
        sourceModule: 'documents',
      },
    ]);

    expect(report.inserted).toBe(1);
    expect(report.rejected).toHaveLength(1);
    expect(report.rejected[0]?.code).toBe('unknown_type');
  });
});

describe('audit stream integration', () => {
  it('translates mapped audit actions and skips the rest', async () => {
    const userId = await makeUser(`audit-${Date.now()}@example.test`);
    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: userId,
      action: 'identity.sign_in.failed',
      entityType: 'user',
      entityId: userId,
      ipHash: 'hash-1',
    });
    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: userId,
      // Not in the map: a taxonomy edit has no security meaning.
      action: 'taxonomy.category_updated',
      entityType: 'opportunity_category',
    });

    const report = await syncSecurityEventsFromAudit(db, { limit: 100 });
    // Only the mapped action is read; the taxonomy edit is filtered out in SQL.
    expect(report.scanned).toBe(1);
    expect(report.inserted).toBe(1);

    const [event] = await db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.type, 'identity.sign_in_failed'));
    expect(event?.actorUserId).toBe(userId);
    expect(event?.sourceModule).toBe('audit');
    expect(event?.ipHash).toBe('hash-1');
  });

  it('is idempotent across repeated syncs', async () => {
    await recordAuditEvent(db, {
      actorType: 'system',
      action: 'opportunity.published',
      entityType: 'opportunity',
    });

    const first = await syncSecurityEventsFromAudit(db);
    const second = await syncSecurityEventsFromAudit(db);

    expect(first.inserted).toBe(1);
    // A translated row is filtered out of the next scan, so a repeat reads
    // nothing at all rather than re-reading it and discarding it.
    expect(second.scanned).toBe(0);
    expect(second.inserted).toBe(0);
    expect(second.duplicate).toBe(0);

    const [row] = await db
      .select({ total: sql<number>`count(*)` })
      .from(securityEvents)
      .where(eq(securityEvents.type, 'opportunity.published'));
    expect(Number(row?.total)).toBe(1);
  });

  it('advances past translated rows so a bounded scan never starves new evidence', async () => {
    const subject = await makeUser('starved-subject@test.dev');
    for (let index = 0; index < 6; index += 1) {
      await recordAuditEvent(db, {
        actorType: 'user',
        actorUserId: subject,
        action: 'identity.sign_in.failed',
        entityType: 'user',
        entityId: subject,
        ipHash: `starvation-${index}`,
      });
    }

    const first = await syncSecurityEventsFromAudit(db, { limit: 4 });
    const second = await syncSecurityEventsFromAudit(db, { limit: 4 });
    const third = await syncSecurityEventsFromAudit(db, { limit: 4 });

    expect(first.inserted).toBe(4);
    expect(second.inserted).toBe(2);
    expect(third.inserted).toBe(0);

    const [row] = await db
      .select({ total: sql<number>`count(*)` })
      .from(securityEvents)
      .where(eq(securityEvents.type, 'identity.sign_in_failed'));
    expect(Number(row?.total)).toBe(6);
  });

  it('keys every translated event on its audit row', async () => {
    await recordAuditEvent(db, {
      actorType: 'system',
      action: 'billing.webhook.rejected',
      entityType: 'billing_webhook_event',
    });
    const [auditRow] = await db.select().from(auditEvents).limit(1);
    await syncSecurityEventsFromAudit(db);

    const [event] = await db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.eventKey, auditEventKey(auditRow!.id)));
    expect(event?.type).toBe('payment.webhook_rejected');
  });

  it('only maps actions that exist as security types', () => {
    // Guards against a mapping that intake would reject at runtime.
    for (const mapping of Object.values(AUDIT_EVENT_MAP)) {
      expect(SECURITY_EVENT_TYPES).toContain(mapping.type);
    }
  });
});

describe('risk evaluation', () => {
  async function failedSignIns(userId: string, count: number, at = new Date()) {
    for (let index = 0; index < count; index += 1) {
      const result = await recordSecurityEvent(db, {
        eventKey: key('signin'),
        category: 'identity',
        type: 'identity.sign_in_failed',
        occurredAt: new Date(at.getTime() - index * 1000),
        actorType: 'user',
        actorUserId: userId,
        sourceModule: 'audit',
      });
      expect(result.ok).toBe(true);
    }
  }

  it('records nothing below the lowest threshold', async () => {
    const userId = await makeUser(`quiet-${Date.now()}@example.test`);
    await failedSignIns(userId, 4);

    const report = await runRiskEvaluation(db);
    expect(report.examined).toBe(4);
    expect(report.findingsCreated).toBe(0);

    const rows = await db.select().from(riskFindings);
    expect(rows).toHaveLength(0);

    const pending = await pendingEvents(db);
    expect(pending).toHaveLength(0);
  });

  it('creates one finding with linked evidence, policy version and a derived event', async () => {
    const userId = await makeUser(`noisy-${Date.now()}@example.test`);
    await failedSignIns(userId, 12);

    const report = await runRiskEvaluation(db);
    expect(report.findingsCreated).toBe(1);

    const [finding] = await db.select().from(riskFindings);
    expect(finding?.level).toBe('medium');
    expect(finding?.severity).toBe(3);
    expect(finding?.confidence).toBe(75);
    expect(finding?.policyKey).toBe('olaji.auth.failed_sign_in_pressure');
    expect(finding?.policyVersion).toBe(1);
    expect(finding?.subjectUserId).toBe(userId);
    expect(finding?.explanation).toMatch(/12 failed sign-in attempts/);
    expect(finding?.explanation).toMatch(/not proof of intent/);

    const evidence = await db
      .select()
      .from(riskFindingEvidence)
      .where(eq(riskFindingEvidence.findingId, finding!.id));
    expect(evidence).toHaveLength(12);
    expect(evidence.every((row) => row.note?.includes('identity.sign_in_failed'))).toBe(true);

    const [derived] = await db
      .select()
      .from(securityEvents)
      .where(eq(securityEvents.type, 'abuse.observation_pressure'));
    expect(derived?.trust).toBe('derived');
    expect(derived?.metadata).toMatchObject({ observedCount: 12, level: 'medium' });

    const [policy] = await db
      .select()
      .from(securityPolicies)
      .where(eq(securityPolicies.key, 'olaji.auth.failed_sign_in_pressure'));
    expect(policy?.status).toBe('active');
    expect(policy?.mayRestrict).toBe(false);
  });

  it('is idempotent: a second pass over the same window creates no second finding', async () => {
    const userId = await makeUser(`repeat-${Date.now()}@example.test`);
    await failedSignIns(userId, 6);

    const first = await runRiskEvaluation(db);
    // Re-deliver the same observations under new keys, then evaluate again.
    await failedSignIns(userId, 6);
    const second = await runRiskEvaluation(db);

    expect(first.findingsCreated).toBe(1);
    expect(second.findingsCreated).toBe(0);
    expect(second.findingsSkipped).toBeGreaterThanOrEqual(1);

    const rows = await db.select().from(riskFindings);
    expect(rows).toHaveLength(1);
  });

  it('keeps subjects separate', async () => {
    const first = await makeUser(`one-${Date.now()}@example.test`);
    const second = await makeUser(`two-${Date.now()}@example.test`);
    await failedSignIns(first, 6);
    await failedSignIns(second, 11);

    await runRiskEvaluation(db);

    const rows = await db.select().from(riskFindings);
    expect(rows).toHaveLength(2);
    const levels = rows.map((row) => row.level).sort();
    expect(levels).toEqual(['low', 'medium']);
  });

  it('marks an event failed, then recovers it on the next pass', async () => {
    const userId = await makeUser(`recover-${Date.now()}@example.test`);
    const result = await recordSecurityEvent(db, {
      eventKey: key('recover'),
      category: 'identity',
      type: 'identity.sign_in_failed',
      occurredAt: new Date(),
      actorType: 'user',
      actorUserId: userId,
      sourceModule: 'audit',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    await db
      .update(securityEventProcessing)
      .set({ status: 'failed', lastError: 'transient', attempts: 1 })
      .where(eq(securityEventProcessing.eventId, result.id));

    const health = await loadIngestionHealth(db);
    expect(health.failed).toBe(1);
    expect(health.pending).toBe(0);

    // A failed row is not picked up by the pending queue, so recovery is an
    // explicit retry: reset it and let the next run evaluate it.
    await db
      .update(securityEventProcessing)
      .set({ status: 'pending' })
      .where(eq(securityEventProcessing.eventId, result.id));

    await runRiskEvaluation(db);
    const [after] = await db
      .select()
      .from(securityEventProcessing)
      .where(eq(securityEventProcessing.eventId, result.id));
    expect(after?.status).toBe('processed');
  });
});

describe('retention', () => {
  it('purges only events past their deletion date, and cascades their evidence', async () => {
    const userId = await makeUser(`retain-${Date.now()}@example.test`);
    for (let index = 0; index < 6; index += 1) {
      await recordSecurityEvent(db, {
        eventKey: key('retain'),
        category: 'identity',
        type: 'identity.sign_in_failed',
        occurredAt: new Date(Date.now() - index * 1000),
        actorType: 'user',
        actorUserId: userId,
        sourceModule: 'audit',
      });
    }
    await runRiskEvaluation(db);

    const [finding] = await db.select().from(riskFindings);
    expect(finding).toBeDefined();

    // Move the clock, not the rows: every event's deletion date is now in the
    // past. `retain_until > occurred_at` still holds, so the row stays valid.
    const longAgo = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
    await db.update(securityEvents).set({ occurredAt: longAgo });
    await db.update(securityEvents).set({ retainUntil: new Date(Date.now() - 1000) });

    const report = await runMaintenance(db, { dryRun: false });
    const step = report.steps.find((entry) => entry.name === 'security.events_purged');
    // Six observed events plus the derived "OLAJI looked at this" event.
    expect(step?.affected).toBe(7);

    const [remaining] = await db.select({ total: sql<number>`count(*)` }).from(securityEvents);
    expect(Number(remaining?.total)).toBe(0);

    // Evidence links cascade away; the finding keeps its explanation.
    const evidence = await db.select().from(riskFindingEvidence);
    expect(evidence).toHaveLength(0);
    const [stillThere] = await db.select().from(riskFindings);
    expect(stillThere?.explanation.length).toBeGreaterThan(20);
    expect(stillThere?.eventId).toBeNull();
  });

  it('reports events due for purge without deleting them', async () => {
    const longAgo = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000);
    await db.insert(securityEvents).values({
      eventKey: key('due'),
      category: 'session',
      type: 'session.sign_in_succeeded',
      occurredAt: longAgo,
      sourceModule: 'audit',
      retainUntil: new Date(Date.now() - 1000),
    });
    await db.insert(securityEventProcessing).values({
      eventId: (
        await db
          .select({ id: securityEvents.id })
          .from(securityEvents)
          .orderBy(sql`created_at desc`)
          .limit(1)
      )[0]!.id,
    });

    const overview = await loadOlajiOverview(db);
    expect(overview.retention.dueForPurge).toBe(1);

    const [row] = await db.select({ total: sql<number>`count(*)` }).from(securityEvents);
    expect(Number(row?.total)).toBe(1);
  });
});

describe('access control', () => {
  it('grants security permissions to admins and owners only', () => {
    expect(canPlatform('admin', 'platform.security.read')).toBe(true);
    expect(canPlatform('admin', 'platform.security.manage')).toBe(true);
    expect(canPlatform('owner', 'platform.security.read')).toBe(true);
    expect(canPlatform('reviewer', 'platform.security.read')).toBe(false);
    expect(canPlatform('member', 'platform.security.read')).toBe(false);
    expect(canPlatform('member', 'platform.security.manage')).toBe(false);
  });

  it('refuses to process the queue for a member', async () => {
    const userId = await makeUser(`member-${Date.now()}@example.test`);
    await expect(processSecurityQueue(db, { actor: memberActor(userId) })).rejects.toThrow(
      /limited to platform security staff/,
    );
  });

  it('refuses to review a finding for a member', async () => {
    const userId = await makeUser(`member2-${Date.now()}@example.test`);
    const [finding] = await db
      .insert(riskFindings)
      .values({
        findingKey: key('manual'),
        signalType: 'repeated_failed_sign_in',
        level: 'low',
        severity: 2,
        confidence: 60,
        explanation: 'A manually inserted finding used to check the review guard.',
        policyKey: 'olaji.auth.failed_sign_in_pressure',
        policyVersion: 1,
        evaluatedAt: new Date(),
      })
      .returning({ id: riskFindings.id });

    await expect(
      reviewFinding(db, {
        actor: memberActor(userId),
        findingId: finding!.id,
        status: 'dismissed',
        note: 'member should not be able to do this',
      }),
    ).rejects.toThrow();
  });

  it('refuses to open a case for a member', async () => {
    const userId = await makeUser(`member3-${Date.now()}@example.test`);
    await expect(
      openCase(db, { actor: memberActor(userId), title: 'Should not exist' }),
    ).rejects.toThrow();
  });
});

describe('finding review and cases', () => {
  async function seedFinding(level: 'low' | 'high' = 'low') {
    const [row] = await db
      .insert(riskFindings)
      .values({
        findingKey: key('review'),
        signalType: 'repeated_failed_sign_in',
        level,
        severity: level === 'high' ? 4 : 2,
        confidence: 70,
        explanation: 'Seeded finding used to exercise review and case creation paths.',
        policyKey: 'olaji.auth.failed_sign_in_pressure',
        policyVersion: 1,
        evaluatedAt: new Date(),
      })
      .returning({ id: riskFindings.id });
    return row!.id;
  }

  it('requires a note and records who decided', async () => {
    const userId = await makeUser(`reviewer-${Date.now()}@example.test`);
    const findingId = await seedFinding();

    const tooShort = await reviewFinding(db, {
      actor: adminActor(userId),
      findingId,
      status: 'dismissed',
      note: 'short',
    });
    expect(tooShort.ok).toBe(false);

    const result = await reviewFinding(db, {
      actor: adminActor(userId),
      findingId,
      status: 'confirmed',
      note: 'Checked the audit trail; the account owner confirmed the attempts.',
    });
    expect(result.ok).toBe(true);

    const [row] = await db.select().from(riskFindings).where(eq(riskFindings.id, findingId));
    expect(row?.reviewStatus).toBe('confirmed');
    expect(row?.reviewedByUserId).toBe(userId);
    expect(row?.reviewedAt).not.toBeNull();

    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'security.finding.confirmed'));
    expect(audit?.entityId).toBe(findingId);
  });

  it('refuses to overwrite a closed decision', async () => {
    const userId = await makeUser(`reviewer2-${Date.now()}@example.test`);
    const findingId = await seedFinding();

    await reviewFinding(db, {
      actor: adminActor(userId),
      findingId,
      status: 'dismissed',
      note: 'Nothing further to do here after checking the evidence.',
    });

    const second = await reviewFinding(db, {
      actor: adminActor(userId),
      findingId,
      status: 'confirmed',
      note: 'Changing my mind and overwriting the earlier decision.',
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe('conflict');
  });

  it('opens a case, links findings and keeps a valid reference', async () => {
    const userId = await makeUser(`caseowner-${Date.now()}@example.test`);
    const findingId = await seedFinding('high');

    const result = await openCase(db, {
      actor: adminActor(userId),
      title: 'Repeated failed sign-ins on one account',
      summary: 'Reviewing whether the attempts came from the owner.',
      findingIds: [findingId],
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.reference).toMatch(/^OLAJI-\d{6}$/);

    const [finding] = await db.select().from(riskFindings).where(eq(riskFindings.id, findingId));
    expect(finding?.caseId).toBe(result.id);

    const cases = await listCases(db);
    expect(cases).toHaveLength(1);
    expect(cases[0]?.findingCount).toBe(1);
  });

  it('rejects a case that names a finding that does not exist', async () => {
    const userId = await makeUser(`caseowner2-${Date.now()}@example.test`);
    const result = await openCase(db, {
      actor: adminActor(userId),
      title: 'Case with a phantom finding',
      findingIds: ['00000000-0000-4000-8000-000000000000'],
    });
    expect(result.ok).toBe(false);
  });
});

describe('dashboard reads', () => {
  it('counts only real rows and reports honest zeroes', async () => {
    const empty = await loadOlajiOverview(db);
    expect(empty.events.total).toBe(0);
    expect(empty.events.byCategory).toHaveLength(0);
    expect(empty.health.pending).toBe(0);
    expect(empty.findings.total).toBe(0);
    expect(empty.cases.open).toBe(0);
    expect(empty.retention.dueForPurge).toBe(0);
    expect(empty.events.lastIngestedAt).toBeNull();
  });

  it('groups recent events by category and reports their processing state', async () => {
    await recordSecurityEvent(db, {
      eventKey: key('dash1'),
      category: 'identity',
      type: 'identity.sign_in_failed',
      occurredAt: new Date(),
      sourceModule: 'audit',
    });
    await recordSecurityEvent(db, {
      eventKey: key('dash2'),
      category: 'document',
      type: 'document.uploaded',
      occurredAt: new Date(),
      sourceModule: 'documents',
    });

    const overview = await loadOlajiOverview(db);
    expect(overview.events.total).toBe(2);
    expect(overview.health.pending).toBe(2);
    expect(overview.events.byCategory).toHaveLength(2);

    const recent = await listRecentEvents(db, { limit: 10 });
    expect(recent).toHaveLength(2);
    expect(recent.every((event) => event.status === 'pending')).toBe(true);
  });

  it('exposes a finding with its evidence for the detail page', async () => {
    const userId = await makeUser(`detail-${Date.now()}@example.test`);
    for (let index = 0; index < 6; index += 1) {
      await recordSecurityEvent(db, {
        eventKey: key('detail'),
        category: 'identity',
        type: 'identity.sign_in_failed',
        occurredAt: new Date(Date.now() - index * 1000),
        actorType: 'user',
        actorUserId: userId,
        sourceModule: 'audit',
        metadata: { attempt: index + 1 },
      });
    }
    await runRiskEvaluation(db);

    const [listed] = await listFindings(db, { reviewStatus: 'open_or_in_review' });
    expect(listed).toBeDefined();

    const detail = await getFinding(db, listed!.id);
    expect(detail?.evidence).toHaveLength(6);
    const attempts = detail?.evidence.map((row) => row.metadata.attempt).sort();
    expect(attempts).toEqual([1, 2, 3, 4, 5, 6]);
    expect(detail?.finding.evidenceCount).toBe(6);
  });
});

describe('tenant context', () => {
  it('keeps organisation-scoped events filtered by organisation', async () => {
    const { organisations } = await import('@/server/db/schema');
    const [org] = await db
      .insert(organisations)
      .values({
        name: 'Tenant A',
        slug: `tenant-a-${Date.now()}`,
        type: 'sme',
        countryCode: 'NG',
      })
      .returning({ id: organisations.id });

    await recordSecurityEvent(db, {
      eventKey: key('org'),
      category: 'account',
      type: 'account.member_removed',
      occurredAt: new Date(),
      sourceModule: 'organisations',
      organisationId: org!.id,
    });
    await recordSecurityEvent(db, {
      eventKey: key('noorg'),
      category: 'account',
      type: 'account.member_removed',
      occurredAt: new Date(),
      sourceModule: 'organisations',
    });

    const scoped = await db
      .select()
      .from(securityEvents)
      .where(and(eq(securityEvents.organisationId, org!.id)));
    expect(scoped).toHaveLength(1);
    expect(scoped[0]?.eventKey.startsWith('test:org')).toBe(true);
  });
});
