import { and, desc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  fundingProviders,
  ingestionCandidates,
  opportunities,
  opportunitySources,
  sourceRetrievals,
} from '@/server/db/schema';
import type { ingestionCandidateStatus } from '@/server/db/schema/enums';
import { recordAuditEvent } from '@/modules/audit/audit';
import { authorizePlatform, type Actor } from '@/modules/identity/permissions';
import { createOpportunityDraft } from '@/modules/opportunities/admin-service';
import { recordOpportunityRevision } from '@/modules/opportunities/revisions';
import { wallClockToUtc } from '@/lib/datetime';
import { candidateReviewSchema, type CandidateReviewInput } from '@/modules/sources/validation';
import { scoreDuplicates, type DuplicateMatch } from './duplicates';

type CandidateStatus = (typeof ingestionCandidateStatus.enumValues)[number];

/**
 * Review of discovered records.
 *
 * A candidate is never public. Promoting one creates an ordinary opportunity
 * *draft* through the existing opportunity service, so the record inherits the
 * same lifecycle, verification requirement and audit trail as any other draft.
 */

export type ReviewFailureCode = 'validation' | 'forbidden' | 'not_found' | 'conflict' | 'blocked';

export type ReviewFailure = {
  ok: false;
  code: ReviewFailureCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
};

export type CandidateSummary = {
  id: string;
  title: string;
  sourceUrl: string;
  sourceName: string | null;
  sourceCountryCode: string | null;
  providerName: string | null;
  fundingTypeGuess: string | null;
  currencyCode: string | null;
  amountText: string | null;
  deadlineText: string | null;
  confidence: string;
  status: CandidateStatus;
  missingFields: string[];
  duplicateOfOpportunityId: string | null;
  duplicateStrength: string | null;
  duplicateTitle: string | null;
  promotedOpportunityId: string | null;
  createdAt: Date;
};

export type CandidateDetail = CandidateSummary & {
  extracted: Record<string, unknown>;
  externalId: string | null;
  sourceId: string | null;
  providerId: string | null;
  reviewNotes: string | null;
  reviewedAt: Date | null;
  matches: DuplicateMatch[];
  matchTitles: Record<string, string>;
};

export type FailedRetrievalSummary = {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceUrl: string;
  outcome: string;
  httpStatus: number | null;
  error: string | null;
  attemptedAt: Date;
};

/** Slugs are derived from the title; the opportunity service makes them unique. */
export function slugifyTitle(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90)
    .replace(/-+$/g, '');
  return slug.length >= 3 ? slug : 'opportunity';
}

