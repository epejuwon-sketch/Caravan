import { and, desc, eq, ilike, inArray, isNull, or, sql } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  fundingProviders,
  ingestionCandidates,
  ingestionJobs,
  opportunities,
  opportunitySources,
  sourceRetrievals,
} from '@/server/db/schema';
import type { ingestionJobStatus } from '@/server/db/schema/enums';

type IngestionJobStatus = (typeof ingestionJobStatus.enumValues)[number];
import { recordAuditEvent } from '@/modules/audit/audit';
import { authorizePlatform, type Actor } from '@/modules/identity/permissions';
import {
  DEFAULT_RETRIEVAL_LIMITS,
  redactErrorText,
  retrieveSource,
  type RetrievalLimits,
  type Transport,
} from './retrieval';
import type { LookupFn } from './url-safety';
import { extractRecords, MAX_RECORDS_PER_RUN, type ExtractedRecord } from './extract';
import { fingerprintFor, scoreDuplicates, type ExistingRecord } from './duplicates';
import { recordSourceFailure } from '@/modules/sources/service';

/**
 * Ingestion job execution.
 *
 * A job is one bounded retrieval of one source. It never publishes anything: it
 * writes review candidates and a retrieval record. Execution is bounded by a
 * request budget, a record cap and a retry policy, and it is designed to be
 * called from an admin action or a CLI run rather than a long-lived worker.
 */

export type IngestionFailureCode =
  'validation' | 'forbidden' | 'not_found' | 'conflict' | 'rate_limited' | 'unavailable';

export type IngestionFailure = {
  ok: false;
  code: IngestionFailureCode;
  message: string;
  retryAfter?: Date;
};

export type JobRunOptions = {
  transport?: Transport;
  lookup?: LookupFn;
  limits?: Partial<RetrievalLimits>;
  now?: Date;
  /** Hard cap on how many records one run may queue, regardless of the feed size. */
  maxRecords?: number;
};

export type JobRunSummary = {
  jobId: string;
  status: IngestionJobStatus;
  outcome: 'succeeded' | 'not_modified' | 'failed' | 'blocked' | 'skipped';
  recordsFound: number;
  recordsCreated: number;
  recordsDuplicate: number;
  recordsSkipped: number;
  error?: string;
};

/** Reads the source row a job needs without leaking a driver-specific type. */
async function loadSource(db: AppDatabase, sourceId: string) {
  const [row] = await db
    .select()
    .from(opportunitySources)
    .where(eq(opportunitySources.id, sourceId))
    .limit(1);
  return row ?? null;
}

async function loadJob(db: AppDatabase, jobId: string) {
  const [row] = await db.select().from(ingestionJobs).where(eq(ingestionJobs.id, jobId)).limit(1);
  return row ?? null;
}

/** True when the source is inside its configured minimum interval. */
export function nextEligibleAt(
  lastAttemptAt: Date | null,
  minIntervalMinutes: number,
  now: Date,
): Date | null {
  if (!lastAttemptAt) return null;
  const earliest = new Date(lastAttemptAt.getTime() + minIntervalMinutes * 60_000);
  return earliest.getTime() > now.getTime() ? earliest : null;
}

