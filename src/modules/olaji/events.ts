import { z } from 'zod';
import { and, eq, getTableColumns, inArray, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { sanitizeAuditMetadata } from '@/modules/audit/audit';
import {
  integrationClients,
  organisations,
  securityEventProcessing,
  securityEvents,
  users,
  type SecurityEvent,
} from '@/server/db/schema';
import type {
  ActorType,
  SecurityEventCategory,
  SecurityEventTrust,
} from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import {
  DEFAULT_TRUST,
  EVENT_LIMITS,
  SECURITY_EVENT_CATEGORIES,
  isKnownEventType,
  retentionDaysFor,
} from './catalogue';

/**
 * OLAJI event intake and normalisation.
 *
 * Every security observation enters through `recordSecurityEvent`. Intake:
 * - refuses an unknown category/type pair, so the vocabulary cannot drift,
 * - sanitises metadata with the same redactor the audit log uses,
 * - bounds metadata size, string length and depth,
 * - derives the retention deadline from the category, and
 * - writes the event and its processing row in one transaction, idempotently.
 *
 * Nothing here decides anything. Intake records; evaluation judges.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
/** An occurrence dated further ahead than this is a caller bug, not an observation. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

const eventKeySchema = z
  .string()
  .min(8)
  .max(EVENT_LIMITS.eventKeyLength)
  .regex(
    /^[A-Za-z0-9._:-]+$/,
    'Event keys may contain letters, digits, dot, colon, dash, underscore.',
  );

const moduleSchema = z
  .string()
  .min(2)
  .max(EVENT_LIMITS.sourceModuleLength)
  .regex(/^[a-z][a-z0-9]*(\.[a-z0-9_]+)*$/);

const typeSchema = z
  .string()
  .min(3)
  .max(EVENT_LIMITS.typeLength)
  .regex(/^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$/);

const requestIdSchema = z
  .string()
  .min(8)
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/);

export const securityEventInputSchema = z.object({
  eventKey: eventKeySchema,
  category: z.enum(
    SECURITY_EVENT_CATEGORIES as [SecurityEventCategory, ...SecurityEventCategory[]],
  ),
  type: typeSchema,
  occurredAt: z.date(),
  actorType: z.enum(['user', 'system', 'integration']).default('system'),
  actorUserId: z.string().uuid().nullish(),
  actorIntegrationId: z.string().uuid().nullish(),
  targetType: z
    .string()
    .max(60)
    .regex(/^[a-z][a-z0-9_]*$/)
    .nullish(),
  targetId: z.string().uuid().nullish(),
  organisationId: z.string().uuid().nullish(),
  sourceModule: moduleSchema,
  requestId: requestIdSchema.nullish(),
  ipHash: z.string().max(128).nullish(),
  trust: z.enum(['authoritative', 'derived', 'reported']).default(DEFAULT_TRUST),
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export type SecurityEventInput = z.input<typeof securityEventInputSchema>;

export type IntakeRejection = {
  ok: false;
  code: 'invalid_event' | 'unknown_type' | 'metadata_too_large' | 'dangling_reference';
  message: string;
  fieldErrors?: Record<string, string[]>;
};

export type IntakeResult = { ok: true; id: string; inserted: boolean } | IntakeRejection;

function reject(code: IntakeRejection['code'], message: string): IntakeRejection {
  return { ok: false, code, message };
}

/**
 * Redacts and bounds metadata. Reuses the audit redactor so one list of
 * sensitive key names governs every store in CARAVAN, then enforces the byte
 * ceiling the database also enforces, so the error names the problem.
 */
export function normaliseMetadata(
  metadata: Record<string, unknown> | undefined,
): { ok: true; value: Record<string, unknown> } | { ok: false; bytes: number } {
  const sanitised = sanitizeAuditMetadata(metadata);
  const bytes = Buffer.byteLength(JSON.stringify(sanitised), 'utf8');
  if (bytes > EVENT_LIMITS.metadataBytes) {
    return { ok: false, bytes };
  }
  return { ok: true, value: sanitised };
}

/**
 * Accepts either the pool handle or an open transaction. `recordSecurityEvent`
 * wraps intake in a transaction so the event and its processing row cannot
 * diverge; `insertSecurityEvent` exists for callers already inside one.
 */
export type SecurityWriter = Pick<AppDatabase, 'insert' | 'select' | 'update'>;

/**
 * A nullable foreign key, resolved in the insert statement itself: the id when
 * the row still exists, otherwise null. Doing it in SQL closes the gap between
 * checking a reference and writing it.
 */
function existingReference(column: PgColumn, id: string | null | undefined): SQL | null {
  if (!id) return null;
  return sql`(select ${column} from ${column.table} where ${column} = ${id})`;
}

/** Drizzle wraps driver errors, so the Postgres code can be on the cause. */
function isForeignKeyViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (typeof current === 'object' && (current as { code?: unknown }).code === '23503')
      return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export async function recordSecurityEvent(
  db: AppDatabase,
  input: SecurityEventInput,
  options: { now?: Date } = {},
): Promise<IntakeResult> {
  return db.transaction((tx) => insertSecurityEvent(tx, input, options));
}

/**
 * The insert itself, against the pool or an open transaction. Exposed so a
 * caller that is already inside a transaction (risk evaluation, for example)
 * can record a derived event atomically with the finding it explains.
 */
export async function insertSecurityEvent(
  db: SecurityWriter,
  input: SecurityEventInput,
  options: { now?: Date } = {},
): Promise<IntakeResult> {
  const now = options.now ?? new Date();

  const parsed = securityEventInputSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'invalid_event',
      message: 'That security event is not valid.',
      fieldErrors: parsed.error.flatten().fieldErrors as Record<string, string[]>,
    };
  }

  const event = parsed.data;

  if (!isKnownEventType(event.category as SecurityEventCategory, event.type)) {
    return reject(
      'unknown_type',
      `"${event.type}" is not an admitted ${event.category} event type.`,
    );
  }

  if (event.occurredAt.getTime() > now.getTime() + FUTURE_TOLERANCE_MS) {
    return reject('invalid_event', 'An event cannot occur in the future.');
  }

  const retentionDays = retentionDaysFor(event.category);
  const oldestAllowed = now.getTime() - retentionDays * DAY_MS;
  if (event.occurredAt.getTime() < oldestAllowed) {
    return reject(
      'invalid_event',
      `An event older than ${retentionDays} days would be purged on arrival; backfill is a deliberate migration, not intake.`,
    );
  }

  const metadata = normaliseMetadata(event.metadata);
  if (!metadata.ok) {
    return reject(
      'metadata_too_large',
      `Event metadata must be under ${EVENT_LIMITS.metadataBytes} bytes; this was ${metadata.bytes}.`,
    );
  }

  const retainUntil = new Date(event.occurredAt.getTime() + retentionDays * DAY_MS);

  // A reference to a row that no longer exists is dropped, not fatal. The audit
  // trail outlives the account it names, and an operator pressing "process the
  // queue" must not get an error page because another request deleted a user a
  // moment earlier. The columns are declared `on delete set null`, so a null
  // reference is the same state the schema already produces for a deleted row.
  const values = {
    eventKey: event.eventKey,
    category: event.category as SecurityEventCategory,
    type: event.type,
    occurredAt: event.occurredAt,
    actorType: event.actorType as ActorType,
    actorUserId: existingReference(users.id, event.actorUserId),
    actorIntegrationId: existingReference(integrationClients.id, event.actorIntegrationId),
    targetType: event.targetType ?? null,
    targetId: event.targetId ?? null,
    organisationId: existingReference(organisations.id, event.organisationId),
    sourceModule: event.sourceModule,
    requestId: event.requestId ?? null,
    ipHash: event.ipHash ?? null,
    trust: event.trust as SecurityEventTrust,
    metadata: metadata.value,
    retainUntil,
  };

  let inserted: { id: string }[];
  try {
    inserted = await db
      .insert(securityEvents)
      .values(values)
      .onConflictDoNothing({ target: securityEvents.eventKey })
      .returning({ id: securityEvents.id });
  } catch (error) {
    if (!isForeignKeyViolation(error)) throw error;
    // The subqueries above make this unreachable for the three references they
    // cover; anything else that breaks a constraint is reported, not thrown.
    return reject(
      'dangling_reference',
      'That event names a record that no longer exists, so it was not stored.',
    );
  }

  if (inserted.length === 0) {
    const [existing] = await db
      .select({ id: securityEvents.id })
      .from(securityEvents)
      .where(eq(securityEvents.eventKey, event.eventKey))
      .limit(1);
    // A concurrent writer may have won the race and then rolled back; treat a
    // missing row as a retryable conflict rather than inventing an id.
    if (!existing) {
      throw new Error('Event key conflict without a stored row.');
    }
    return { ok: true, id: existing.id, inserted: false };
  }

  const id = inserted[0]!.id;
  await db
    .insert(securityEventProcessing)
    .values({ eventId: id })
    .onConflictDoNothing({ target: securityEventProcessing.eventId });

  return { ok: true, id, inserted: true };
}

