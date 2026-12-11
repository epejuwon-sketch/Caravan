import { and, asc, count, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  countries,
  currencies,
  eligibilityRequirements,
  fundingProviders,
  opportunities,
  opportunityCategories,
  opportunitySources,
  sourceVerifications,
  users,
} from '@/server/db/schema';
import type {
  DataConfidence,
  FundingCertainty,
  FundingModel,
  FundingType,
  PublicationStatus,
  VerificationMethod,
  VerificationStatus,
} from '@/server/db/schema/enums';
import { recordAuditEvent } from '@/modules/audit/audit';
import { authorizePlatform, type Actor } from '@/modules/identity/permissions';
import {
  diffFields,
  listRevisions,
  recordOpportunityRevision,
  type RevisionView,
} from './revisions';
import {
  eligibilityRequirementsSchema,
  opportunityInputSchema,
  publishBlockers,
  type EligibilityRequirementInput,
  type OpportunityInput,
} from './validation';
import {
  availableActions,
  isEditable,
  nextStatus,
  touchesCriticalFields,
  type LifecycleAction,
} from './lifecycle';

/** How long a verification stays valid before it must be repeated. */
export const DEFAULT_REVALIDATION_DAYS = 365;

export type OpportunityFailureCode =
  'validation' | 'forbidden' | 'not_found' | 'conflict' | 'blocked' | 'unavailable';

export type OpportunityFailure = {
  ok: false;
  code: OpportunityFailureCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
  blockers?: string[];
};

export type StaffOpportunitySummary = {
  id: string;
  slug: string;
  title: string;
  fundingType: FundingType;
  publicationStatus: PublicationStatus;
  verificationStatus: VerificationStatus;
  providerName: string | null;
  categoryName: string | null;
  closesAt: Date | null;
  submittedAt: Date | null;
  updatedAt: Date;
  dataConfidence: DataConfidence;
};

export type StaffOpportunityRecord = {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  description: string | null;
  fundingType: FundingType;
  fundingModel: FundingModel | null;
  categoryId: string | null;
  categoryName: string | null;
  providerId: string | null;
  providerName: string | null;
  sourceId: string | null;
  sourceName: string | null;
  sourceUrl: string | null;
  currencyCode: string | null;
  amountMin: string | null;
  amountMax: string | null;
  amountFixed: string | null;
  amountIsEstimate: boolean;
  fundingCertainty: FundingCertainty;
  equityPercent: string | null;
  loanInterestRatePercent: string | null;
  loanRepaymentTerms: string | null;
  disbursementSchedule: string | null;
  programmeBudgetAmount: string | null;
  programmeBudgetCurrencyCode: string | null;
  awardsAvailable: number | null;
  fundingDurationMonths: number | null;
  geographicScope: 'global' | 'regional' | 'national' | 'subnational';
  countryCode: string | null;
  regionCode: string | null;
  applicantTypes: string[];
  eligibilitySummary: string | null;
  opensAt: Date | null;
  closesAt: Date | null;
  deadlineTimezone: string | null;
  officialUrl: string;
  verificationStatus: VerificationStatus;
  publicationStatus: PublicationStatus;
  lastVerifiedAt: Date | null;
  verificationNotes: string | null;
  publishedAt: Date | null;
  submittedAt: Date | null;
  reviewedAt: Date | null;
  reviewedByName: string | null;
  reviewNotes: string | null;
  withdrawnAt: Date | null;
  withdrawnReason: string | null;
  expiredAt: Date | null;
  dataConfidence: DataConfidence;
  aiSummary: string | null;
  aiSummaryGeneratedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type StaffOpportunityDetail = {
  opportunity: StaffOpportunityRecord;
  requirements: EligibilityRequirementInput[];
  revisions: RevisionView[];
  blockers: string[];
  actions: LifecycleAction[];
};

const FORM_FIELDS = [
  'slug',
  'title',
  'summary',
  'description',
  'fundingType',
  'fundingModel',
  'categoryId',
  'providerId',
  'sourceId',
  'currencyCode',
  'amountMin',
  'amountMax',
  'amountFixed',
  'amountIsEstimate',
  'fundingCertainty',
  'equityPercent',
  'loanInterestRatePercent',
  'loanRepaymentTerms',
  'disbursementSchedule',
  'programmeBudgetAmount',
  'programmeBudgetCurrencyCode',
  'awardsAvailable',
  'fundingDurationMonths',
  'geographicScope',
  'countryCode',
  'regionCode',
  'applicantTypes',
  'eligibilitySummary',
  'opensAt',
  'closesAt',
  'deadlineTimezone',
  'officialUrl',
  'dataConfidence',
] as const;

function fieldErrorsFrom(error: { issues: { path: PropertyKey[]; message: string }[] }) {
  const result: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    result[key] = [...(result[key] ?? []), issue.message];
  }
  return result;
}

