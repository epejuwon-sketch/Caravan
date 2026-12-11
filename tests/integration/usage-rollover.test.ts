import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import {
  consumeUsage,
  loadUsageHistory,
  rolloverUsagePeriods,
  usageSnapshot,
} from '@/modules/billing/usage';
import { runMaintenance } from '@/modules/operations/maintenance';
import { usageCounters, usagePeriodArchives } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

let client: PGlite;
let db: AppDatabase;
let counter = 0;

function nextSubject(): { type: 'user'; id: string } {
  counter += 1;
  // Any UUID works: the counters and archives carry no foreign key to the owner,
  // so this test does not need a user row.
  return { type: 'user', id: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}` };
}

const MARCH = {
  start: new Date('2026-03-01T00:00:00.000Z'),
  end: new Date('2026-04-01T00:00:00.000Z'),
};

const FEBRUARY = {
  start: new Date('2026-02-01T00:00:00.000Z'),
  end: new Date('2026-03-01T00:00:00.000Z'),
};

async function spend(
  subject: { type: 'user'; id: string },
  period: { start: Date; end: Date },
  turns: number,
): Promise<void> {
  for (let index = 0; index < turns; index += 1) {
    const result = await consumeUsage(db, {
      subject,
      metric: 'auriela_turns',
      limit: 100,
      period,
      idempotencyKey: `${subject.id}:${period.start.toISOString()}:${index}`,
      now: period.start,
    });
    if (!result.ok) throw new Error(`consume failed: ${result.code}`);
  }
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;
});

afterAll(async () => {
  await client.close();
});

describe('usage period rollover', () => {
  it('archives an ended period with its final figure reconciled against events', async () => {
    const subject = nextSubject();
    await spend(subject, FEBRUARY, 3);

    const result = await rolloverUsagePeriods(db, { now: new Date('2026-03-05T00:00:00Z') });
    expect(result.closed).toBeGreaterThanOrEqual(1);

    const [archive] = await db
      .select()
      .from(usagePeriodArchives)
      .where(
        and(
          eq(usagePeriodArchives.subjectId, subject.id),
          eq(usagePeriodArchives.periodStart, FEBRUARY.start),
        ),
      );
    expect(archive?.usedFinal).toBe(3);
    expect(archive?.eventQuantity).toBe(3);
    expect(archive?.eventsTotal).toBe(3);
    expect(archive?.reconciled).toBe(true);
  });

  it('leaves a period that has not ended alone', async () => {
    const subject = nextSubject();
    await spend(subject, MARCH, 2);

    await rolloverUsagePeriods(db, { now: new Date('2026-03-15T00:00:00Z') });

    const rows = await db
      .select()
      .from(usagePeriodArchives)
      .where(eq(usagePeriodArchives.subjectId, subject.id));
    expect(rows.length).toBe(0);

    // The counter still holds the live figure.
    const snapshot = await usageSnapshot(db, {
      subject,
      metric: 'auriela_turns',
      limit: 100,
      period: MARCH,
      now: new Date('2026-03-15T00:00:00Z'),
    });
    expect(snapshot.used).toBe(2);
  });

  it('is idempotent: a second run closes nothing and writes no duplicate', async () => {
    const subject = nextSubject();
    await spend(subject, FEBRUARY, 1);

    const now = new Date('2026-03-05T00:00:00Z');
    await rolloverUsagePeriods(db, { now });
    const second = await rolloverUsagePeriods(db, { now });
    expect(second.closed).toBe(0);

    const rows = await db
      .select()
      .from(usagePeriodArchives)
      .where(eq(usagePeriodArchives.subjectId, subject.id));
    expect(rows.length).toBe(1);
  });

  it('resumes after an interrupted run without redoing finished work', async () => {
    const first = nextSubject();
    const second = nextSubject();
    await spend(first, FEBRUARY, 1);
    await spend(second, FEBRUARY, 1);

    const now = new Date('2026-03-05T00:00:00Z');
    const partial = await rolloverUsagePeriods(db, { now, limit: 1 });
    expect(partial.closed).toBe(1);

    const resumed = await rolloverUsagePeriods(db, { now, limit: 1 });
    expect(resumed.closed).toBe(1);

    const all = await db
      .select()
      .from(usagePeriodArchives)
      .where(eq(usagePeriodArchives.metric, 'auriela_turns'));
    const ids = new Set(all.map((row) => row.subjectId));
    expect(ids.has(first.id)).toBe(true);
    expect(ids.has(second.id)).toBe(true);
  });

  it('records a mismatch instead of hiding it', async () => {
    const subject = nextSubject();
    await spend(subject, FEBRUARY, 2);

    // Simulate a counter that drifted from its event log.
    await db
      .update(usageCounters)
      .set({ used: 5 })
      .where(
        and(eq(usageCounters.subjectId, subject.id), eq(usageCounters.periodStart, FEBRUARY.start)),
      );

    const result = await rolloverUsagePeriods(db, { now: new Date('2026-03-05T00:00:00Z') });
    expect(result.mismatched).toBeGreaterThanOrEqual(1);

    const [archive] = await db
      .select()
      .from(usagePeriodArchives)
      .where(eq(usagePeriodArchives.subjectId, subject.id));
    expect(archive?.usedFinal).toBe(5);
    expect(archive?.eventQuantity).toBe(2);
    expect(archive?.reconciled).toBe(false);
  });

  it('returns history newest first and bounded', async () => {
    const subject = nextSubject();
    await spend(subject, FEBRUARY, 1);
    await rolloverUsagePeriods(db, { now: new Date('2026-03-02T00:00:00Z') });

    const history = await loadUsageHistory(db, { subject, limit: 5 });
    expect(history.length).toBe(1);
    expect(history[0]?.used).toBe(1);
    expect(history[0]?.metric).toBe('auriela_turns');

    const capped = await loadUsageHistory(db, { subject, limit: 10_000 });
    expect(capped.length).toBeLessThanOrEqual(60);
  });

  it('runs as a maintenance step and reports what it closed', async () => {
    const subject = nextSubject();
    await spend(subject, FEBRUARY, 1);

    const report = await runMaintenance(db, {
      now: new Date('2026-03-06T00:00:00Z'),
      dryRun: false,
      batchSize: 100,
    });
    const step = report.steps.find((entry) => entry.name === 'billing.usage_periods_closed');
    expect(step).toBeDefined();
    expect(step?.failed).toBeUndefined();

    const dry = await runMaintenance(db, {
      now: new Date('2026-03-06T00:00:00Z'),
      dryRun: true,
      batchSize: 100,
    });
    const dryStep = dry.steps.find((entry) => entry.name === 'billing.usage_periods_closed');
    expect(dryStep).toBeDefined();

    const [archive] = await db
      .select()
      .from(usagePeriodArchives)
      .where(eq(usagePeriodArchives.subjectId, subject.id));
    expect(archive?.usedFinal).toBe(1);
  });
});