export async function listCandidates(
  db: AppDatabase,
  input: {
    actor: Actor;
    status?: CandidateStatus;
    sourceId?: string;
    duplicatesOnly?: boolean;
    limit?: number;
  },
): Promise<CandidateSummary[]> {
  authorizePlatform(input.actor, 'platform.ingestion.review');

  const conditions = [];
  if (input.status) conditions.push(eq(ingestionCandidates.status, input.status));
  if (input.sourceId) conditions.push(eq(ingestionCandidates.sourceId, input.sourceId));
  if (input.duplicatesOnly)
    conditions.push(isNotNull(ingestionCandidates.duplicateOfOpportunityId));

  const rows = await db
    .select({
      id: ingestionCandidates.id,
      title: ingestionCandidates.title,
      sourceUrl: ingestionCandidates.sourceUrl,
      sourceName: opportunitySources.name,
      sourceCountryCode: opportunitySources.countryCode,
      providerName: ingestionCandidates.providerName,
      fundingTypeGuess: ingestionCandidates.fundingTypeGuess,
      currencyCode: ingestionCandidates.currencyCode,
      amountText: ingestionCandidates.amountText,
      deadlineText: ingestionCandidates.deadlineText,
      confidence: ingestionCandidates.confidence,
      status: ingestionCandidates.status,
      missingFields: ingestionCandidates.missingFields,
      duplicateOfOpportunityId: ingestionCandidates.duplicateOfOpportunityId,
      duplicateStrength: ingestionCandidates.duplicateStrength,
      duplicateTitle: opportunities.title,
      promotedOpportunityId: ingestionCandidates.promotedOpportunityId,
      createdAt: ingestionCandidates.createdAt,
    })
    .from(ingestionCandidates)
    .leftJoin(opportunitySources, eq(opportunitySources.id, ingestionCandidates.sourceId))
    .leftJoin(opportunities, eq(opportunities.id, ingestionCandidates.duplicateOfOpportunityId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(ingestionCandidates.createdAt))
    .limit(input.limit ?? 100);

  return rows;
}

export async function getCandidate(
  db: AppDatabase,
  input: { actor: Actor; candidateId: string },
): Promise<CandidateDetail | null> {
  authorizePlatform(input.actor, 'platform.ingestion.review');

  const [row] = await db
    .select({
      id: ingestionCandidates.id,
      title: ingestionCandidates.title,
      sourceUrl: ingestionCandidates.sourceUrl,
      sourceId: ingestionCandidates.sourceId,
      sourceName: opportunitySources.name,
      sourceCountryCode: opportunitySources.countryCode,
      providerId: ingestionCandidates.providerId,
      providerName: ingestionCandidates.providerName,
      fundingTypeGuess: ingestionCandidates.fundingTypeGuess,
      currencyCode: ingestionCandidates.currencyCode,
      amountText: ingestionCandidates.amountText,
      deadlineText: ingestionCandidates.deadlineText,
      extracted: ingestionCandidates.extracted,
      missingFields: ingestionCandidates.missingFields,
      confidence: ingestionCandidates.confidence,
      externalId: ingestionCandidates.externalId,
      status: ingestionCandidates.status,
      duplicateOfOpportunityId: ingestionCandidates.duplicateOfOpportunityId,
      duplicateStrength: ingestionCandidates.duplicateStrength,
      duplicateTitle: opportunities.title,
      promotedOpportunityId: ingestionCandidates.promotedOpportunityId,
      reviewNotes: ingestionCandidates.reviewNotes,
      reviewedAt: ingestionCandidates.reviewedAt,
      createdAt: ingestionCandidates.createdAt,
    })
    .from(ingestionCandidates)
    .leftJoin(opportunitySources, eq(opportunitySources.id, ingestionCandidates.sourceId))
    .leftJoin(opportunities, eq(opportunities.id, ingestionCandidates.duplicateOfOpportunityId))
    .where(eq(ingestionCandidates.id, input.candidateId))
    .limit(1);

  if (!row) return null;

  // Recompute matches against the live catalogue so a reviewer sees the current
  // picture, not only what was true at ingestion time.
  const recent = await db
    .select({
      id: opportunities.id,
      title: opportunities.title,
      officialUrl: opportunities.officialUrl,
      providerName: fundingProviders.name,
    })
    .from(opportunities)
    .leftJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
    .where(isNull(opportunities.deletedAt))
    .orderBy(desc(opportunities.updatedAt))
    .limit(200);

  const matches = scoreDuplicates(
    { title: row.title, sourceUrl: row.sourceUrl, providerName: row.providerName },
    recent,
  );

  return {
    ...row,
    matches,
    matchTitles: Object.fromEntries(recent.map((entry) => [entry.id, entry.title])),
  };
}

function validationFailure(error: {
  issues: { path: PropertyKey[]; message: string }[];
}): ReviewFailure {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    fieldErrors[key] = [...(fieldErrors[key] ?? []), issue.message];
  }
  return { ok: false, code: 'validation', message: 'Check the highlighted fields.', fieldErrors };
}

async function loadCandidateRow(db: AppDatabase, candidateId: string) {
  const [row] = await db
    .select()
    .from(ingestionCandidates)
    .where(eq(ingestionCandidates.id, candidateId))
    .limit(1);
  return row ?? null;
}

/**
 * Turns a candidate into an opportunity draft. The reviewer supplies the
 * publication-critical fields; nothing from the extractor is trusted directly.
 */