const VALIDATION_FAILURE = (error: {
  issues: { path: PropertyKey[]; message: string }[];
}): OpportunityFailure => ({
  ok: false,
  code: 'validation',
  message: 'Check the highlighted fields.',
  fieldErrors: fieldErrorsFrom(error),
});

/** Blank form inputs mean "not stated", never zero or an empty string. */
export function normaliseOpportunityValues(
  input: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      result[key] = trimmed === '' ? undefined : trimmed;
      continue;
    }
    result[key] = value;
  }
  return result;
}

export function toColumnValues(input: OpportunityInput) {
  return {
    slug: input.slug,
    title: input.title,
    summary: input.summary ?? null,
    description: input.description ?? null,
    fundingType: input.fundingType,
    fundingModel: input.fundingModel ?? null,
    categoryId: input.categoryId ?? null,
    providerId: input.providerId ?? null,
    sourceId: input.sourceId ?? null,
    currencyCode: input.currencyCode ?? null,
    amountMin: input.amountMin ?? null,
    amountMax: input.amountMax ?? null,
    amountFixed: input.amountFixed ?? null,
    amountIsEstimate: input.amountIsEstimate,
    fundingCertainty: input.fundingCertainty,
    equityPercent: input.equityPercent ?? null,
    loanInterestRatePercent: input.loanInterestRatePercent ?? null,
    loanRepaymentTerms: input.loanRepaymentTerms ?? null,
    disbursementSchedule: input.disbursementSchedule ?? null,
    programmeBudgetAmount: input.programmeBudgetAmount ?? null,
    programmeBudgetCurrencyCode: input.programmeBudgetCurrencyCode ?? null,
    awardsAvailable: input.awardsAvailable ?? null,
    fundingDurationMonths: input.fundingDurationMonths ?? null,
    geographicScope: input.geographicScope,
    countryCode: input.countryCode ?? null,
    regionCode: input.regionCode ?? null,
    applicantTypes: input.applicantTypes,
    eligibilitySummary: input.eligibilitySummary ?? null,
    opensAt: input.opensAt ?? null,
    closesAt: input.closesAt ?? null,
    deadlineTimezone: input.deadlineTimezone ?? null,
    officialUrl: input.officialUrl,
    dataConfidence: input.dataConfidence,
  };
}

export async function uniqueOpportunitySlug(db: AppDatabase, base: string): Promise<string> {
  const [existing] = await db
    .select({ slug: opportunities.slug })
    .from(opportunities)
    .where(eq(opportunities.slug, base))
    .limit(1);

  if (!existing) return base;

  for (let suffix = 2; suffix <= 50; suffix += 1) {
    const candidate = `${base}-${suffix}`.slice(0, 120).replace(/-+$/, '');
    const [taken] = await db
      .select({ slug: opportunities.slug })
      .from(opportunities)
      .where(eq(opportunities.slug, candidate))
      .limit(1);
    if (!taken) return candidate;
  }

  return `${base}-${Date.now().toString(36)}`;
}

