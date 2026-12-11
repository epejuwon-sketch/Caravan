import { and, count, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  countries,
  fundingProviders,
  ingestionJobs,
  opportunitySources,
  sourceRetrievals,
  users,
} from '@/server/db/schema';
import type {
  ingestionJobStatus,
  sourceAccessMethod,
  sourceKind,
  verificationMethod,
  verificationStatus,
} from '@/server/db/schema/enums';

type IngestionJobStatus = (typeof ingestionJobStatus.enumValues)[number];
type SourceAccessMethod = (typeof sourceAccessMethod.enumValues)[number];
type SourceKind = (typeof sourceKind.enumValues)[number];
type VerificationMethod = (typeof verificationMethod.enumValues)[number];
type VerificationStatus = (typeof verificationStatus.enumValues)[number];
import { recordAuditEvent } from '@/modules/audit/audit';
import { authorizePlatform, type Actor } from '@/modules/identity/permissions';
import { redactErrorText } from '@/modules/ingestion/retrieval';
import { sourceInputSchema, sourceVerificationSchema, type SourceInput } from './validation';

/**
 * Source registry.
 *
 * A source is the provenance record behind every opportunity. Only staff with
 * `platform.sources.manage` may create, edit, verify or deactivate one, and a
 * source is never labelled official until a reviewer has verified it.
 */

export type SourceFailureCode =
  'validation' | 'forbidden' | 'not_found' | 'conflict' | 'unavailable';

export type SourceFailure = {
  ok: false;
  code: SourceFailureCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
};

export type SourceSummary = {
  id: string;
  name: string;
  kind: SourceKind;
  url: string;
  accessMethod: SourceAccessMethod;
  isOfficial: boolean;
  isActive: boolean;
  verificationStatus: VerificationStatus;
  providerName: string | null;
  countryCode: string | null;
  lastAttemptAt: Date | null;
  lastSuccessAt: Date | null;
  lastError: string | null;
  createdAt: Date;
};

export type SourceDetail = SourceSummary & {
  description: string | null;
  providerId: string | null;
  minIntervalMinutes: number;
  verifiedAt: Date | null;
  verifiedByName: string | null;
  lastErrorAt: Date | null;
  httpEtag: string | null;
  httpLastModified: string | null;
  updatedAt: Date;
};

export type SourceJobSummary = {
  id: string;
  status: IngestionJobStatus;
  trigger: 'manual' | 'scheduled';
  attempt: number;
  startedAt: Date | null;
  finishedAt: Date | null;
  recordsFound: number;
  recordsCreated: number;
  recordsDuplicate: number;
  recordsSkipped: number;
  error: string | null;
  createdAt: Date;
};

export type SourceRetrievalSummary = {
  id: string;
  outcome: 'succeeded' | 'not_modified' | 'failed' | 'blocked';
  httpStatus: number | null;
  contentType: string | null;
  bytes: number | null;
  durationMs: number | null;
  recordsFound: number;
  error: string | null;
  attemptedAt: Date;
};

function validationFailure(error: {
  issues: { path: PropertyKey[]; message: string }[];
}): SourceFailure {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
  }
  return {
    ok: false,
    code: 'validation',
    message: 'Check the highlighted fields.',
    fieldErrors,
  };
}

/** Form values arrive as strings; booleans are normalised before validation. */
export function normaliseSourceValues(values: Record<string, unknown>): Record<string, unknown> {
  const checkbox = (value: unknown): boolean =>
    value === true || value === 'on' || value === 'true';
  return {
    ...values,
    isActive: values.isActive === undefined ? true : checkbox(values.isActive),
    isOfficial: checkbox(values.isOfficial),
    providerId: values.providerId === '' ? undefined : values.providerId,
    countryCode:
      typeof values.countryCode === 'string' && values.countryCode.trim() !== ''
        ? values.countryCode.trim().toUpperCase()
        : undefined,
    minIntervalMinutes:
      values.minIntervalMinutes === '' || values.minIntervalMinutes === undefined
        ? 60
        : values.minIntervalMinutes,
  };
}

async function referenceIssues(
  db: AppDatabase,
  input: SourceInput,
): Promise<Record<string, string[]>> {
  const issues: Record<string, string[]> = {};

  if (input.providerId) {
    const [provider] = await db
      .select({ id: fundingProviders.id })
      .from(fundingProviders)
      .where(eq(fundingProviders.id, input.providerId))
      .limit(1);
    if (!provider) issues.providerId = ['Choose an existing funding provider.'];
  }

  if (input.countryCode) {
    const [country] = await db
      .select({ code: countries.code })
      .from(countries)
      .where(eq(countries.code, input.countryCode))
      .limit(1);
    if (!country) issues.countryCode = ['Choose a country from the reference list.'];
  }

  if (input.isOfficial && input.accessMethod === 'manual') {
    issues.isOfficial = [
      'An official source needs a retrieval method so its content can be checked.',
    ];
  }

  return issues;
}