export async function enqueueJob(
  db: AppDatabase,
  input: {
    actor: Actor;
    sourceId: string;
    trigger?: 'manual' | 'scheduled';
    /** Staff can override the interval explicitly; the override is audited. */
    ignoreInterval?: boolean;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; jobId: string } | IngestionFailure> {
  authorizePlatform(input.actor, 'platform.ingestion.run');

  const source = await loadSource(db, input.sourceId);
  if (!source) return { ok: false, code: 'not_found', message: 'That source does not exist.' };

  if (!source.isActive) {
    return { ok: false, code: 'conflict', message: 'This source is inactive, so it is not run.' };
  }

  if (source.accessMethod === 'manual') {
    return {
      ok: false,
      code: 'conflict',
      message: 'This source is registered for manual entry and cannot be retrieved automatically.',
    };
  }

  const now = input.now ?? new Date();
  const earliest = nextEligibleAt(source.lastAttemptAt, source.minIntervalMinutes, now);
  if (earliest && !input.ignoreInterval) {
    return {
      ok: false,
      code: 'rate_limited',
      message: `This source ran recently. The next automatic run is allowed from ${earliest.toISOString()}.`,
      retryAfter: earliest,
    };
  }

  const [active] = await db
    .select({ id: ingestionJobs.id })
    .from(ingestionJobs)
    .where(
      and(
        eq(ingestionJobs.sourceId, source.id),
        inArray(ingestionJobs.status, ['queued', 'running']),
      ),
    )
    .limit(1);

  if (active) {
    return {
      ok: false,
      code: 'conflict',
      message: 'A run for this source is already queued or running.',
    };
  }

  try {
    const [row] = await db
      .insert(ingestionJobs)
      .values({
        sourceId: source.id,
        status: 'queued',
        trigger: input.trigger ?? 'manual',
        requestedByUserId: input.actor.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: ingestionJobs.id });

    if (!row) {
      return { ok: false, code: 'conflict', message: 'The job could not be queued.' };
    }

    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'ingestion.job_queued',
      entityType: 'ingestion_job',
      entityId: row.id,
      metadata: {
        sourceId: source.id,
        trigger: input.trigger ?? 'manual',
        ignoredInterval: input.ignoreInterval === true,
      },
      ipHash: input.ipHash ?? null,
    });

    return { ok: true, jobId: row.id };
  } catch (error) {
    // The partial unique index is the real guard; the pre-check only gives a
    // better message when two requests race.
    if (String(error).includes('ingestion_jobs_active_source_key')) {
      return {
        ok: false,
        code: 'conflict',
        message: 'A run for this source is already queued or running.',
      };
    }
    throw error;
  }
}

/**
 * Runs one queued job to completion. Returns the recorded outcome instead of
 * throwing, so callers can report what actually happened.
 */