/** Reference columns are foreign keys; check them to answer with field errors. */
export async function referenceErrors(
  db: AppDatabase,
  input: OpportunityInput,
): Promise<Record<string, string[]>> {
  const errors: Record<string, string[]> = {};

  if (input.countryCode) {
    const [row] = await db
      .select({ code: countries.code })
      .from(countries)
      .where(eq(countries.code, input.countryCode))
      .limit(1);
    if (!row) errors.countryCode = ['Choose a country from the list.'];
  }

  for (const [field, code] of [
    ['currencyCode', input.currencyCode],
    ['programmeBudgetCurrencyCode', input.programmeBudgetCurrencyCode],
  ] as const) {
    if (!code) continue;
    const [row] = await db
      .select({ code: currencies.code })
      .from(currencies)
      .where(eq(currencies.code, code))
      .limit(1);
    if (!row) errors[field] = ['Choose a currency from the list.'];
  }

  if (input.categoryId) {
    const [row] = await db
      .select({ id: opportunityCategories.id })
      .from(opportunityCategories)
      .where(eq(opportunityCategories.id, input.categoryId))
      .limit(1);
    if (!row) errors.categoryId = ['Choose a category from the list.'];
  }

  if (input.providerId) {
    const [row] = await db
      .select({ id: fundingProviders.id })
      .from(fundingProviders)
      .where(eq(fundingProviders.id, input.providerId))
      .limit(1);
    if (!row) errors.providerId = ['Choose a funding provider from the list.'];
  }

  if (input.sourceId) {
    const [row] = await db
      .select({ id: opportunitySources.id })
      .from(opportunitySources)
      .where(eq(opportunitySources.id, input.sourceId))
      .limit(1);
    if (!row) errors.sourceId = ['Choose a source from the list.'];
  }

  return errors;
}

async function loadRow(db: AppDatabase, opportunityId: string) {
  const [row] = await db
    .select()
    .from(opportunities)
    .where(and(eq(opportunities.id, opportunityId), isNull(opportunities.deletedAt)))
    .limit(1);
  return row ?? null;
}

async function requirementCount(db: AppDatabase, opportunityId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(eligibilityRequirements)
    .where(eq(eligibilityRequirements.opportunityId, opportunityId));
  return Number(row?.value ?? 0);
}

export async function blockersFor(
  db: AppDatabase,
  row: Awaited<ReturnType<typeof loadRow>>,
  now?: Date,
): Promise<string[]> {
  if (!row) return ['The opportunity no longer exists.'];
  return publishBlockers({
    title: row.title,
    officialUrl: row.officialUrl,
    verificationStatus: row.verificationStatus,
    lastVerifiedAt: row.lastVerifiedAt,
    sourceId: row.sourceId,
    summary: row.summary,
    applicantTypes: row.applicantTypes,
    eligibilityRequirementCount: await requirementCount(db, row.id),
    closesAt: row.closesAt,
    revalidationDueAt: row.revalidationDueAt,
    currencyCode: row.currencyCode,
    amountMin: row.amountMin,
    amountMax: row.amountMax,
    amountFixed: row.amountFixed,
    now,
  });
}

export async function createOpportunityDraft(
  db: AppDatabase,
  input: {
    actor: Actor;
    values: Record<string, unknown>;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; id: string; slug: string } | OpportunityFailure> {
  authorizePlatform(input.actor, 'platform.opportunities.create');

  const parsed = opportunityInputSchema.safeParse(normaliseOpportunityValues(input.values));
  if (!parsed.success) return VALIDATION_FAILURE(parsed.error);

  const referenceIssues = await referenceErrors(db, parsed.data);
  if (Object.keys(referenceIssues).length > 0) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: referenceIssues,
    };
  }

  const now = input.now ?? new Date();
  const slug = await uniqueOpportunitySlug(db, parsed.data.slug);
  const values = toColumnValues({ ...parsed.data, slug });

  const [row] = await db
    .insert(opportunities)
    .values({
      ...values,
      publicationStatus: 'draft',
      verificationStatus: 'unverified',
      createdByUserId: input.actor.userId,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: opportunities.id, slug: opportunities.slug });

  if (!row) {
    return { ok: false, code: 'conflict', message: 'The opportunity could not be created.' };
  }

  await recordOpportunityRevision(db, {
    opportunityId: row.id,
    action: 'created',
    actorUserId: input.actor.userId,
    toStatus: 'draft',
    changedFields: ['title', 'fundingType', 'publicationStatus'],
    snapshot: { title: values.title, fundingType: values.fundingType, publicationStatus: 'draft' },
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'opportunity.created',
    entityType: 'opportunity',
    entityId: row.id,
    metadata: { slug: row.slug, fundingType: values.fundingType },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, id: row.id, slug: row.slug };
}

