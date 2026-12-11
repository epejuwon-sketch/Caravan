import { and, count, eq, inArray, lt, lte, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { recordAuditEvent } from '@/modules/audit/audit';
import { expireProposedActions } from '@/modules/integration/proposed-actions';
import {
  expireDueOpportunities,
  markOverdueVerificationsStale,
} from '@/modules/opportunities/admin-service';
import {
  emailVerificationTokens,
  opportunities,
  passwordResetTokens,
  rateLimitBuckets,
  securityEvents,
  sessions,
} from '@/server/db/schema';
import {
  integrationIdempotency,
  integrationNonces,
  integrationProposedActions,
} from '@/server/db/schema/integration';
import type { AppDatabase } from '@/server/db/types';

/**
 * Scheduled upkeep for state that goes stale by the clock.
 *
 * Deadlines, verification dates, sessions, one-time tokens and replay guards all
 * expire on their own. No request is guaranteed to arrive and trigger cleanup,
 * so an operator's scheduler must. Every step is idempotent and bounded, which
 * makes the run safe to repeat and safe to interrupt.
 */
export type MaintenanceStep = { name: string; affected: number };

export type MaintenanceReport = {
  ranAt: string;
  dryRun: boolean;
  steps: MaintenanceStep[];
};

export type MaintenanceOptions = {
  now?: Date;
  dryRun?: boolean;
  batchSize?: number;
};

const DEFAULT_BATCH = 200;
const MAX_BATCH = 1000;

function clampBatch(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return DEFAULT_BATCH;
  return Math.min(Math.max(Math.trunc(value), 1), MAX_BATCH);
}

/**
 * Deletes at most `limit` rows and reports how many qualified.
 *
 * Ids are read first and the delete is keyed on them, so a large backlog clears
 * over several runs instead of holding one long transaction over a table that
 * the request path is writing to.
 */
async function purgeRows(
  db: AppDatabase,
  table: PgTable,
  idColumn: AnyPgColumn,
  where: SQL,
  limit: number,
  dryRun: boolean,
): Promise<number> {
  const rows = await db.select({ id: idColumn }).from(table).where(where).limit(limit);
  const ids = rows.map((row) => row.id as string);
  if (ids.length > 0 && !dryRun) {
    await db.delete(table).where(inArray(idColumn, ids));
  }
  return ids.length;
}

async function countRows(db: AppDatabase, table: PgTable, where: SQL): Promise<number> {
  const [row] = await db.select({ total: count() }).from(table).where(where);
  return Number(row?.total ?? 0);
}

export async function runMaintenance(
  db: AppDatabase,
  options: MaintenanceOptions = {},
): Promise<MaintenanceReport> {
  const now = options.now ?? new Date();
  const dryRun = options.dryRun ?? false;
  const limit = clampBatch(options.batchSize);
  const steps: MaintenanceStep[] = [];

  const dueOpportunity: SQL = sql`${opportunities.publicationStatus} = 'published'
    and ${opportunities.deletedAt} is null
    and ${opportunities.closesAt} is not null
    and ${opportunities.closesAt} <= ${now}`;
  const dueRevalidation: SQL = sql`${opportunities.publicationStatus} = 'published'
    and ${opportunities.verificationStatus} = 'verified'
    and ${opportunities.deletedAt} is null
    and ${opportunities.revalidationDueAt} is not null
    and ${opportunities.revalidationDueAt} <= ${now}`;
  steps.push({
    name: 'opportunities.expired',
    affected: dryRun
      ? await countRows(db, opportunities, dueOpportunity)
      : (await expireDueOpportunities(db, { now, limit })).expired,
  });
  steps.push({
    name: 'opportunities.revalidation_due',
    affected: dryRun
      ? await countRows(db, opportunities, dueRevalidation)
      : (await markOverdueVerificationsStale(db, { now, limit })).invalidated,
  });
  steps.push({
    name: 'integration.proposals_expired',
    affected: dryRun
      ? await countRows(
          db,
          integrationProposedActions,
          and(
            eq(integrationProposedActions.status, 'pending'),
            lt(integrationProposedActions.expiresAt, now),
          )!,
        )
      : await expireProposedActions(db, now),
  });

  steps.push({
    name: 'integration.nonces_purged',
    affected: await purgeRows(
      db,
      integrationNonces,
      integrationNonces.id,
      lt(integrationNonces.expiresAt, now),
      limit,
      dryRun,
    ),
  });
  steps.push({
    name: 'integration.idempotency_purged',
    affected: await purgeRows(
      db,
      integrationIdempotency,
      integrationIdempotency.id,
      lt(integrationIdempotency.expiresAt, now),
      limit,
      dryRun,
    ),
  });
  steps.push({
    name: 'sessions.expired_purged',
    affected: await purgeRows(
      db,
      sessions,
      sessions.id,
      lte(sessions.expiresAt, now),
      limit,
      dryRun,
    ),
  });
  steps.push({
    name: 'identity.verification_codes_purged',
    affected: await purgeRows(
      db,
      emailVerificationTokens,
      emailVerificationTokens.id,
      lte(emailVerificationTokens.expiresAt, now),
      limit,
      dryRun,
    ),
  });
  steps.push({
    name: 'identity.reset_codes_purged',
    affected: await purgeRows(
      db,
      passwordResetTokens,
      passwordResetTokens.id,
      lte(passwordResetTokens.expiresAt, now),
      limit,
      dryRun,
    ),
  });
  steps.push({
    name: 'rate_limit.buckets_purged',
    affected: await purgeRows(
      db,
      rateLimitBuckets,
      rateLimitBuckets.key,
      lte(rateLimitBuckets.expiresAt, now),
      limit,
      dryRun,
    ),
  });

  // Security evidence is deleted on its own retention deadline, per category,
  // set when the event was recorded. Deleting the event cascades to its
  // processing row and its evidence links; a finding keeps its explanation and
  // loses only the pointer to a deleted event.
  steps.push({
    name: 'security.events_purged',
    affected: await purgeRows(
      db,
      securityEvents,
      securityEvents.id,
      lte(securityEvents.retainUntil, now),
      limit,
      dryRun,
    ),
  });

  const report: MaintenanceReport = { ranAt: now.toISOString(), dryRun, steps };

  if (!dryRun) {
    await recordAuditEvent(db, {
      actorType: 'system',
      action: 'maintenance.completed',
      entityType: 'system',
      metadata: {
        ranAt: report.ranAt,
        steps: Object.fromEntries(steps.map((step) => [step.name, step.affected])),
      },
    });
  }

  return report;
}