export type BatchIntakeReport = {
  inserted: number;
  duplicate: number;
  rejected: { eventKey: string; code: IntakeRejection['code']; message: string }[];
};

/**
 * Ingests a batch without letting one bad event discard the rest. Rejections are
 * reported by key so the caller can log or retry them deliberately.
 */
export async function recordSecurityEvents(
  db: AppDatabase,
  inputs: readonly SecurityEventInput[],
  options: { now?: Date } = {},
): Promise<BatchIntakeReport> {
  const report: BatchIntakeReport = { inserted: 0, duplicate: 0, rejected: [] };

  for (const input of inputs) {
    const result = await recordSecurityEvent(db, input, options);
    if (result.ok) {
      if (result.inserted) report.inserted += 1;
      else report.duplicate += 1;
    } else {
      report.rejected.push({
        eventKey: typeof input.eventKey === 'string' ? input.eventKey : '(invalid)',
        code: result.code,
        message: result.message,
      });
    }
  }

  return report;
}

/**
 * Processing state. An event starts `pending`; evaluation marks it `processed`
 * or `failed`. Failures keep the event and the error, so a later run can retry
 * without re-ingesting.
 */
export async function markEventsProcessed(
  db: SecurityWriter,
  eventIds: readonly string[],
  options: { now?: Date } = {},
): Promise<number> {
  if (eventIds.length === 0) return 0;
  const now = options.now ?? new Date();
  const updated = await db
    .update(securityEventProcessing)
    .set({ status: 'processed', processedAt: now, updatedAt: now, lastError: null })
    .where(
      and(
        inArray(securityEventProcessing.eventId, [...eventIds]),
        inArray(securityEventProcessing.status, ['pending', 'failed']),
      ),
    )
    .returning({ eventId: securityEventProcessing.eventId });
  return updated.length;
}