export async function updateOpportunity(
  db: AppDatabase,
  input: {
    actor: Actor;
    opportunityId: string;
    values: Record<string, unknown>;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; slug: string; revalidationRequired: boolean } | OpportunityFailure> {
  authorizePlatform(input.actor, 'platform.opportunities.update');

  const existing = await loadRow(db, input.opportunityId);
  if (!existing) {
    return { ok: false, code: 'not_found', message: 'That opportunity does not exist.' };
  }

  if (!isEditable(existing.publicationStatus)) {
    return {
      ok: false,
      code: 'conflict',
      message: `A ${existing.publicationStatus} opportunity cannot be edited. Reopen it for review first.`,
    };
  }

  const parsed = opportunityInputSchema.safeParse(normaliseOpportunityValues(input.values));
  if (!parsed.success) return VALIDATION_FAILURE(parsed.error);

  const referenceIssues = await referenceErrors(db, parsed.data);
  if (Object.keys(referenceIssues).length > 0) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: referenceIssues,
    };
  }

  const now = input.now ?? new Date();
  const slug =
    parsed.data.slug === existing.slug
      ? existing.slug
      : await uniqueOpportunitySlug(db, parsed.data.slug);
  const values = toColumnValues({ ...parsed.data, slug });

  const { changedFields, snapshot } = diffFields(
    existing as unknown as Record<string, unknown>,
    values as unknown as Record<string, unknown>,
    FORM_FIELDS,
  );

  if (changedFields.length === 0) {
    return { ok: true, slug: existing.slug, revalidationRequired: false };
  }

  const criticalChange = touchesCriticalFields(changedFields);
  const revalidationRequired = criticalChange && existing.publicationStatus === 'published';

  await db
    .update(opportunities)
    .set({
      ...values,
      updatedAt: now,
      ...(revalidationRequired
        ? {
            publicationStatus: 'in_review' as PublicationStatus,
            verificationStatus: 'stale' as VerificationStatus,
            submittedAt: now,
            reviewedAt: null,
            reviewedByUserId: null,
          }
        : {}),
    })
    .where(eq(opportunities.id, existing.id));

  await recordOpportunityRevision(db, {
    opportunityId: existing.id,
    action: 'updated',
    actorUserId: input.actor.userId,
    fromStatus: existing.publicationStatus,
    toStatus: revalidationRequired ? 'in_review' : existing.publicationStatus,
    changedFields,
    snapshot,
    note: revalidationRequired
      ? 'Critical source details changed; the record returned to review and needs re-verification.'
      : null,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: revalidationRequired ? 'opportunity.revalidation_required' : 'opportunity.updated',
    entityType: 'opportunity',
    entityId: existing.id,
    metadata: { changedFields, revalidationRequired },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, slug, revalidationRequired };
}