export async function createSource(
  db: AppDatabase,
  input: { actor: Actor; values: Record<string, unknown>; now?: Date; ipHash?: string | null },
): Promise<{ ok: true; id: string } | SourceFailure> {
  authorizePlatform(input.actor, 'platform.sources.manage');

  const parsed = sourceInputSchema.safeParse(normaliseSourceValues(input.values));
  if (!parsed.success) return validationFailure(parsed.error);

  const issues = await referenceIssues(db, parsed.data);
  if (Object.keys(issues).length > 0) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: issues,
    };
  }

  if (parsed.data.isOfficial) {
    return {
      ok: false,
      code: 'validation',
      message: 'Verify the source before designating it official.',
      fieldErrors: { isOfficial: ['Record a verification before calling a source official.'] },
    };
  }

  const now = input.now ?? new Date();
  const [row] = await db
    .insert(opportunitySources)
    .values({
      name: parsed.data.name,
      providerId: parsed.data.providerId ?? null,
      kind: parsed.data.kind,
      url: parsed.data.url,
      description: parsed.data.description ?? null,
      countryCode: parsed.data.countryCode ?? null,
      accessMethod: parsed.data.accessMethod,
      isActive: parsed.data.isActive,
      minIntervalMinutes: parsed.data.minIntervalMinutes,
      createdByUserId: input.actor.userId,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: opportunitySources.id });

  if (!row) {
    return { ok: false, code: 'conflict', message: 'The source could not be created.' };
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'source.created',
    entityType: 'source',
    entityId: row.id,
    metadata: { kind: parsed.data.kind, accessMethod: parsed.data.accessMethod },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, id: row.id };
}