export async function runJob(
  db: AppDatabase,
  input: { actor: Actor; jobId: string; options?: JobRunOptions; ipHash?: string | null },
): Promise<JobRunSummary | IngestionFailure> {
  authorizePlatform(input.actor, 'platform.ingestion.run');

  const options = input.options ?? {};
  const now = options.now ?? new Date();

  const claimed = await db
    .update(ingestionJobs)
    .set({ status: 'running', startedAt: now, updatedAt: now })
    .where(and(eq(ingestionJobs.id, input.jobId), eq(ingestionJobs.status, 'queued')))
    .returning({
      id: ingestionJobs.id,
      sourceId: ingestionJobs.sourceId,
      attempt: ingestionJobs.attempt,
    });

  const job = claimed[0];
  if (!job) {
    const existing = await loadJob(db, input.jobId);
    if (!existing) return { ok: false, code: 'not_found', message: 'That job does not exist.' };
    return {
      ok: false,
      code: 'conflict',
      message: `The job is ${existing.status} and cannot be started again.`,
    };
  }

  const source = await loadSource(db, job.sourceId);
  if (!source) {
    return finishFailure(db, job.id, 'The source no longer exists.', now);
  }

  const limits: RetrievalLimits = { ...DEFAULT_RETRIEVAL_LIMITS, ...options.limits };

  const retrieval = await retrieveSource(source.url, {
    transport: options.transport,
    lookup: options.lookup,
    limits,
    etag: source.httpEtag,
    lastModified: source.httpLastModified,
  });

  const [retrievalRow] = await db
    .insert(sourceRetrievals)
    .values({
      sourceId: source.id,
      jobId: job.id,
      outcome: retrieval.outcome,
      httpStatus: retrieval.status ?? null,
      contentType: retrieval.contentType ?? null,
      bytes: retrieval.bytes ?? null,
      durationMs: retrieval.durationMs,
      recordsFound: 0,
      error: retrieval.error ? redactErrorText(retrieval.error) : null,
      attemptedAt: now,
      createdAt: now,
    })
    .returning({ id: sourceRetrievals.id });

  if (retrieval.outcome === 'blocked' || retrieval.outcome === 'failed') {
    await recordSourceFailure(db, {
      sourceId: source.id,
      error: retrieval.error ?? 'The retrieval failed.',
      now,
    });

    await db
      .update(ingestionJobs)
      .set({
        status: 'failed',
        finishedAt: now,
        error: redactErrorText(retrieval.error ?? 'The retrieval failed.'),
        updatedAt: now,
      })
      .where(eq(ingestionJobs.id, job.id));

    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'ingestion.job_failed',
      entityType: 'ingestion_job',
      entityId: job.id,
      metadata: { sourceId: source.id, outcome: retrieval.outcome },
      ipHash: input.ipHash ?? null,
    });

    return {
      jobId: job.id,
      status: 'failed',
      outcome: retrieval.outcome,
      recordsFound: 0,
      recordsCreated: 0,
      recordsDuplicate: 0,
      recordsSkipped: 0,
      error: retrieval.error,
    };
  }

  if (retrieval.outcome === 'not_modified') {
    await db
      .update(opportunitySources)
      .set({
        lastAttemptAt: now,
        lastCheckedAt: now,
        lastSuccessAt: now,
        lastError: null,
        updatedAt: now,
      })
      .where(eq(opportunitySources.id, source.id));

    await db
      .update(ingestionJobs)
      .set({ status: 'completed', finishedAt: now, updatedAt: now })
      .where(eq(ingestionJobs.id, job.id));

    return {
      jobId: job.id,
      status: 'completed',
      outcome: 'not_modified',
      recordsFound: 0,
      recordsCreated: 0,
      recordsDuplicate: 0,
      recordsSkipped: 0,
    };
  }

  const extraction = extractRecords(source.accessMethod, retrieval.body ?? '', source.url);
  const cap = Math.min(options.maxRecords ?? MAX_RECORDS_PER_RUN, MAX_RECORDS_PER_RUN);
  const usable = extraction.records.slice(0, cap);

  const counts = await queueCandidates(db, {
    sourceId: source.id,
    providerId: source.providerId,
    jobId: job.id,
    records: usable,
    now,
  });

  await db
    .update(opportunitySources)
    .set({
      lastAttemptAt: now,
      lastCheckedAt: now,
      lastSuccessAt: now,
      lastError: null,
      lastErrorAt: null,
      httpEtag: retrieval.etag ?? source.httpEtag,
      httpLastModified: retrieval.lastModified ?? source.httpLastModified,
      updatedAt: now,
    })
    .where(eq(opportunitySources.id, source.id));

  if (retrievalRow) {
    await db
      .update(sourceRetrievals)
      .set({ recordsFound: extraction.records.length })
      .where(eq(sourceRetrievals.id, retrievalRow.id));
  }

  const skipped = extraction.skipped.length + counts.skipped;
  // A run that retrieved the source but could not use every record is partial,
  // not a failure: the usable records still reached the review queue.
  const status: IngestionJobStatus = skipped > 0 ? 'partially_completed' : 'completed';

  await db
    .update(ingestionJobs)
    .set({
      status,
      finishedAt: now,
      recordsFound: extraction.records.length,
      recordsCreated: counts.created,
      recordsDuplicate: counts.duplicate,
      recordsSkipped: skipped,
      updatedAt: now,
    })
    .where(eq(ingestionJobs.id, job.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'ingestion.job_completed',
    entityType: 'ingestion_job',
    entityId: job.id,
    metadata: {
      sourceId: source.id,
      recordsFound: extraction.records.length,
      created: counts.created,
      duplicates: counts.duplicate,
      skipped,
      truncated: extraction.truncated,
    },
    ipHash: input.ipHash ?? null,
  });

  return {
    jobId: job.id,
    status,
    outcome: 'succeeded',
    recordsFound: extraction.records.length,
    recordsCreated: counts.created,
    recordsDuplicate: counts.duplicate,
    recordsSkipped: skipped,
  };
}

