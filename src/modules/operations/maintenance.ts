import { and, count, eq, inArray, lt, lte, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { recordAuditEvent } from '@/modules/audit/audit';
import { deliverReadyAlerts, escalateDueAlerts } from '@/modules/olaji/alert-workflow';
import {
  DELIVERY_POLICY,
  recoverStaleClaims,
  sendDueDeliveries,
} from '@/modules/olaji/channels/delivery';
import { runAnomalyEvaluation } from '@/modules/olaji/anomalies';
import {
  countOpenRecoveryTasks,
  countOverdueContainments,
} from '@/modules/olaji/response/containment';
import { processResponseQueue } from '@/modules/olaji/response/queue';
import { ensureSlaClock, listCasesWithoutClock } from '@/modules/olaji/sla/clock';
import { processSlaEscalations } from '@/modules/olaji/sla/escalation';
import { runCorrelationPass } from '@/modules/olaji/correlation';
import { expireProposedActions } from '@/modules/integration/proposed-actions';
import { retrySalesEnquiryNotifications } from '@/modules/billing/enquiries';
import { rolloverUsagePeriods } from '@/modules/billing/usage';
import {
  expireDueOpportunities,
  markOverdueVerificationsStale,
} from '@/modules/opportunities/admin-service';
import {
  emailVerificationTokens,
  opportunities,
  passwordResetTokens,
  rateLimitBuckets,
  salesEnquiries,
  securityAlerts,
  securityDeliveries,
  securityEvents,
  sessions,
  usageCounters,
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
export type MaintenanceStep = {
  name: string;
  affected: number;
  /** Set when the step threw. Later steps still run. */
  failed?: boolean;
  error?: string;
};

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

/** How long a suppressed alert is kept before the purge step removes it. */
const SUPPRESSED_ALERT_RETENTION_DAYS = 365;
const DELIVERY_RETENTION_DAYS = DELIVERY_POLICY.retentionDays;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Runs one step in isolation. A failing step records its error and the run
 * continues, because one broken cleanup must not stop the retention deadline
 * for everything else.
 */
async function step(name: string, run: () => Promise<number>): Promise<MaintenanceStep> {
  try {
    return { name, affected: await run() };
  } catch (error) {
    return { name, affected: 0, failed: true, error: errorMessage(error).slice(0, 300) };
  }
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
  const suppressedBefore = new Date(
    now.getTime() - SUPPRESSED_ALERT_RETENTION_DAYS * 24 * 60 * 60 * 1000,
  );

  steps.push(
    await step('opportunities.expired', async () =>
      dryRun
        ? countRows(db, opportunities, dueOpportunity)
        : (await expireDueOpportunities(db, { now, limit })).expired,
    ),
  );
  steps.push(
    await step('opportunities.revalidation_due', async () =>
      dryRun
        ? countRows(db, opportunities, dueRevalidation)
        : (await markOverdueVerificationsStale(db, { now, limit })).invalidated,
    ),
  );
  steps.push(
    await step('integration.proposals_expired', async () =>
      dryRun
        ? countRows(
            db,
            integrationProposedActions,
            and(
              eq(integrationProposedActions.status, 'pending'),
              lt(integrationProposedActions.expiresAt, now),
            )!,
          )
        : await expireProposedActions(db, now),
    ),
  );
  steps.push(
    await step('integration.nonces_purged', () =>
      purgeRows(
        db,
        integrationNonces,
        integrationNonces.id,
        lt(integrationNonces.expiresAt, now),
        limit,
        dryRun,
      ),
    ),
  );
  steps.push(
    await step('integration.idempotency_purged', () =>
      purgeRows(
        db,
        integrationIdempotency,
        integrationIdempotency.id,
        lt(integrationIdempotency.expiresAt, now),
        limit,
        dryRun,
      ),
    ),
  );
  steps.push(
    await step('sessions.expired_purged', () =>
      purgeRows(db, sessions, sessions.id, lte(sessions.expiresAt, now), limit, dryRun),
    ),
  );
  steps.push(
    await step('identity.verification_codes_purged', () =>
      purgeRows(
        db,
        emailVerificationTokens,
        emailVerificationTokens.id,
        lte(emailVerificationTokens.expiresAt, now),
        limit,
        dryRun,
      ),
    ),
  );
  steps.push(
    await step('identity.reset_codes_purged', () =>
      purgeRows(
        db,
        passwordResetTokens,
        passwordResetTokens.id,
        lte(passwordResetTokens.expiresAt, now),
        limit,
        dryRun,
      ),
    ),
  );
  // Metered usage periods are closed once they end, with the counter's final
  // figure reconciled against its event log. Each period commits on its own, so
  // an interrupted run resumes exactly where it stopped.
  steps.push(
    await step('billing.usage_periods_closed', async () => {
      if (dryRun) {
        const [row] = await db
          .select({ total: count() })
          .from(usageCounters)
          .where(lte(usageCounters.periodEnd, now));
        return Number(row?.total ?? 0);
      }
      const rolled = await rolloverUsagePeriods(db, { now, limit });
      return rolled.closed;
    }),
  );

  // An enquiry is stored before staff are told about it, so a crash in between
  // would leave one nobody saw. The enquiry row is the record of intent; this
  // re-attempts the notification for any enquiry still without one. The insert
  // is unique per (person, enquiry), so an overlapping run writes nothing twice.
  steps.push(
    await step('sales.enquiry_notifications_retried', async () => {
      if (dryRun) {
        return countRows(
          db,
          salesEnquiries,
          sql`${salesEnquiries.createdAt} <= ${new Date(now.getTime() - 15 * 60 * 1000)}
            and not exists (
              select 1 from notifications
              where notifications.entity_type = 'sales_enquiry'
                and notifications.entity_id = ${salesEnquiries.id}
                and notifications.type = 'sales.enquiry_received'
            )`,
        );
      }
      const retried = await retrySalesEnquiryNotifications(db, { now, limit });
      return retried.notified;
    }),
  );

  steps.push(
    await step('rate_limit.buckets_purged', () =>
      purgeRows(
        db,
        rateLimitBuckets,
        rateLimitBuckets.key,
        lte(rateLimitBuckets.expiresAt, now),
        limit,
        dryRun,
      ),
    ),
  );

  // Security evidence is deleted on its own retention deadline, per category,
  // set when the event was recorded. Deleting the event cascades to its
  // processing row and its evidence links; a finding keeps its explanation and
  // loses only the pointer to a deleted event.
  steps.push(
    await step('security.events_purged', () =>
      purgeRows(
        db,
        securityEvents,
        securityEvents.id,
        lte(securityEvents.retainUntil, now),
        limit,
        dryRun,
      ),
    ),
  );

  // Alerts are delivered here as well as from the queue button, so an alert
  // whose first delivery failed is retried without anyone pressing anything.
  // Both paths are bounded and the claim is conditional, so they cannot deliver
  // the same alert twice.
  steps.push(
    await step('security.alerts_delivered', async () => {
      if (dryRun) {
        return countRows(
          db,
          securityAlerts,
          and(
            inArray(securityAlerts.state, ['ready', 'delivery_failed']),
            lt(securityAlerts.deliveryAttempts, 5),
          )!,
        );
      }
      return (await deliverReadyAlerts(db, { now, limit })).delivered;
    }),
  );

  // Escalation is time-based and happens at most once per alert, so a repeated
  // run over the same rows changes nothing.
  steps.push(
    await step('security.alerts_escalated', async () => {
      const report = await escalateDueAlerts(db, { now, limit, dryRun });
      return report.escalated;
    }),
  );

  // Outbound messages. Each row is claimed conditionally, so this step and a
  // manual press cannot both send one message, and a provider failure marks only
  // its own row. A channel that is not verified is skipped, not faked.
  steps.push(
    await step('security.deliveries_sent', async () => {
      if (dryRun) {
        return countRows(
          db,
          securityDeliveries,
          and(
            inArray(securityDeliveries.state, ['queued', 'failed']),
            lt(securityDeliveries.attempts, DELIVERY_POLICY.maxAttempts),
          )!,
        );
      }
      const report = await sendDueDeliveries(db, { now, limit });
      return report.accepted + report.dead;
    }),
  );

  // A worker that died mid-send leaves a `claimed` row behind. Returning it to
  // the queue is what makes an interrupted run recoverable.
  steps.push(
    await step('security.deliveries_recovered', async () => {
      if (dryRun) {
        return countRows(
          db,
          securityDeliveries,
          and(
            eq(securityDeliveries.state, 'claimed'),
            lt(
              securityDeliveries.updatedAt,
              new Date(now.getTime() - DELIVERY_POLICY.claimTimeoutMinutes * 60 * 1000),
            ),
          )!,
        );
      }
      const report = await recoverStaleClaims(db, { now });
      return report.requeued + report.dead;
    }),
  );

  // Delivery history is kept for a bounded period; the alert and its audit
  // trail survive, so the record of the alert is never lost with the message.
  steps.push(
    await step('security.deliveries_purged', () =>
      purgeRows(
        db,
        securityDeliveries,
        securityDeliveries.id,
        and(
          inArray(securityDeliveries.state, ['delivered', 'dead', 'cancelled', 'skipped']),
          lte(
            securityDeliveries.updatedAt,
            new Date(now.getTime() - DELIVERY_RETENTION_DAYS * 24 * 60 * 60 * 1000),
          ),
        )!,
        limit,
        dryRun,
      ),
    ),
  );

  // Baseline comparison is deterministic over stored rows, so repeating it
  // changes nothing; it is bounded per rule and skips subjects whose history is
  // too thin to compare. Running it here means a quiet platform still notices a
  // deviation without anyone pressing the queue button.
  steps.push(
    await step('security.anomalies_evaluated', async () => {
      if (dryRun) return 0;
      return (await runAnomalyEvaluation(db, { now, subjectLimit: limit })).findingsCreated;
    }),
  );

  // Only suppressed alerts age out: they are the one state where nobody is
  // expected to act, and the audit trail still records that they existed.
  steps.push(
    await step('security.alerts_purged', () =>
      purgeRows(
        db,
        securityAlerts,
        securityAlerts.id,
        and(
          eq(securityAlerts.state, 'suppressed'),
          lte(securityAlerts.updatedAt, suppressedBefore),
        )!,
        limit,
        dryRun,
      ),
    ),
  );

  // Controlled security responses. Approved proposals whose action the runner
  // may take are executed here, because an approval with nobody watching the
  // clock would otherwise sit until somebody noticed. Every step is bounded and
  // idempotent, and a proposal that fails is recorded as failed rather than
  // retried in a loop.
  steps.push(
    await step('security.responses_processed', async () => {
      const report = await processResponseQueue(db, { now, limit, dryRun });
      if (dryRun) {
        return report.expired + report.executed + report.containmentsSettled;
      }
      return (
        report.expired +
        report.executed +
        report.claimsRecovered +
        report.claimsCompleted +
        report.containmentsSettled
      );
    }),
  );

  // Containment deadlines that have passed and still have no restoration task
  // are the one place where a restriction could quietly outlive its window.
  steps.push(
    await step('security.responses_containment_checked', async () => {
      const [overdue, openTasks] = await Promise.all([
        countOverdueContainments(db, now),
        countOpenRecoveryTasks(db),
      ]);
      if (overdue > 0) {
        // Reported as a count, not an error: the runner cannot resume a
        // principal without an authorised person, and saying so is the point.
        return overdue;
      }
      return openTasks;
    }),
  );

  // Cross-case correlation. Bounded: a fixed number of open cases per pass, each
  // with its own bounded query. Suggestions are inert until a person confirms
  // them, so a pass that finds nothing changes nothing.
  steps.push(
    await step('security.correlations_suggested', async () => {
      const report = await runCorrelationPass(db, { now, limit, dryRun });
      return report.inserted;
    }),
  );

  // SLA backfill: a case that predates this milestone has no clock, and a case
  // with no clock has no deadline. Reconstructed from the case's own opened_at.
  steps.push(
    await step('security.sla_clocks_backfilled', async () => {
      if (dryRun) {
        const pending = await listCasesWithoutClock(db, { limit });
        return pending.length;
      }
      const pending = await listCasesWithoutClock(db, { limit });
      let created = 0;
      for (const row of pending) {
        if (await ensureSlaClock(db, { caseId: row.id, now })) created += 1;
      }
      return created;
    }),
  );

  // SLA evaluation and escalation. Idempotent per (clock, kind, target): a
  // breach that has already been raised is not raised again.
  steps.push(
    await step('security.sla_escalations_raised', async () => {
      const report = await processSlaEscalations(db, { now, limit, dryRun });
      return report.raised;
    }),
  );

  const report: MaintenanceReport = { ranAt: now.toISOString(), dryRun, steps };

  if (!dryRun) {
    await recordAuditEvent(db, {
      actorType: 'system',
      action: 'maintenance.completed',
      entityType: 'system',
      metadata: {
        ranAt: report.ranAt,
        steps: Object.fromEntries(steps.map((entry) => [entry.name, entry.affected])),
        failedSteps: steps.filter((entry) => entry.failed).map((entry) => entry.name),
      },
    });
  }

  return report;
}