export async function submitOpportunityForReview(
  db: AppDatabase,
  input: { actor: Actor; opportunityId: string; now?: Date; ipHash?: string | null },
): Promise<{ ok: true } | OpportunityFailure> {
  authorizePlatform(input.actor, 'platform.opportunities.update');

  const existing = await loadRow(db, input.opportunityId);
  if (!existing) {
    return { ok: false, code: 'not_found', message: 'That opportunity does not exist.' };
  }

  const target = nextStatus(existing.publicationStatus, 'submit');
  if (!target) {
    return {
      ok: false,
      code: 'conflict',
      message: `A ${existing.publicationStatus} opportunity cannot be submitted for review.`,
    };
  }

  const now = input.now ?? new Date();

  await db
    .update(opportunities)
    .set({ publicationStatus: target, submittedAt: now, updatedAt: now })
    .where(eq(opportunities.id, existing.id));

  await recordOpportunityRevision(db, {
    opportunityId: existing.id,
    action: 'submitted',
    actorUserId: input.actor.userId,
    fromStatus: existing.publicationStatus,
    toStatus: target,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'opportunity.submitted',
    entityType: 'opportunity',
    entityId: existing.id,
    metadata: { from: existing.publicationStatus, to: target },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

export async function reviewOpportunity(
  db: AppDatabase,
  input: {
    actor: Actor;
    opportunityId: string;
    decision: 'approve' | 'reject';
    notes?: string;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; status: PublicationStatus } | OpportunityFailure> {
  if (input.decision === 'approve') {
    authorizePlatform(input.actor, 'platform.opportunities.approve');
  } else {
    authorizePlatform(input.actor, 'platform.review.queue');
  }

  const existing = await loadRow(db, input.opportunityId);
  if (!existing) {
    return { ok: false, code: 'not_found', message: 'That opportunity does not exist.' };
  }

  if (existing.publicationStatus !== 'in_review') {
    return {
      ok: false,
      code: 'conflict',
      message: 'Only submissions that are in review can be approved or rejected.',
    };
  }

  const now = input.now ?? new Date();
  const notes = input.notes?.trim() ?? '';

  if (input.decision === 'reject') {
    if (notes.length < 5) {
      return {
        ok: false,
        code: 'validation',
        message: 'Explain why the submission is rejected so the author can fix it.',
        fieldErrors: { reviewNotes: ['Add a short reason for the rejection.'] },
      };
    }

    await db
      .update(opportunities)
      .set({
        publicationStatus: 'rejected',
        reviewedAt: now,
        reviewedByUserId: input.actor.userId,
        reviewNotes: notes,
        updatedAt: now,
      })
      .where(eq(opportunities.id, existing.id));

    await recordOpportunityRevision(db, {
      opportunityId: existing.id,
      action: 'rejected',
      actorUserId: input.actor.userId,
      fromStatus: 'in_review',
      toStatus: 'rejected',
      note: notes,
      now,
    });

    await recordAuditEvent(db, {
      actorType: 'user',
      actorUserId: input.actor.userId,
      action: 'opportunity.rejected',
      entityType: 'opportunity',
      entityId: existing.id,
      metadata: { notes },
      ipHash: input.ipHash ?? null,
    });

    return { ok: true, status: 'rejected' };
  }

  const blockers = await blockersFor(db, existing, now);
  if (blockers.length > 0) {
    return {
      ok: false,
      code: 'blocked',
      message: 'Publication is blocked until every requirement is met.',
      blockers,
    };
  }

  const target = nextStatus('in_review', 'approve');
  if (!target) {
    return { ok: false, code: 'conflict', message: 'That transition is not allowed.' };
  }

  await db
    .update(opportunities)
    .set({
      publicationStatus: target,
      publishedAt: existing.publishedAt ?? now,
      reviewedAt: now,
      reviewedByUserId: input.actor.userId,
      reviewNotes: notes || null,
      updatedAt: now,
    })
    .where(eq(opportunities.id, existing.id));

  await recordOpportunityRevision(db, {
    opportunityId: existing.id,
    action: 'approved',
    actorUserId: input.actor.userId,
    fromStatus: 'in_review',
    toStatus: target,
    note: notes || null,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'opportunity.published',
    entityType: 'opportunity',
    entityId: existing.id,
    metadata: { slug: existing.slug, fundingType: existing.fundingType },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, status: target };
}

export async function verifyOpportunity(
  db: AppDatabase,
  input: {
    actor: Actor;
    opportunityId: string;
    method?: VerificationMethod;
    notes?: string;
    evidenceUrl?: string;
    /** Defaults to one year after verification; publication lapses once it passes. */
    revalidationDueAt?: Date;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true } | OpportunityFailure> {
  authorizePlatform(input.actor, 'platform.opportunities.verify');

  const existing = await loadRow(db, input.opportunityId);
  if (!existing) {
    return { ok: false, code: 'not_found', message: 'That opportunity does not exist.' };
  }

  const now = input.now ?? new Date();
  const revalidationDueAt =
    input.revalidationDueAt ?? new Date(now.getTime() + DEFAULT_REVALIDATION_DAYS * 86_400_000);

  await db.insert(sourceVerifications).values({
    opportunityId: existing.id,
    sourceId: existing.sourceId,
    method: input.method ?? 'manual_review',
    result: 'passed',
    checkedAt: now,
    checkedByUserId: input.actor.userId,
    evidenceUrl: input.evidenceUrl ?? null,
    notes: input.notes ?? null,
    createdAt: now,
  });

  await db
    .update(opportunities)
    .set({
      verificationStatus: 'verified',
      lastVerifiedAt: now,
      revalidationDueAt,
      verifiedByUserId: input.actor.userId,
      verificationNotes: input.notes ?? existing.verificationNotes,
      updatedAt: now,
    })
    .where(eq(opportunities.id, existing.id));

  await recordOpportunityRevision(db, {
    opportunityId: existing.id,
    action: 'verified',
    actorUserId: input.actor.userId,
    changedFields: ['verificationStatus', 'lastVerifiedAt', 'revalidationDueAt'],
    snapshot: {
      verificationStatus: 'verified',
      lastVerifiedAt: now.toISOString(),
      revalidationDueAt: revalidationDueAt.toISOString(),
    },
    note: input.notes ?? null,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'opportunity.verified',
    entityType: 'opportunity',
    entityId: existing.id,
    metadata: { method: input.method ?? 'manual_review' },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

export async function withdrawOpportunity(
  db: AppDatabase,
  input: {
    actor: Actor;
    opportunityId: string;
    reason: string;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true } | OpportunityFailure> {
  authorizePlatform(input.actor, 'platform.opportunities.moderate');

  const existing = await loadRow(db, input.opportunityId);
  if (!existing) {
    return { ok: false, code: 'not_found', message: 'That opportunity does not exist.' };
  }

  const reason = input.reason.trim();
  if (reason.length < 5) {
    return {
      ok: false,
      code: 'validation',
      message: 'Give a reason so the withdrawal can be audited.',
      fieldErrors: { withdrawnReason: ['Add a short reason for the withdrawal.'] },
    };
  }

  const target = nextStatus(existing.publicationStatus, 'withdraw');
  if (!target) {
    return {
      ok: false,
      code: 'conflict',
      message: `A ${existing.publicationStatus} opportunity cannot be withdrawn.`,
    };
  }

  const now = input.now ?? new Date();

  await db
    .update(opportunities)
    .set({
      publicationStatus: target,
      withdrawnAt: now,
      withdrawnReason: reason,
      updatedAt: now,
    })
    .where(eq(opportunities.id, existing.id));

  await recordOpportunityRevision(db, {
    opportunityId: existing.id,
    action: 'withdrawn',
    actorUserId: input.actor.userId,
    fromStatus: existing.publicationStatus,
    toStatus: target,
    note: reason,
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'opportunity.withdrawn',
    entityType: 'opportunity',
    entityId: existing.id,
    metadata: { reason },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

/**
 * Marks published opportunities past their deadline as expired. Safe to call
 * repeatedly; only rows that are still published are touched.
 */
export async function expireDueOpportunities(
  db: AppDatabase,
  options: { now?: Date; limit?: number } = {},
): Promise<{ expired: number }> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);

  const due = await db
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.publicationStatus, 'published'),
        isNull(opportunities.deletedAt),
        sql`${opportunities.closesAt} is not null and ${opportunities.closesAt} <= ${now}`,
      ),
    )
    .limit(limit);

  for (const row of due) {
    await db
      .update(opportunities)
      .set({ publicationStatus: 'expired', expiredAt: now, updatedAt: now })
      .where(and(eq(opportunities.id, row.id), eq(opportunities.publicationStatus, 'published')));

    await recordOpportunityRevision(db, {
      opportunityId: row.id,
      action: 'expired',
      actorType: 'system',
      fromStatus: 'published',
      toStatus: 'expired',
      note: 'The application deadline passed.',
      now,
    });

    await recordAuditEvent(db, {
      actorType: 'system',
      action: 'opportunity.expired',
      entityType: 'opportunity',
      entityId: row.id,
      metadata: { reason: 'deadline_passed' },
    });
  }

  return { expired: due.length };
}

/**
 * Moves published records whose verification has passed its revalidation date
 * back into review and marks the verification stale. The database forbids a
 * published record with a stale verification, so both change together.
 */
export async function markOverdueVerificationsStale(
  db: AppDatabase,
  options: { now?: Date; limit?: number } = {},
): Promise<{ invalidated: number }> {
  const now = options.now ?? new Date();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 500);

  const due = await db
    .select({ id: opportunities.id })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.publicationStatus, 'published'),
        eq(opportunities.verificationStatus, 'verified'),
        isNull(opportunities.deletedAt),
        sql`${opportunities.revalidationDueAt} is not null and ${opportunities.revalidationDueAt} <= ${now}`,
      ),
    )
    .limit(limit);

  for (const row of due) {
    await db
      .update(opportunities)
      .set({
        publicationStatus: 'in_review',
        verificationStatus: 'stale',
        reviewedAt: null,
        reviewedByUserId: null,
        updatedAt: now,
      })
      .where(and(eq(opportunities.id, row.id), eq(opportunities.publicationStatus, 'published')));

    await recordOpportunityRevision(db, {
      opportunityId: row.id,
      action: 'revalidation_due',
      actorType: 'system',
      fromStatus: 'published',
      toStatus: 'in_review',
      changedFields: ['verificationStatus', 'publicationStatus'],
      snapshot: { verificationStatus: 'stale', revalidationDueAt: now.toISOString() },
      note: 'The verification passed its revalidation date and must be repeated.',
      now,
    });

    await recordAuditEvent(db, {
      actorType: 'system',
      action: 'opportunity.revalidation_due',
      entityType: 'opportunity',
      entityId: row.id,
      metadata: { reason: 'revalidation_date_passed' },
    });
  }

  return { invalidated: due.length };
}

export async function setEligibilityRequirements(
  db: AppDatabase,
  input: {
    actor: Actor;
    opportunityId: string;
    requirements: unknown;
    now?: Date;
    ipHash?: string | null;
  },
): Promise<{ ok: true; count: number } | OpportunityFailure> {
  authorizePlatform(input.actor, 'platform.opportunities.update');

  const existing = await loadRow(db, input.opportunityId);
  if (!existing) {
    return { ok: false, code: 'not_found', message: 'That opportunity does not exist.' };
  }

  if (!isEditable(existing.publicationStatus)) {
    return {
      ok: false,
      code: 'conflict',
      message: `Eligibility for a ${existing.publicationStatus} opportunity cannot be edited.`,
    };
  }

  const parsed = eligibilityRequirementsSchema.safeParse(input.requirements);
  if (!parsed.success) return VALIDATION_FAILURE(parsed.error);

  const now = input.now ?? new Date();
  const rows = parsed.data.map((requirement, index) => ({
    opportunityId: existing.id,
    kind: requirement.kind,
    label: requirement.label,
    description: requirement.description ?? null,
    isMandatory: requirement.isMandatory,
    isExclusion: requirement.isExclusion,
    structured: requirement.structured ?? null,
    sortOrder: requirement.sortOrder ?? index,
    createdAt: now,
  }));

  await db.transaction(async (tx) => {
    await tx
      .delete(eligibilityRequirements)
      .where(eq(eligibilityRequirements.opportunityId, existing.id));
    if (rows.length > 0) {
      await tx.insert(eligibilityRequirements).values(rows);
    }
  });

  await recordOpportunityRevision(db, {
    opportunityId: existing.id,
    action: 'eligibility_updated',
    actorUserId: input.actor.userId,
    changedFields: ['eligibilityRequirements'],
    snapshot: { count: rows.length },
    now,
  });

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'opportunity.eligibility_updated',
    entityType: 'opportunity',
    entityId: existing.id,
    metadata: { count: rows.length },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, count: rows.length };
}

export async function listStaffOpportunities(
  db: AppDatabase,
  input: { actor: Actor; status?: PublicationStatus; query?: string; limit?: number },
): Promise<StaffOpportunitySummary[]> {
  authorizePlatform(input.actor, 'platform.review.queue');

  const conditions: SQL[] = [isNull(opportunities.deletedAt)];
  if (input.status) conditions.push(eq(opportunities.publicationStatus, input.status));
  if (input.query) {
    const pattern = `%${input.query.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
    const search = or(ilike(opportunities.title, pattern), ilike(opportunities.slug, pattern));
    if (search) conditions.push(search);
  }

  return db
    .select({
      id: opportunities.id,
      slug: opportunities.slug,
      title: opportunities.title,
      fundingType: opportunities.fundingType,
      publicationStatus: opportunities.publicationStatus,
      verificationStatus: opportunities.verificationStatus,
      providerName: fundingProviders.name,
      categoryName: opportunityCategories.name,
      closesAt: opportunities.closesAt,
      submittedAt: opportunities.submittedAt,
      updatedAt: opportunities.updatedAt,
      dataConfidence: opportunities.dataConfidence,
    })
    .from(opportunities)
    .leftJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .leftJoin(opportunityCategories, eq(opportunities.categoryId, opportunityCategories.id))
    .where(and(...conditions))
    .orderBy(desc(opportunities.updatedAt))
    .limit(Math.min(Math.max(input.limit ?? 100, 1), 200));
}

export async function getStaffOpportunity(
  db: AppDatabase,
  input: { actor: Actor; opportunityId: string; now?: Date },
): Promise<StaffOpportunityDetail | OpportunityFailure> {
  authorizePlatform(input.actor, 'platform.review.queue');

  const row = await loadRow(db, input.opportunityId);
  if (!row) {
    return { ok: false, code: 'not_found', message: 'That opportunity does not exist.' };
  }

  const [category] = row.categoryId
    ? await db
        .select({ name: opportunityCategories.name })
        .from(opportunityCategories)
        .where(eq(opportunityCategories.id, row.categoryId))
        .limit(1)
    : [];
  const [provider] = row.providerId
    ? await db
        .select({ name: fundingProviders.name })
        .from(fundingProviders)
        .where(eq(fundingProviders.id, row.providerId))
        .limit(1)
    : [];
  const [source] = row.sourceId
    ? await db
        .select({ name: opportunitySources.name, url: opportunitySources.url })
        .from(opportunitySources)
        .where(eq(opportunitySources.id, row.sourceId))
        .limit(1)
    : [];
  const [reviewer] = row.reviewedByUserId
    ? await db
        .select({ name: users.displayName })
        .from(users)
        .where(eq(users.id, row.reviewedByUserId))
        .limit(1)
    : [];

  const requirements = await db
    .select({
      kind: eligibilityRequirements.kind,
      label: eligibilityRequirements.label,
      description: eligibilityRequirements.description,
      isMandatory: eligibilityRequirements.isMandatory,
      isExclusion: eligibilityRequirements.isExclusion,
      structured: eligibilityRequirements.structured,
      sortOrder: eligibilityRequirements.sortOrder,
    })
    .from(eligibilityRequirements)
    .where(eq(eligibilityRequirements.opportunityId, row.id))
    .orderBy(asc(eligibilityRequirements.sortOrder), asc(eligibilityRequirements.label));

  return {
    opportunity: {
      ...row,
      categoryName: category?.name ?? null,
      providerName: provider?.name ?? null,
      sourceName: source?.name ?? null,
      sourceUrl: source?.url ?? null,
      reviewedByName: reviewer?.name ?? null,
    },
    requirements: requirements.map((requirement) => ({
      kind: requirement.kind,
      label: requirement.label,
      description: requirement.description ?? undefined,
      isMandatory: requirement.isMandatory,
      isExclusion: requirement.isExclusion,
      structured: requirement.structured ?? undefined,
      sortOrder: requirement.sortOrder,
    })),
    revisions: await listRevisions(db, row.id),
    blockers: await blockersFor(db, row, input.now),
    actions: availableActions(row.publicationStatus),
  };
}

/** Options for the admin forms. Reference data only; no invented records. */
export async function listOpportunityFormOptions(db: AppDatabase): Promise<{
  categories: { id: string; name: string; parentName: string | null }[];
  providers: { id: string; name: string }[];
  sources: { id: string; name: string; providerId: string | null }[];
  countries: { code: string; name: string }[];
  currencies: { code: string; name: string }[];
}> {
  const categories = await db
    .select({
      id: opportunityCategories.id,
      name: opportunityCategories.name,
      parentId: opportunityCategories.parentId,
    })
    .from(opportunityCategories)
    .where(eq(opportunityCategories.isActive, true))
    .orderBy(asc(opportunityCategories.sortOrder), asc(opportunityCategories.name));

  const nameById = new Map(categories.map((category) => [category.id, category.name]));

  return {
    categories: categories.map((category) => ({
      id: category.id,
      name: category.name,
      parentName: category.parentId ? (nameById.get(category.parentId) ?? null) : null,
    })),
    providers: await db
      .select({ id: fundingProviders.id, name: fundingProviders.name })
      .from(fundingProviders)
      .orderBy(asc(fundingProviders.name))
      .limit(500),
    sources: await db
      .select({
        id: opportunitySources.id,
        name: opportunitySources.name,
        providerId: opportunitySources.providerId,
      })
      .from(opportunitySources)
      .where(eq(opportunitySources.isActive, true))
      .orderBy(asc(opportunitySources.name))
      .limit(500),
    countries: await db
      .select({ code: countries.code, name: countries.name })
      .from(countries)
      .where(eq(countries.isActive, true))
      .orderBy(asc(countries.name)),
    currencies: await db
      .select({ code: currencies.code, name: currencies.name })
      .from(currencies)
      .orderBy(asc(currencies.code)),
  };
}