async function finishFailure(
  db: AppDatabase,
  jobId: string,
  message: string,
  now: Date,
): Promise<IngestionFailure> {
  await db
    .update(ingestionJobs)
    .set({ status: 'failed', finishedAt: now, error: message, updatedAt: now })
    .where(eq(ingestionJobs.id, jobId));
  return { ok: false, code: 'not_found', message };
}

type QueueCounts = { created: number; duplicate: number; skipped: number };

/**
 * Writes review candidates and annotates likely duplicates. Records that are
 * already pending for this source are skipped instead of queued twice.
 */
async function queueCandidates(
  db: AppDatabase,
  input: {
    sourceId: string;
    providerId: string | null;
    jobId: string;
    records: readonly ExtractedRecord[];
    now: Date;
  },
): Promise<QueueCounts> {
  const counts: QueueCounts = { created: 0, duplicate: 0, skipped: 0 };
  if (input.records.length === 0) return counts;

  const existing = await loadExistingForMatching(db, input.records);
  const fingerprints = input.records.map((record) =>
    fingerprintFor({
      title: record.title,
      sourceUrl: record.sourceUrl,
      externalId: record.externalId,
    }),
  );

  const pending = await db
    .select({ fingerprint: ingestionCandidates.fingerprint })
    .from(ingestionCandidates)
    .where(
      and(
        eq(ingestionCandidates.sourceId, input.sourceId),
        eq(ingestionCandidates.status, 'pending_review'),
        inArray(ingestionCandidates.fingerprint, fingerprints),
      ),
    );
  const pendingSet = new Set(pending.map((row) => row.fingerprint));

  for (const [index, record] of input.records.entries()) {
    const fingerprint = fingerprints[index];
    if (!fingerprint || pendingSet.has(fingerprint)) {
      counts.skipped += 1;
      continue;
    }

    const matches = scoreDuplicates(
      { title: record.title, sourceUrl: record.sourceUrl, providerName: record.providerName },
      existing,
    );
    const best = matches[0];

    const inserted = await db
      .insert(ingestionCandidates)
      .values({
        jobId: input.jobId,
        sourceId: input.sourceId,
        providerId: input.providerId,
        title: record.title,
        sourceUrl: record.sourceUrl,
        externalId: record.externalId ?? null,
        providerName: record.providerName ?? null,
        fundingTypeGuess: record.fundingType ?? null,
        currencyCode: record.currencyCode ?? null,
        amountText: record.amountText ?? null,
        deadlineText: record.deadlineText ?? null,
        extracted: record.extracted,
        missingFields: record.missingFields,
        confidence: record.confidence,
        fingerprint,
        duplicateOfOpportunityId: best?.opportunityId ?? null,
        duplicateStrength: best?.strength ?? null,
        status: 'pending_review',
        createdAt: input.now,
        updatedAt: input.now,
      })
      .onConflictDoNothing()
      .returning({ id: ingestionCandidates.id });

    if (inserted.length === 0) {
      counts.skipped += 1;
      continue;
    }

    pendingSet.add(fingerprint);
    counts.created += 1;
    if (best) counts.duplicate += 1;
  }

  return counts;
}

/**
 * Narrows the comparison set in SQL, then scores precisely in memory. The
 * prefilter is a hint; `scoreDuplicates` decides.
 */