export async function updateSource(
  db: AppDatabase,
  input: {
    actor: Actor;
    sourceId: string;
    values: Record<string, unknown>;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true } | SourceFailure> {
  authorizePlatform(input.actor, 'platform.sources.manage');

  const existing = await getSourceRow(db, input.sourceId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That source does not exist.' };

  const parsed = sourceInputSchema.safeParse(normaliseSourceValues(input.values));
  if (!parsed.success) return validationFailure(parsed.error);

  const issues = await referenceIssues(db, parsed.data);
  if (Object.keys(issues).length > 0) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: issues,
    };
  }

  // An update that does not mention `isOfficial` keeps the stored designation,
  // so editing an unrelated field cannot silently strip it.
  const isOfficial = 'isOfficial' in input.values ? parsed.data.isOfficial : existing.isOfficial;

  if (isOfficial && existing.verificationStatus !== 'verified') {
    return {
      ok: false,
      code: 'validation',
      message: 'Verify the source before designating it official.',
      fieldErrors: { isOfficial: ['Record a verification before calling a source official.'] },
    };
  }

  // Changing where the source points invalidates the verification: the evidence
  // was about the old URL.
  const urlChanged = parsed.data.url !== existing.url;
  const now = input.now ?? new Date();

  await db
    .update(opportunitySources)
    .set({
      name: parsed.data.name,
      providerId: parsed.data.providerId ?? null,
      kind: parsed.data.kind,
      url: parsed.data.url,
      description: parsed.data.description ?? null,
      countryCode: parsed.data.countryCode ?? null,
      accessMethod: parsed.data.accessMethod,
      isActive: parsed.data.isActive,
      minIntervalMinutes: parsed.data.minIntervalMinutes,
      isOfficial,
      ...(urlChanged
        ? {
            verificationStatus: 'stale' as const,
            isOfficial: false,
            verifiedAt: null,
            verifiedByUserId: null,
            httpEtag: null,
            httpLastModified: null,
          }
        : {}),
      updatedAt: now,
    })
    .where(eq(opportunitySources.id, existing.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'source.updated',
    entityType: 'source',
    entityId: existing.id,
    metadata: {
      urlChanged,
      accessMethod: parsed.data.accessMethod,
      isActive: parsed.data.isActive,
      isOfficial: isOfficial && !urlChanged,
    },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

export async function verifySource(
  db: AppDatabase,
  input: {
    actor: Actor;
    sourceId: string;
    method: VerificationMethod;
    evidenceUrl?: string;
    notes?: string;
    designateOfficial?: boolean;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true } | SourceFailure> {
  authorizePlatform(input.actor, 'platform.sources.manage');

  const parsed = sourceVerificationSchema.safeParse({
    method: input.method,
    evidenceUrl: input.evidenceUrl,
    notes: input.notes,
  });
  if (!parsed.success) return validationFailure(parsed.error);

  const existing = await getSourceRow(db, input.sourceId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That source does not exist.' };

  const now = input.now ?? new Date();

  await db
    .update(opportunitySources)
    .set({
      verificationStatus: 'verified',
      verifiedAt: now,
      verifiedByUserId: input.actor.userId,
      // Official designation is only ever granted together with a verification.
      isOfficial: input.designateOfficial === true,
      updatedAt: now,
    })
    .where(eq(opportunitySources.id, existing.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'source.verified',
    entityType: 'source',
    entityId: existing.id,
    metadata: {
      method: parsed.data.method,
      evidenceUrl: parsed.data.evidenceUrl,
      official: input.designateOfficial === true,
    },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

export async function setSourceActive(
  db: AppDatabase,
  input: {
    actor: Actor;
    sourceId: string;
    isActive: boolean;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true } | SourceFailure> {
  authorizePlatform(input.actor, 'platform.sources.manage');

  const existing = await getSourceRow(db, input.sourceId);
  if (!existing) return { ok: false, code: 'not_found', message: 'That source does not exist.' };

  const now = input.now ?? new Date();
  await db
    .update(opportunitySources)
    .set({ isActive: input.isActive, updatedAt: now })
    .where(eq(opportunitySources.id, existing.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: input.isActive ? 'source.activated' : 'source.deactivated',
    entityType: 'source',
    entityId: existing.id,
    metadata: { isActive: input.isActive },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

async function getSourceRow(db: AppDatabase, sourceId: string) {
  const [row] = await db
    .select()
    .from(opportunitySources)
    .where(eq(opportunitySources.id, sourceId))
    .limit(1);
  return row ?? null;
}

export type SourceListFilters = {
  search?: string;
  active?: boolean;
  official?: boolean;
  verification?: VerificationStatus;
  accessMethod?: SourceAccessMethod;
};

export async function listSources(
  db: AppDatabase,
  input: { actor: Actor; filters?: SourceListFilters; limit?: number },
): Promise<SourceSummary[]> {
  authorizePlatform(input.actor, 'platform.sources.manage');

  const conditions: SQL[] = [];
  const filters = input.filters ?? {};

  if (filters.search) {
    const term = `%${filters.search.replace(/[%_\\]/g, (match) => `\\${match}`)}%`;
    const search = or(ilike(opportunitySources.name, term), ilike(opportunitySources.url, term));
    if (search) conditions.push(search);
  }
  if (filters.active !== undefined)
    conditions.push(eq(opportunitySources.isActive, filters.active));
  if (filters.official !== undefined) {
    conditions.push(eq(opportunitySources.isOfficial, filters.official));
  }
  if (filters.verification) {
    conditions.push(eq(opportunitySources.verificationStatus, filters.verification));
  }
  if (filters.accessMethod) {
    conditions.push(eq(opportunitySources.accessMethod, filters.accessMethod));
  }

  const rows = await db
    .select({
      id: opportunitySources.id,
      name: opportunitySources.name,
      kind: opportunitySources.kind,
      url: opportunitySources.url,
      accessMethod: opportunitySources.accessMethod,
      isOfficial: opportunitySources.isOfficial,
      isActive: opportunitySources.isActive,
      verificationStatus: opportunitySources.verificationStatus,
      providerName: fundingProviders.name,
      countryCode: opportunitySources.countryCode,
      lastAttemptAt: opportunitySources.lastAttemptAt,
      lastSuccessAt: opportunitySources.lastSuccessAt,
      lastError: opportunitySources.lastError,
      createdAt: opportunitySources.createdAt,
    })
    .from(opportunitySources)
    .leftJoin(fundingProviders, eq(fundingProviders.id, opportunitySources.providerId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(
      desc(opportunitySources.isOfficial),
      desc(opportunitySources.isActive),
      opportunitySources.name,
    )
    .limit(input.limit ?? 200);

  return rows;
}

export async function getSourceDetail(
  db: AppDatabase,
  input: { actor: Actor; sourceId: string },
): Promise<{
  source: SourceDetail;
  jobs: SourceJobSummary[];
  retrievals: SourceRetrievalSummary[];
} | null> {
  authorizePlatform(input.actor, 'platform.sources.manage');

  const [row] = await db
    .select({
      id: opportunitySources.id,
      name: opportunitySources.name,
      kind: opportunitySources.kind,
      url: opportunitySources.url,
      description: opportunitySources.description,
      providerId: opportunitySources.providerId,
      providerName: fundingProviders.name,
      countryCode: opportunitySources.countryCode,
      accessMethod: opportunitySources.accessMethod,
      isOfficial: opportunitySources.isOfficial,
      isActive: opportunitySources.isActive,
      verificationStatus: opportunitySources.verificationStatus,
      verifiedAt: opportunitySources.verifiedAt,
      verifiedByName: users.displayName,
      minIntervalMinutes: opportunitySources.minIntervalMinutes,
      lastAttemptAt: opportunitySources.lastAttemptAt,
      lastSuccessAt: opportunitySources.lastSuccessAt,
      lastError: opportunitySources.lastError,
      lastErrorAt: opportunitySources.lastErrorAt,
      httpEtag: opportunitySources.httpEtag,
      httpLastModified: opportunitySources.httpLastModified,
      createdAt: opportunitySources.createdAt,
      updatedAt: opportunitySources.updatedAt,
    })
    .from(opportunitySources)
    .leftJoin(fundingProviders, eq(fundingProviders.id, opportunitySources.providerId))
    .leftJoin(users, eq(users.id, opportunitySources.verifiedByUserId))
    .where(eq(opportunitySources.id, input.sourceId))
    .limit(1);

  if (!row) return null;

  const jobs = await db
    .select({
      id: ingestionJobs.id,
      status: ingestionJobs.status,
      trigger: ingestionJobs.trigger,
      attempt: ingestionJobs.attempt,
      startedAt: ingestionJobs.startedAt,
      finishedAt: ingestionJobs.finishedAt,
      recordsFound: ingestionJobs.recordsFound,
      recordsCreated: ingestionJobs.recordsCreated,
      recordsDuplicate: ingestionJobs.recordsDuplicate,
      recordsSkipped: ingestionJobs.recordsSkipped,
      error: ingestionJobs.error,
      createdAt: ingestionJobs.createdAt,
    })
    .from(ingestionJobs)
    .where(eq(ingestionJobs.sourceId, input.sourceId))
    .orderBy(desc(ingestionJobs.createdAt))
    .limit(10);

  const retrievals = await db
    .select({
      id: sourceRetrievals.id,
      outcome: sourceRetrievals.outcome,
      httpStatus: sourceRetrievals.httpStatus,
      contentType: sourceRetrievals.contentType,
      bytes: sourceRetrievals.bytes,
      durationMs: sourceRetrievals.durationMs,
      recordsFound: sourceRetrievals.recordsFound,
      error: sourceRetrievals.error,
      attemptedAt: sourceRetrievals.attemptedAt,
    })
    .from(sourceRetrievals)
    .where(eq(sourceRetrievals.sourceId, input.sourceId))
    .orderBy(desc(sourceRetrievals.attemptedAt))
    .limit(10);

  return { source: row, jobs, retrievals };
}

export async function listProviderOptions(
  db: AppDatabase,
): Promise<{ id: string; name: string; type: string }[]> {
  return db
    .select({ id: fundingProviders.id, name: fundingProviders.name, type: fundingProviders.type })
    .from(fundingProviders)
    .orderBy(fundingProviders.name)
    .limit(500);
}

/** Records a retrieval failure on the source without ever storing response bodies. */
export async function recordSourceFailure(
  db: AppDatabase,
  input: { sourceId: string; error: string; now?: Date },
): Promise<void> {
  const now = input.now ?? new Date();
  await db
    .update(opportunitySources)
    .set({
      lastAttemptAt: now,
      lastError: redactErrorText(input.error),
      lastErrorAt: now,
      updatedAt: now,
    })
    .where(eq(opportunitySources.id, input.sourceId));
}

export async function countSources(
  db: AppDatabase,
  input: { actor: Actor },
): Promise<{ total: number; official: number; active: number; failing: number }> {
  authorizePlatform(input.actor, 'platform.sources.manage');

  const [totals] = await db
    .select({
      total: count(),
      official: sql<number>`count(*) filter (where ${opportunitySources.isOfficial})`,
      active: sql<number>`count(*) filter (where ${opportunitySources.isActive})`,
      failing: sql<number>`count(*) filter (where ${opportunitySources.lastError} is not null)`,
    })
    .from(opportunitySources);

  return {
    total: Number(totals?.total ?? 0),
    official: Number(totals?.official ?? 0),
    active: Number(totals?.active ?? 0),
    failing: Number(totals?.failing ?? 0),
  };
}