export async function promoteCandidate(
  db: AppDatabase,
  input: {
    actor: Actor;
    candidateId: string;
    values: Record<string, unknown>;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; opportunityId: string; slug: string } | ReviewFailure> {
  authorizePlatform(input.actor, 'platform.ingestion.review');

  const candidate = await loadCandidateRow(db, input.candidateId);
  if (!candidate) return { ok: false, code: 'not_found', message: 'That record does not exist.' };

  if (candidate.status !== 'pending_review') {
    return {
      ok: false,
      code: 'conflict',
      message: `This record was already ${candidate.status.replace('_', ' ')}.`,
    };
  }

  const parsed = candidateReviewSchema.safeParse({
    ...input.values,
    officialUrl: input.values.officialUrl ?? candidate.sourceUrl,
  });
  if (!parsed.success) return validationFailure(parsed.error);

  const values = parsed.data;
  const now = input.now ?? new Date();

  const closesAt = values.closesAt
    ? wallClockToUtc(values.closesAt, values.deadlineTimezone ?? null)
    : undefined;

  if (values.closesAt && !closesAt) {
    return {
      ok: false,
      code: 'validation',
      message: 'The deadline could not be read.',
      fieldErrors: { closesAt: ['Use a date and time such as 2027-03-31T17:00.'] },
    };
  }

  // The source's country is the reviewer's default: a record discovered from a
  // Nigerian provider is a Nigerian opportunity unless the reviewer says otherwise.
  const sourceCountryCode = candidate.sourceId
    ? (
        await db
          .select({ countryCode: opportunitySources.countryCode })
          .from(opportunitySources)
          .where(eq(opportunitySources.id, candidate.sourceId))
          .limit(1)
      )[0]?.countryCode
    : null;

  const created = await createOpportunityDraft(db, {
    actor: input.actor,
    values: {
      slug: slugifyTitle(values.title),
      title: values.title,
      summary: values.summary,
      fundingType: values.fundingType,
      categoryId: values.categoryId,
      providerId: values.providerId,
      countryCode: values.countryCode ?? sourceCountryCode ?? undefined,
      geographicScope: values.countryCode || sourceCountryCode ? 'national' : undefined,
      sourceId: candidate.sourceId ?? undefined,
      currencyCode: values.currencyCode,
      amountFixed: values.amountFixed,
      closesAt,
      deadlineTimezone: values.deadlineTimezone,
      officialUrl: values.officialUrl,
      dataConfidence: candidate.confidence,
    },
    now,
    ipHash: input.ipHash,
  });

  if (!created.ok) {
    return {
      ok: false,
      code: created.code === 'validation' ? 'validation' : 'blocked',
      message: created.message,
      fieldErrors: created.fieldErrors,
    };
  }

  await db
    .update(ingestionCandidates)
    .set({
      status: 'promoted',
      promotedOpportunityId: created.id,
      reviewedByUserId: input.actor.userId,
      reviewedAt: now,
      reviewNotes: values.notes ?? candidate.reviewNotes,
      updatedAt: now,
    })
    .where(eq(ingestionCandidates.id, candidate.id));

  await recordOpportunityRevision(db, {
    opportunityId: created.id,
    action: 'imported',
    actorUserId: input.actor.userId,
    toStatus: 'draft',
    changedFields: ['sourceId', 'officialUrl'],
    snapshot: { sourceId: candidate.sourceId, sourceUrl: candidate.sourceUrl },
    note: 'Created from an ingested source record.',
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'ingestion.candidate_promoted',
    entityType: 'ingestion_candidate',
    entityId: candidate.id,
    metadata: { opportunityId: created.id, sourceId: candidate.sourceId },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, opportunityId: created.id, slug: created.slug };
}

export async function rejectCandidate(
  db: AppDatabase,
  input: {
    actor: Actor;
    candidateId: string;
    notes?: string;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true } | ReviewFailure> {
  authorizePlatform(input.actor, 'platform.ingestion.review');

  const candidate = await loadCandidateRow(db, input.candidateId);
  if (!candidate) return { ok: false, code: 'not_found', message: 'That record does not exist.' };
  if (candidate.status !== 'pending_review') {
    return { ok: false, code: 'conflict', message: 'Only a pending record can be rejected.' };
  }

  const now = input.now ?? new Date();
  await db
    .update(ingestionCandidates)
    .set({
      status: 'rejected',
      reviewedByUserId: input.actor.userId,
      reviewedAt: now,
      reviewNotes: input.notes?.trim() || null,
      updatedAt: now,
    })
    .where(eq(ingestionCandidates.id, candidate.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'ingestion.candidate_rejected',
    entityType: 'ingestion_candidate',
    entityId: candidate.id,
    metadata: { reason: input.notes ? 'stated' : 'not_stated' },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

/**
 * Records that a discovered record duplicates an existing opportunity. The
 * existing record is untouched apart from a revision note, so its verification
 * and publication state stay valid and the merge is visible in its history.
 */
export async function mergeCandidateIntoOpportunity(
  db: AppDatabase,
  input: {
    actor: Actor;
    candidateId: string;
    opportunityId: string;
    notes?: string;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true } | ReviewFailure> {
  authorizePlatform(input.actor, 'platform.ingestion.review');

  const candidate = await loadCandidateRow(db, input.candidateId);
  if (!candidate) return { ok: false, code: 'not_found', message: 'That record does not exist.' };
  if (candidate.status !== 'pending_review') {
    return { ok: false, code: 'conflict', message: 'Only a pending record can be merged.' };
  }

  const [target] = await db
    .select({ id: opportunities.id, title: opportunities.title })
    .from(opportunities)
    .where(and(eq(opportunities.id, input.opportunityId), isNull(opportunities.deletedAt)))
    .limit(1);

  if (!target) {
    return { ok: false, code: 'not_found', message: 'The target opportunity does not exist.' };
  }

  const now = input.now ?? new Date();

  await db
    .update(ingestionCandidates)
    .set({
      status: 'duplicate',
      duplicateOfOpportunityId: target.id,
      reviewedByUserId: input.actor.userId,
      reviewedAt: now,
      reviewNotes: input.notes?.trim() || null,
      updatedAt: now,
    })
    .where(eq(ingestionCandidates.id, candidate.id));

  await recordOpportunityRevision(db, {
    opportunityId: target.id,
    action: 'duplicate_merged',
    actorUserId: input.actor.userId,
    changedFields: [],
    snapshot: {
      candidateId: candidate.id,
      sourceUrl: candidate.sourceUrl,
      sourceId: candidate.sourceId,
    },
    note: input.notes?.trim() || 'An ingested duplicate was merged into this record.',
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'ingestion.candidate_merged',
    entityType: 'ingestion_candidate',
    entityId: candidate.id,
    metadata: { opportunityId: target.id },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

export async function listFailedRetrievals(
  db: AppDatabase,
  input: { actor: Actor; limit?: number },
): Promise<FailedRetrievalSummary[]> {
  authorizePlatform(input.actor, 'platform.ingestion.review');

  return db
    .select({
      id: sourceRetrievals.id,
      sourceId: sourceRetrievals.sourceId,
      sourceName: opportunitySources.name,
      sourceUrl: opportunitySources.url,
      outcome: sourceRetrievals.outcome,
      httpStatus: sourceRetrievals.httpStatus,
      error: sourceRetrievals.error,
      attemptedAt: sourceRetrievals.attemptedAt,
    })
    .from(sourceRetrievals)
    .innerJoin(opportunitySources, eq(opportunitySources.id, sourceRetrievals.sourceId))
    .where(inArray(sourceRetrievals.outcome, ['failed', 'blocked']))
    .orderBy(desc(sourceRetrievals.attemptedAt))
    .limit(input.limit ?? 50);
}

export type CandidateReviewValues = CandidateReviewInput;