async function loadExistingForMatching(
  db: AppDatabase,
  records: readonly ExtractedRecord[],
): Promise<ExistingRecord[]> {
  const urls = records.map((record) => record.sourceUrl).slice(0, 50);
  const words = records
    .map((record) => record.title.split(/\s+/).find((word) => word.length >= 5))
    .filter((word): word is string => Boolean(word))
    .slice(0, 10);

  const conditions = [
    ...(urls.length > 0 ? [inArray(opportunities.officialUrl, urls)] : []),
    ...words.map((word) => ilike(opportunities.title, `%${word.replace(/[%_\\]/g, '\\$&')}%`)),
  ];

  const rows = await db
    .select({
      id: opportunities.id,
      title: opportunities.title,
      officialUrl: opportunities.officialUrl,
      providerName: fundingProviders.name,
    })
    .from(opportunities)
    .leftJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
    .where(
      and(isNull(opportunities.deletedAt), conditions.length > 0 ? or(...conditions) : undefined),
    )
    .orderBy(desc(opportunities.updatedAt))
    .limit(50);

  return rows;
}

/** Queues and runs a source in one call, for the "Run now" admin action. */
export async function runSourceNow(
  db: AppDatabase,
  input: {
    actor: Actor;
    sourceId: string;
    options?: JobRunOptions;
    ignoreInterval?: boolean;
    ipHash?: string | null;
  },
): Promise<JobRunSummary | IngestionFailure> {
  const enqueued = await enqueueJob(db, {
    actor: input.actor,
    sourceId: input.sourceId,
    trigger: 'manual',
    ignoreInterval: input.ignoreInterval,
    now: input.options?.now,
    ipHash: input.ipHash,
  });

  if (!enqueued.ok) return enqueued;

  return runJob(db, {
    actor: input.actor,
    jobId: enqueued.jobId,
    options: input.options,
    ipHash: input.ipHash,
  });
}

export async function cancelJob(
  db: AppDatabase,
  input: { actor: Actor; jobId: string; now?: Date; ipHash?: string | null },
): Promise<{ ok: true } | IngestionFailure> {
  authorizePlatform(input.actor, 'platform.ingestion.run');

  const now = input.now ?? new Date();
  const cancelled = await db
    .update(ingestionJobs)
    .set({ status: 'cancelled', finishedAt: now, updatedAt: now })
    .where(and(eq(ingestionJobs.id, input.jobId), eq(ingestionJobs.status, 'queued')))
    .returning({ id: ingestionJobs.id });

  if (cancelled.length === 0) {
    return {
      ok: false,
      code: 'conflict',
      message: 'Only a queued job can be cancelled. A running job finishes its bounded run.',
    };
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'ingestion.job_cancelled',
    entityType: 'ingestion_job',
    entityId: input.jobId,
    metadata: {},
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

export type DueSource = {
  id: string;
  name: string;
  url: string;
  accessMethod: string;
  lastAttemptAt: Date | null;
  minIntervalMinutes: number;
};

/** Sources that are active, retrievable and outside their interval. */
export async function listDueSources(
  db: AppDatabase,
  input: { now?: Date; limit?: number },
): Promise<DueSource[]> {
  const now = input.now ?? new Date();
  const rows = await db
    .select({
      id: opportunitySources.id,
      name: opportunitySources.name,
      url: opportunitySources.url,
      accessMethod: opportunitySources.accessMethod,
      lastAttemptAt: opportunitySources.lastAttemptAt,
      minIntervalMinutes: opportunitySources.minIntervalMinutes,
    })
    .from(opportunitySources)
    .where(
      and(
        eq(opportunitySources.isActive, true),
        inArray(opportunitySources.accessMethod, [
          'http_page',
          'json_feed',
          'rss_feed',
          'official_api',
        ]),
        or(
          isNull(opportunitySources.lastAttemptAt),
          sql`${opportunitySources.lastAttemptAt} + make_interval(mins => ${opportunitySources.minIntervalMinutes}) <= ${now}`,
        ),
      ),
    )
    .orderBy(opportunitySources.lastAttemptAt)
    .limit(input.limit ?? 25);

  return rows;
}