/**
 * Records a processing failure. The message is redacted and truncated: an
 * exception can quote a payload, and the failure log is not a place for one.
 */
export async function markEventFailed(
  db: SecurityWriter,
  eventId: string,
  error: unknown,
  options: { now?: Date } = {},
): Promise<void> {
  const now = options.now ?? new Date();
  const raw = error instanceof Error ? error.message : String(error);
  const cleaned = raw
    .replace(
      /\b(password|secret|token|authorization|api[-_]?key|credential)\b\s*[=:]\s*\S+/gi,
      '$1=[redacted]',
    )
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 500);

  await db
    .update(securityEventProcessing)
    .set({
      status: 'failed',
      lastError: cleaned || 'Evaluation failed without a message.',
      attempts: sql`least(${securityEventProcessing.attempts} + 1, 100)`,
      updatedAt: now,
    })
    .where(eq(securityEventProcessing.eventId, eventId));
}

/** Pending events, oldest first, for the evaluator's work queue. */
export async function pendingEvents(
  db: SecurityWriter,
  options: { limit?: number } = {},
): Promise<SecurityEvent[]> {
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 500);
  return db
    .select(getTableColumns(securityEvents))
    .from(securityEvents)
    .innerJoin(securityEventProcessing, eq(securityEventProcessing.eventId, securityEvents.id))
    .where(eq(securityEventProcessing.status, 'pending'))
    .orderBy(securityEvents.occurredAt)
    .limit(limit);
}
