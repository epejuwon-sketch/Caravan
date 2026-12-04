import "server-only";

import type { z } from "zod";

import { AppError } from "@/lib/errors";
import type { AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  acceptSource,
  addEvidenceClaim,
  addSource,
  listEvidenceClaims,
  listSourceChecks,
  listSources,
  rejectSource,
} from "@/modules/database/repositories/evidence";
import {
  replaceCriteria,
  type CriterionInput,
} from "@/modules/database/repositories/eligibility";
import {
  createOpportunity,
  findOpportunityById,
  listOpportunityStatusHistory,
  replaceOpportunityClassifications,
  searchPublishedOpportunities,
  transitionOpportunityStatus,
  updateOpportunityDraft,
  findPublishedOpportunityBySlug,
  type SearchPublishedOptions,
  type SearchPublishedResult,
  type PublishedOpportunityDetail,
} from "@/modules/database/repositories/opportunities";
import {
  addProviderSource,
  createProvider,
  updateProvider,
} from "@/modules/database/repositories/providers";
import type { Opportunity, OpportunityStatus } from "@/modules/database/schema";

import { checkInstrumentConsistency, deriveInstrument } from "./instrument";

import {
  classificationSchema,
  eligibilityCriteriaSchema,
  evidenceClaimSchema,
  opportunityDraftSchema,
  opportunitySourceSchema,
  opportunityUpdateSchema,
  providerInputSchema,
  providerSourceSchema,
  providerUpdateSchema,
  sourceReviewSchema,
} from "./validation";

/**
 * Management operations for the opportunity registry.
 *
 * Every write is validated, delegated to a repository that enforces an
 * internal access context, and recorded as an audit event. There is no HTTP
 * surface in this stage; the functions are the seam an admin console will use
 * in a later prompt.
 */

const CATALOGUE_PAGE_SIZE = 12;

/**
 * Zod emits `key?: T | undefined`; repository inputs use `key?: T` under
 * `exactOptionalPropertyTypes`. Dropping undefined keys at the boundary keeps
 * both contracts honest without loosening either one.
 */
function compact<T extends object>(value: object): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as T;
}

