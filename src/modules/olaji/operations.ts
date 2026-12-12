import { and, count, desc, eq, gte, inArray, lte, max, min } from 'drizzle-orm';
import { riskFindings, securityEventProcessing, securityEvents } from '@/server/db/schema';
import type {
  SecurityCaseStatus,
  SecurityEventCategory,
  SecurityEventTrust,
} from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import { SECURITY_EVENT_CATALOGUE } from './catalogue';
import { caseStatusCounts } from './cases';
import { openFindingCounts, type LevelCounts } from './risk';

/**
 * Aggregate results bypass the column decoder in the node-postgres driver and can
 * arrive as text (PGlite decodes them), so every aggregate date is normalised here
 * rather than trusted from a type argument.
 */
function toDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

/**
 * OLAJI operations.
 *
 * Everything the dashboard shows is counted from stored rows at request time.
 * There are no sample numbers, no synthesised trends and no "security score":
 * if nothing has been recorded, the page says so and shows zero.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export type IngestionHealth = {
  pending: number;
  processed: number;
  failed: number;
  oldestPendingAt: Date | null;
};

export type ProcessingFailure = {
  eventId: string;
  type: string;
  attempts: number;
  lastError: string | null;
  updatedAt: Date;
};

export type RetentionStatus = {
  dueForPurge: number;
  oldestRetainUntil: Date | null;
  horizonDays: number;
};

export type OlajiOverview = {
  generatedAt: Date;
  events: {
    total: number;
    last24h: number;
    last7d: number;
    byCategory: { category: SecurityEventCategory; total: number }[];
    byTrust: { trust: SecurityEventTrust; total: number }[];
    lastIngestedAt: Date | null;
  };
  health: IngestionHealth;
  failures: ProcessingFailure[];
  findings: { open: LevelCounts; total: number };
  cases: Record<SecurityCaseStatus, number>;
  retention: RetentionStatus;
};

export async function loadIngestionHealth(db: AppDatabase): Promise<IngestionHealth> {
  const rows = await db
    .select({ status: securityEventProcessing.status, total: count() })
    .from(securityEventProcessing)
    .groupBy(securityEventProcessing.status);

  const [oldest] = await db
    .select({ at: min(securityEventProcessing.updatedAt) })
    .from(securityEventProcessing)
    .where(eq(securityEventProcessing.status, 'pending'));

  const health: IngestionHealth = {
    pending: 0,
    processed: 0,
    failed: 0,
    oldestPendingAt: toDate(oldest?.at),
  };
  for (const row of rows) health[row.status] = Number(row.total);
  return health;
}

export async function listProcessingFailures(
  db: AppDatabase,
  options: { limit?: number } = {},
): Promise<ProcessingFailure[]> {
  const limit = Math.min(Math.max(options.limit ?? 5, 1), 50);
  return db
    .select({
      eventId: securityEventProcessing.eventId,
      type: securityEvents.type,
      attempts: securityEventProcessing.attempts,
      lastError: securityEventProcessing.lastError,
      updatedAt: securityEventProcessing.updatedAt,
    })
    .from(securityEventProcessing)
    .innerJoin(securityEvents, eq(securityEvents.id, securityEventProcessing.eventId))
    .where(eq(securityEventProcessing.status, 'failed'))
    .orderBy(desc(securityEventProcessing.updatedAt))
    .limit(limit);
}

/**
 * Retention is reported, not enforced, here. Purging runs through scheduled
 * maintenance, where every step is bounded, idempotent and audited.
 */
export async function loadRetentionStatus(
  db: AppDatabase,
  options: { now?: Date } = {},
): Promise<RetentionStatus> {
  const now = options.now ?? new Date();

  const [due] = await db
    .select({ total: count() })
    .from(securityEvents)
    .where(lte(securityEvents.retainUntil, now));

  const [oldest] = await db.select({ at: min(securityEvents.retainUntil) }).from(securityEvents);

  const horizons = Object.values(SECURITY_EVENT_CATALOGUE).map((entry) => entry.retentionDays);

  return {
    dueForPurge: Number(due?.total ?? 0),
    oldestRetainUntil: toDate(oldest?.at),
    horizonDays: Math.max(...horizons),
  };
}

export async function loadOlajiOverview(
  db: AppDatabase,
  options: { now?: Date } = {},
): Promise<OlajiOverview> {
  const now = options.now ?? new Date();
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const weekAgo = new Date(now.getTime() - 7 * DAY_MS);

  const [totals, last24h, last7d, byCategory, byTrust, lastIngested, health, failures] =
    await Promise.all([
      db.select({ total: count() }).from(securityEvents),
      db
        .select({ total: count() })
        .from(securityEvents)
        .where(gte(securityEvents.occurredAt, dayAgo)),
      db
        .select({ total: count() })
        .from(securityEvents)
        .where(gte(securityEvents.occurredAt, weekAgo)),
      db
        .select({ category: securityEvents.category, total: count() })
        .from(securityEvents)
        .where(gte(securityEvents.occurredAt, weekAgo))
        .groupBy(securityEvents.category)
        .orderBy(desc(count())),
      db
        .select({ trust: securityEvents.trust, total: count() })
        .from(securityEvents)
        .groupBy(securityEvents.trust),
      db.select({ at: max(securityEvents.ingestedAt) }).from(securityEvents),
      loadIngestionHealth(db),
      listProcessingFailures(db, { limit: 5 }),
    ]);

  const [open, findingTotal, cases, retention] = await Promise.all([
    openFindingCounts(db),
    db.select({ total: count() }).from(riskFindings),
    caseStatusCounts(db),
    loadRetentionStatus(db, { now }),
  ]);

  return {
    generatedAt: now,
    events: {
      total: Number(totals[0]?.total ?? 0),
      last24h: Number(last24h[0]?.total ?? 0),
      last7d: Number(last7d[0]?.total ?? 0),
      byCategory: byCategory.map((row) => ({ category: row.category, total: Number(row.total) })),
      byTrust: byTrust.map((row) => ({ trust: row.trust, total: Number(row.total) })),
      lastIngestedAt: toDate(lastIngested[0]?.at),
    },
    health,
    failures,
    findings: { open, total: Number(findingTotal[0]?.total ?? 0) },
    cases,
    retention,
  };
}

export type RecentEvent = {
  id: string;
  category: SecurityEventCategory;
  type: string;
  occurredAt: Date;
  trust: SecurityEventTrust;
  sourceModule: string;
  status: 'pending' | 'processed' | 'failed';
};

/**
 * The most recent events with their processing state. Deliberately excludes
 * metadata: the list is for orientation, and the detail view is where a
 * reviewer should be looking at evidence.
 */
export async function listRecentEvents(
  db: AppDatabase,
  options: { limit?: number; categories?: SecurityEventCategory[] } = {},
): Promise<RecentEvent[]> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);
  const conditions = [];
  if (options.categories && options.categories.length > 0) {
    conditions.push(inArray(securityEvents.category, options.categories));
  }

  return db
    .select({
      id: securityEvents.id,
      category: securityEvents.category,
      type: securityEvents.type,
      occurredAt: securityEvents.occurredAt,
      trust: securityEvents.trust,
      sourceModule: securityEvents.sourceModule,
      status: securityEventProcessing.status,
    })
    .from(securityEvents)
    .innerJoin(securityEventProcessing, eq(securityEventProcessing.eventId, securityEvents.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(securityEvents.occurredAt))
    .limit(limit);
}