function parseInput<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(`${label} is invalid.`, {
      code: "BAD_REQUEST",
      details: {
        issues: result.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }
  return result.data;
}

export async function createProviderRecord(
  db: Database,
  context: AccessContext,
  input: unknown,
) {
  const parsed = parseInput(providerInputSchema, input, "Provider");
  const provider = await createProvider(
    db,
    context,
    compact<Parameters<typeof createProvider>[2]>(parsed),
  );

  await recordAuditEvent(db, {
    eventType: "provider.created",
    entityType: "funding_provider",
    entityId: provider.id,
    metadata: { slug: provider.slug, status: provider.status },
  });

  return provider;
}

export async function updateProviderRecord(
  db: Database,
  context: AccessContext,
  providerId: string,
  input: unknown,
) {
  const parsed = parseInput(providerUpdateSchema, input, "Provider update");
  const provider = await updateProvider(
    db,
    context,
    providerId,
    compact<Parameters<typeof updateProvider>[3]>(parsed),
  );

  await recordAuditEvent(db, {
    eventType: "provider.updated",
    entityType: "funding_provider",
    entityId: provider.id,
    metadata: {
      slug: provider.slug,
      status: provider.status,
      verificationStatus: provider.verificationStatus,
    },
  });

  return provider;
}

export async function recordProviderSource(
  db: Database,
  context: AccessContext,
  input: unknown,
) {
  const parsed = parseInput(providerSourceSchema, input, "Provider source");
  const source = await addProviderSource(
    db,
    context,
    compact<Parameters<typeof addProviderSource>[2]>(parsed),
  );

  await recordAuditEvent(db, {
    eventType: "provider.source_added",
    entityType: "funding_provider",
    entityId: parsed.providerId,
    metadata: { sourceType: source.sourceType },
  });

  return source;
}

export async function createOpportunityDraft(
  db: Database,
  context: AccessContext,
  input: unknown,
): Promise<Opportunity> {
  const parsed = parseInput(opportunityDraftSchema, input, "Opportunity");

  const instrumentError = checkInstrumentConsistency(
    parsed.opportunityType,
    parsed.financialInstrument,
  );
  if (instrumentError) {
    throw new AppError(instrumentError, { code: "BAD_REQUEST" });
  }

  const instrument =
    parsed.financialInstrument ??
    deriveInstrument(parsed.opportunityType, parsed.fundingStructure ?? null);

  const opportunity = await createOpportunity(
    db,
    context,
    compact<Parameters<typeof createOpportunity>[2]>({
      ...parsed,
      financialInstrument: instrument,
    }),
  );

  await recordAuditEvent(db, {
    eventType: "opportunity.created",
    entityType: "opportunity",
    entityId: opportunity.id,
    metadata: {
      slug: opportunity.slug,
      opportunityType: opportunity.opportunityType,
      status: opportunity.status,
    },
  });

  return opportunity;
}

export async function updateOpportunityDraftRecord(
  db: Database,
  context: AccessContext,
  opportunityId: string,
  input: unknown,
): Promise<Opportunity> {
  const parsed = parseInput(opportunityUpdateSchema, input, "Opportunity update");
  const opportunity = await updateOpportunityDraft(
    db,
    context,
    opportunityId,
    compact<Parameters<typeof updateOpportunityDraft>[3]>(parsed),
  );

  await recordAuditEvent(db, {
    eventType: "opportunity.updated",
    entityType: "opportunity",
    entityId: opportunity.id,
    metadata: { slug: opportunity.slug },
  });

  return opportunity;
}

export async function setOpportunityClassifications(
  db: Database,
  context: AccessContext,
  opportunityId: string,
  input: unknown,
): Promise<void> {
  const parsed = parseInput(classificationSchema, input, "Classification");
  await replaceOpportunityClassifications(
    db,
    context,
    opportunityId,
    compact<Parameters<typeof replaceOpportunityClassifications>[3]>(parsed),
  );

  await recordAuditEvent(db, {
    eventType: "opportunity.classified",
    entityType: "opportunity",
    entityId: opportunityId,
    metadata: {
      categories: parsed.categorySlugs?.length ?? 0,
      countries: parsed.countryCodes?.length ?? 0,
      beneficiaries: parsed.beneficiaryTypeSlugs?.length ?? 0,
      requiredDocuments: parsed.requiredDocumentSlugs?.length ?? 0,
    },
  });
}

export async function setOpportunityEligibility(
  db: Database,
  context: AccessContext,
  opportunityId: string,
  input: unknown,
) {
  const parsed = parseInput(eligibilityCriteriaSchema, input, "Eligibility criteria");
  const criteria = parsed.criteria.map(
    (criterion, index) =>
      ({
        ...criterion,
        sortOrder: criterion.sortOrder ?? index,
      }) as CriterionInput,
  );

  const saved = await replaceCriteria(db, context, opportunityId, criteria);

  await recordAuditEvent(db, {
    eventType: "opportunity.eligibility_replaced",
    entityType: "opportunity",
    entityId: opportunityId,
    metadata: { criteria: saved.length },
  });

  return saved;
}

export async function recordOpportunitySource(
  db: Database,
  context: AccessContext,
  input: unknown,
) {
  const parsed = parseInput(opportunitySourceSchema, input, "Source");
  const source = await addSource(
    db,
    context,
    compact<Parameters<typeof addSource>[2]>(parsed),
  );

  await recordAuditEvent(db, {
    eventType: "opportunity.source_added",
    entityType: "opportunity",
    entityId: parsed.opportunityId,
    metadata: {
      sourceType: source.sourceType,
      reliability: source.reliability,
    },
  });

  return source;
}

/**
 * Source acceptance is a human decision and is recorded as one: the repository
 * refuses a reviewer who is not an active, verified account, and the audit
 * event names that reviewer.
 */
export async function acceptOpportunitySource(
  db: Database,
  context: AccessContext,
  input: unknown,
) {
  const parsed = parseInput(sourceReviewSchema, input, "Source review");
  const source = await acceptSource(
    db,
    context,
    compact<Parameters<typeof acceptSource>[2]>(parsed),
  );

  await recordAuditEvent(db, {
    eventType: "opportunity.source_accepted",
    entityType: "opportunity",
    entityId: source.opportunityId,
    actorType: "user",
    actorUserId: parsed.reviewerUserId,
    metadata: { sourceId: source.id, sourceType: source.sourceType },
  });

  return source;
}

export async function rejectOpportunitySource(
  db: Database,
  context: AccessContext,
  input: unknown,
) {
  const parsed = parseInput(sourceReviewSchema, input, "Source review");
  const source = await rejectSource(
    db,
    context,
    compact<Parameters<typeof rejectSource>[2]>(parsed),
  );

  await recordAuditEvent(db, {
    eventType: "opportunity.source_rejected",
    entityType: "opportunity",
    entityId: source.opportunityId,
    actorType: "user",
    actorUserId: parsed.reviewerUserId,
    metadata: { sourceId: source.id, sourceType: source.sourceType },
  });

  return source;
}

export async function recordEvidenceClaim(
  db: Database,
  context: AccessContext,
  input: unknown,
) {
  const parsed = parseInput(evidenceClaimSchema, input, "Evidence claim");
  const evidence = await addEvidenceClaim(
    db,
    context,
    compact<Parameters<typeof addEvidenceClaim>[2]>(parsed),
  );

  await recordAuditEvent(db, {
    eventType: "opportunity.evidence_added",
    entityType: "opportunity",
    entityId: parsed.opportunityId,
    metadata: { claim: evidence.claim },
  });

  return evidence;
}

async function transition(
  db: Database,
  context: AccessContext,
  opportunityId: string,
  toStatus: OpportunityStatus,
  reason: string | null,
): Promise<Opportunity> {
  const updated = await transitionOpportunityStatus(db, context, {
    opportunityId,
    toStatus,
    actorType: "system",
    reason,
  });

  await recordAuditEvent(db, {
    eventType: "opportunity.status_changed",
    entityType: "opportunity",
    entityId: opportunityId,
    metadata: { toStatus },
  });

  return updated;
}

/**
 * A record needs at least one cited source before a reviewer looks at it. The
 * source does not have to be accepted yet; acceptance is a separate, human
 * decision recorded on the source row.
 */
export async function submitOpportunityForReview(
  db: Database,
  context: AccessContext,
  opportunityId: string,
): Promise<Opportunity> {
  const sources = await listSources(db, context, opportunityId);
  if (sources.length === 0) {
    throw new AppError("Add at least one source before submitting for review.", {
      code: "CONFLICT",
    });
  }

  return transition(db, context, opportunityId, "pending_review", "submitted for review");
}

export async function archiveOpportunity(
  db: Database,
  context: AccessContext,
  opportunityId: string,
  reason = "archived by an internal operator",
): Promise<Opportunity> {
  return transition(db, context, opportunityId, "archived", reason);
}

export interface CataloguePage {
  readonly result: SearchPublishedResult;
  readonly page: number;
  readonly pageCount: number;
}

/** Public catalogue read. Only published rows, only bound filter parameters. */
export async function getCatalogue(
  db: Database,
  options: SearchPublishedOptions & { readonly page?: number } = {},
): Promise<CataloguePage> {
  const page = Math.min(Math.max(options.page ?? 1, 1), 1000);
  const result = await searchPublishedOpportunities(db, {
    ...options,
    limit: CATALOGUE_PAGE_SIZE,
    offset: (page - 1) * CATALOGUE_PAGE_SIZE,
  });

  return {
    result,
    page,
    pageCount: Math.max(Math.ceil(result.total / CATALOGUE_PAGE_SIZE), 1),
  };
}

export async function getPublicOpportunity(
  db: Database,
  slug: string,
): Promise<PublishedOpportunityDetail | undefined> {
  return findPublishedOpportunityBySlug(db, slug);
}

export interface OpportunityProvenance {
  readonly opportunity: Opportunity;
  readonly sources: Awaited<ReturnType<typeof listSources>>;
  readonly sourceChecks: Awaited<ReturnType<typeof listSourceChecks>>;
  readonly evidence: Awaited<ReturnType<typeof listEvidenceClaims>>;
  readonly history: Awaited<ReturnType<typeof listOpportunityStatusHistory>>;
}

/**
 * Full internal record of why CARAVAN believes a listing. Never returned by a
 * public route: it includes pending sources, reviewer notes and evidence
 * excerpts.
 */
export async function getOpportunityProvenance(
  db: Database,
  context: AccessContext,
  opportunityId: string,
): Promise<OpportunityProvenance> {
  const opportunity = await findOpportunityById(db, context, opportunityId);
  if (!opportunity) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });

  const sources = await listSources(db, context, opportunityId);
  const sourceChecks = await Promise.all(
    sources.map((source) => listSourceChecks(db, context, source.id)),
  );
  const evidence = await listEvidenceClaims(db, context, opportunityId);
  const history = await listOpportunityStatusHistory(db, context, opportunityId);

  return {
    opportunity,
    sources,
    sourceChecks: sourceChecks.flat(),
    evidence,
    history,
  };
}
