import "server-only";

import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  denyPrivate,
  isSystemContext,
  requireSystemContext,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import {
  fundingProviders,
  opportunityBeneficiaryTypes,
  opportunityCategories,
  opportunityCountries,
  opportunityEvidence,
  opportunityFundingAmounts,
  opportunityRequiredDocuments,
  opportunitySources,
  opportunityStatusHistory,
  opportunities,
  type FinancialInstrument,
  type FundingStructure,
  type GeographicScope,
  type Opportunity,
  type OpportunityStatus,
  type OpportunityStatusHistoryRow,
  type OpportunityType,
} from "../schema";

export interface CreateOpportunityInput {
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly description: string;
  readonly providerId: string;
  readonly opportunityType: OpportunityType;
  readonly financialInstrument?: FinancialInstrument | null;
  readonly announcementAt?: Date | null;
  readonly opensAt?: Date | null;
  readonly closesAt?: Date | null;
  readonly rollingDeadline?: boolean;
  readonly programmeStartAt?: Date | null;
  readonly programmeEndAt?: Date | null;
  readonly deadlineTimezone?: string;
  readonly fundingMinMinor?: number | null;
  readonly fundingMaxMinor?: number | null;
  readonly fixedAwardMinor?: number | null;
  readonly fundingStructure?: FundingStructure | null;
  readonly cofundingRequired?: boolean | null;
  readonly matchingRequired?: boolean | null;
  readonly currencyCode?: string | null;
  readonly geographicScope?: GeographicScope;
  readonly geographicRestrictions?: string | null;
  readonly remoteParticipation?: boolean | null;
  readonly applicationInstructions?: string | null;
  readonly applicationUrl?: string | null;
  readonly informationUrl?: string | null;
  readonly categorySlugs?: readonly string[];
  readonly countryCodes?: readonly string[];
  readonly beneficiaryTypeSlugs?: readonly string[];
  readonly requiredDocumentSlugs?: readonly string[];
}

function moneyFields(input: CreateOpportunityInput) {
  return {
    fundingMinMinor: input.fundingMinMinor ?? null,
    fundingMaxMinor: input.fundingMaxMinor ?? null,
    fixedAwardMinor: input.fixedAwardMinor ?? null,
    currencyCode: input.currencyCode ?? null,
    ...(input.fundingStructure !== undefined
      ? { fundingStructure: input.fundingStructure }
      : {}),
    ...(input.cofundingRequired !== undefined
      ? { cofundingRequired: input.cofundingRequired }
      : {}),
    ...(input.matchingRequired !== undefined
      ? { matchingRequired: input.matchingRequired }
      : {}),
  };
}

/**
 * An archived provider is retired: a new listing must not be attributed to it.
 * Existing listings are untouched, so the relationship is preserved.
 */
async function requireActiveProvider(tx: Database, providerId: string): Promise<void> {
  const [provider] = await tx
    .select({ status: fundingProviders.status })
    .from(fundingProviders)
    .where(eq(fundingProviders.id, providerId))
    .limit(1);

  if (!provider) {
    throw new AppError("Funding provider not found.", { code: "NOT_FOUND" });
  }
  if (provider.status === "archived") {
    throw new AppError("An archived funding provider cannot take new opportunities.", {
      code: "CONFLICT",
    });
  }
}

/**
 * Creates a DRAFT opportunity with its classification sets.
 * Draft is the only status this function will write: publication goes through
 * `transitionOpportunityStatus` so the history and evidence rules apply.
 */
export async function createOpportunity(
  db: Database,
  context: AccessContext,
  input: CreateOpportunityInput,
): Promise<Opportunity> {
  // Discovery may only ever create a draft; it cannot update or transition one.
  requireSystemContext(context, ["admin_console", "background_job", "discovery"]);

  return db.transaction(async (tx) => {
    await requireActiveProvider(tx, input.providerId);

    const [row] = await tx
      .insert(opportunities)
      .values({
        slug: input.slug,
        title: input.title.trim(),
        summary: input.summary.trim(),
        description: input.description.trim(),
        providerId: input.providerId,
        opportunityType: input.opportunityType,
        financialInstrument: input.financialInstrument ?? null,
        status: "draft",
        announcementAt: input.announcementAt ?? null,
        opensAt: input.opensAt ?? null,
        closesAt: input.closesAt ?? null,
        ...(input.rollingDeadline !== undefined
          ? { rollingDeadline: input.rollingDeadline }
          : {}),
        programmeStartAt: input.programmeStartAt ?? null,
        programmeEndAt: input.programmeEndAt ?? null,
        ...(input.deadlineTimezone ? { deadlineTimezone: input.deadlineTimezone } : {}),
        ...moneyFields(input),
        ...(input.geographicScope ? { geographicScope: input.geographicScope } : {}),
        geographicRestrictions: input.geographicRestrictions ?? null,
        remoteParticipation: input.remoteParticipation ?? null,
        applicationInstructions: input.applicationInstructions ?? null,
        applicationUrl: input.applicationUrl ?? null,
        informationUrl: input.informationUrl ?? null,
      })
      .returning();

    if (!row)
      throw new AppError("Opportunity insert returned no row.", { code: "INTERNAL" });

    const categories = [...new Set(input.categorySlugs ?? [])];
    if (categories.length > 0) {
      await tx
        .insert(opportunityCategories)
        .values(
          categories.map((categorySlug) => ({ opportunityId: row.id, categorySlug })),
        );
    }

    const countries = [...new Set(input.countryCodes ?? [])];
    if (countries.length > 0) {
      await tx
        .insert(opportunityCountries)
        .values(countries.map((countryCode) => ({ opportunityId: row.id, countryCode })));
    }

    const beneficiaries = [...new Set(input.beneficiaryTypeSlugs ?? [])];
    if (beneficiaries.length > 0) {
      await tx.insert(opportunityBeneficiaryTypes).values(
        beneficiaries.map((applicantTypeSlug) => ({
          opportunityId: row.id,
          applicantTypeSlug,
        })),
      );
    }

    const documents = [...new Set(input.requiredDocumentSlugs ?? [])];
    if (documents.length > 0) {
      await tx.insert(opportunityRequiredDocuments).values(
        documents.map((documentCategorySlug) => ({
          opportunityId: row.id,
          documentCategorySlug,
        })),
      );
    }

    return row;
  });
}

export interface UpdateOpportunityDraftInput {
  readonly title?: string;
  readonly summary?: string;
  readonly description?: string;
  readonly providerId?: string;
  readonly opportunityType?: OpportunityType;
  readonly financialInstrument?: FinancialInstrument;
  readonly announcementAt?: Date | null;
  readonly opensAt?: Date | null;
  readonly closesAt?: Date | null;
  readonly rollingDeadline?: boolean;
  readonly programmeStartAt?: Date | null;
  readonly programmeEndAt?: Date | null;
  readonly deadlineTimezone?: string;
  readonly fundingMinMinor?: number | null;
  readonly fundingMaxMinor?: number | null;
  readonly fixedAwardMinor?: number | null;
  readonly fundingStructure?: FundingStructure | null;
  readonly cofundingRequired?: boolean | null;
  readonly matchingRequired?: boolean | null;
  readonly currencyCode?: string | null;
  readonly geographicScope?: GeographicScope;
  readonly geographicRestrictions?: string | null;
  readonly remoteParticipation?: boolean | null;
  readonly applicationInstructions?: string | null;
  readonly applicationUrl?: string | null;
  readonly informationUrl?: string | null;
}

/**
 * Edits an unpublished record. Published rows are immutable here: a correction
 * to a live listing must go through the lifecycle so the history reflects it.
 */
export async function updateOpportunityDraft(
  db: Database,
  context: AccessContext,
  opportunityId: string,
  input: UpdateOpportunityDraftInput,
): Promise<Opportunity> {
  requireSystemContext(context, ["admin_console"]);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: opportunities.status })
      .from(opportunities)
      .where(eq(opportunities.id, opportunityId))
      .for("update");

    if (!current) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
    if (current.status !== "draft" && current.status !== "rejected") {
      throw new AppError("Only a draft or rejected opportunity can be edited.", {
        code: "CONFLICT",
      });
    }

    const [updated] = await tx
      .update(opportunities)
      .set({
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(input.summary !== undefined ? { summary: input.summary.trim() } : {}),
        ...(input.description !== undefined
          ? { description: input.description.trim() }
          : {}),
        ...(input.providerId !== undefined ? { providerId: input.providerId } : {}),
        ...(input.opportunityType !== undefined
          ? { opportunityType: input.opportunityType }
          : {}),
        ...(input.financialInstrument !== undefined
          ? { financialInstrument: input.financialInstrument }
          : {}),
        ...(input.announcementAt !== undefined
          ? { announcementAt: input.announcementAt }
          : {}),
        ...(input.opensAt !== undefined ? { opensAt: input.opensAt } : {}),
        ...(input.closesAt !== undefined ? { closesAt: input.closesAt } : {}),
        ...(input.rollingDeadline !== undefined
          ? { rollingDeadline: input.rollingDeadline }
          : {}),
        ...(input.programmeStartAt !== undefined
          ? { programmeStartAt: input.programmeStartAt }
          : {}),
        ...(input.programmeEndAt !== undefined
          ? { programmeEndAt: input.programmeEndAt }
          : {}),
        ...(input.deadlineTimezone !== undefined
          ? { deadlineTimezone: input.deadlineTimezone }
          : {}),
        ...(input.fundingMinMinor !== undefined
          ? { fundingMinMinor: input.fundingMinMinor }
          : {}),
        ...(input.fundingMaxMinor !== undefined
          ? { fundingMaxMinor: input.fundingMaxMinor }
          : {}),
        ...(input.fixedAwardMinor !== undefined
          ? { fixedAwardMinor: input.fixedAwardMinor }
          : {}),
        ...(input.fundingStructure !== undefined
          ? { fundingStructure: input.fundingStructure }
          : {}),
        ...(input.cofundingRequired !== undefined
          ? { cofundingRequired: input.cofundingRequired }
          : {}),
        ...(input.matchingRequired !== undefined
          ? { matchingRequired: input.matchingRequired }
          : {}),
        ...(input.currencyCode !== undefined ? { currencyCode: input.currencyCode } : {}),
        ...(input.geographicScope !== undefined
          ? { geographicScope: input.geographicScope }
          : {}),
        ...(input.geographicRestrictions !== undefined
          ? { geographicRestrictions: input.geographicRestrictions }
          : {}),
        ...(input.remoteParticipation !== undefined
          ? { remoteParticipation: input.remoteParticipation }
          : {}),
        ...(input.applicationInstructions !== undefined
          ? { applicationInstructions: input.applicationInstructions }
          : {}),
        ...(input.applicationUrl !== undefined
          ? { applicationUrl: input.applicationUrl }
          : {}),
        ...(input.informationUrl !== undefined
          ? { informationUrl: input.informationUrl }
          : {}),
      })
      .where(eq(opportunities.id, opportunityId))
      .returning();

    if (!updated)
      throw new AppError("Opportunity update returned no row.", { code: "INTERNAL" });
    return updated;
  });
}

export interface ReplaceClassificationsInput {
  readonly categorySlugs?: readonly string[];
  readonly countryCodes?: readonly string[];
  readonly beneficiaryTypeSlugs?: readonly string[];
  readonly requiredDocumentSlugs?: readonly string[];
}

/**
 * Replaces the classification sets for an unpublished opportunity. Each set is
 * only touched when supplied, so a caller can update one dimension without
 * clearing the others.
 */
export async function replaceOpportunityClassifications(
  db: Database,
  context: AccessContext,
  opportunityId: string,
  input: ReplaceClassificationsInput,
): Promise<void> {
  requireSystemContext(context, ["admin_console"]);

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: opportunities.status })
      .from(opportunities)
      .where(eq(opportunities.id, opportunityId))
      .for("update");

    if (!current) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
    if (current.status !== "draft" && current.status !== "rejected") {
      throw new AppError("Classification can only change before review.", {
        code: "CONFLICT",
      });
    }

    if (input.categorySlugs) {
      const slugs = [...new Set(input.categorySlugs)];
      await tx
        .delete(opportunityCategories)
        .where(eq(opportunityCategories.opportunityId, opportunityId));
      if (slugs.length > 0) {
        await tx
          .insert(opportunityCategories)
          .values(slugs.map((categorySlug) => ({ opportunityId, categorySlug })));
      }
    }

    if (input.countryCodes) {
      const codes = [...new Set(input.countryCodes)];
      await tx
        .delete(opportunityCountries)
        .where(eq(opportunityCountries.opportunityId, opportunityId));
      if (codes.length > 0) {
        await tx
          .insert(opportunityCountries)
          .values(codes.map((countryCode) => ({ opportunityId, countryCode })));
      }
    }

    if (input.beneficiaryTypeSlugs) {
      const slugs = [...new Set(input.beneficiaryTypeSlugs)];
      await tx
        .delete(opportunityBeneficiaryTypes)
        .where(eq(opportunityBeneficiaryTypes.opportunityId, opportunityId));
      if (slugs.length > 0) {
        await tx
          .insert(opportunityBeneficiaryTypes)
          .values(
            slugs.map((applicantTypeSlug) => ({ opportunityId, applicantTypeSlug })),
          );
      }
    }
  });
}

/**
 * Drafts and records under review are private. A user actor sees only a
 * PUBLISHED row; anything else is reported as missing.
 */
export async function findOpportunityById(
  db: Database,
  context: AccessContext,
  opportunityId: string,
): Promise<Opportunity | undefined> {
  const [row] = await db
    .select()
    .from(opportunities)
    .where(eq(opportunities.id, opportunityId))
    .limit(1);

  if (!row) return undefined;
  if (!isSystemContext(context) && row.status !== "published") denyPrivate();
  return row;
}

export async function findOpportunityBySlug(
  db: Database,
  context: AccessContext,
  slug: string,
): Promise<Opportunity | undefined> {
  const [row] = await db
    .select()
    .from(opportunities)
    .where(eq(opportunities.slug, slug))
    .limit(1);

  if (!row) return undefined;
  if (!isSystemContext(context) && row.status !== "published") denyPrivate();
  return row;
}

export interface PublishedOpportunitySummary {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly providerName: string;
  readonly providerSlug: string;
  readonly opportunityType: OpportunityType;
  readonly fundingStructure: FundingStructure | null;
  readonly closesAt: Date | null;
  readonly rollingDeadline: boolean;
  readonly opensAt: Date | null;
  readonly lastSourceCheckedAt: Date | null;
  readonly currencyCode: string | null;
  readonly fundingMinMinor: number | null;
  readonly fundingMaxMinor: number | null;
  readonly fixedAwardMinor: number | null;
  readonly publishedAt: Date | null;
}

export interface SearchPublishedOptions {
  readonly query?: string;
  readonly categorySlug?: string;
  readonly countryCode?: string;
  readonly beneficiaryTypeSlug?: string;
  readonly fundingStructure?: FundingStructure;
  readonly financialInstrument?: FinancialInstrument;
  readonly limit?: number;
  readonly offset?: number;
  readonly closingAfter?: Date;
}

export interface SearchPublishedResult {
  readonly items: PublishedOpportunitySummary[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

/**
 * Public search. Only PUBLISHED rows are returned. Every filter is a bound
 * parameter, the page size is clamped, and ordering is stable so pagination
 * cannot repeat or skip rows.
 */
export async function searchPublishedOpportunities(
  db: Database,
  options: SearchPublishedOptions = {},
): Promise<SearchPublishedResult> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const offset = Math.max(options.offset ?? 0, 0);

  const conditions = [eq(opportunities.status, "published")];

  if (options.query) {
    // `%` and `_` are wildcards in LIKE; a search for "100%" must not match
    // everything.
    const term = options.query.trim().replace(/[\\%_]/g, (character) => `\\${character}`);
    const pattern = `%${term}%`;
    const match = or(
      ilike(opportunities.title, pattern),
      ilike(opportunities.summary, pattern),
      ilike(fundingProviders.officialName, pattern),
    );
    if (match) conditions.push(match);
  }
  if (options.closingAfter) {
    conditions.push(gte(opportunities.closesAt, options.closingAfter));
  }
  if (options.categorySlug) {
    conditions.push(
      sql`exists (select 1 from ${opportunityCategories} c where c.opportunity_id = ${opportunities.id} and c.category_slug = ${options.categorySlug})`,
    );
  }
  if (options.countryCode) {
    conditions.push(
      sql`exists (select 1 from ${opportunityCountries} c where c.opportunity_id = ${opportunities.id} and c.country_code = ${options.countryCode})`,
    );
  }
  if (options.beneficiaryTypeSlug) {
    conditions.push(
      sql`exists (select 1 from ${opportunityBeneficiaryTypes} b where b.opportunity_id = ${opportunities.id} and b.applicant_type_slug = ${options.beneficiaryTypeSlug})`,
    );
  }
  if (options.fundingStructure) {
    conditions.push(eq(opportunities.fundingStructure, options.fundingStructure));
  }
  if (options.financialInstrument) {
    conditions.push(eq(opportunities.financialInstrument, options.financialInstrument));
  }

  const where = and(...conditions);

  const items = await db
    .select({
      id: opportunities.id,
      slug: opportunities.slug,
      title: opportunities.title,
      summary: opportunities.summary,
      providerName: fundingProviders.displayName,
      providerSlug: fundingProviders.slug,
      opportunityType: opportunities.opportunityType,
      fundingStructure: opportunities.fundingStructure,
      closesAt: opportunities.closesAt,
      rollingDeadline: opportunities.rollingDeadline,
      opensAt: opportunities.opensAt,
      lastSourceCheckedAt: opportunities.lastSourceCheckedAt,
      currencyCode: opportunities.currencyCode,
      fundingMinMinor: opportunities.fundingMinMinor,
      fundingMaxMinor: opportunities.fundingMaxMinor,
      fixedAwardMinor: opportunities.fixedAwardMinor,
      publishedAt: opportunities.publishedAt,
    })
    .from(opportunities)
    .innerJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
    .where(where)
    .orderBy(desc(opportunities.publishedAt), asc(opportunities.id))
    .limit(limit)
    .offset(offset);

  const [totalRow] = await db
    .select({ value: count() })
    .from(opportunities)
    .innerJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
    .where(where);

  return { items, total: totalRow?.value ?? 0, limit, offset };
}

export interface PublishedOpportunitySource {
  readonly url: string;
  readonly title: string;
  readonly sourceType: string;
  readonly lastCheckedAt: Date;
}

export interface PublishedOpportunityDetail extends Opportunity {
  readonly provider: {
    readonly name: string;
    readonly slug: string;
    readonly websiteUrl: string;
    readonly description: string | null;
    readonly typeSlug: string;
    readonly countryCode: string | null;
  };
  readonly categorySlugs: string[];
  readonly countryCodes: string[];
  readonly beneficiaryTypeSlugs: string[];
  readonly requiredDocumentSlugs: string[];
  /** Document requirements as the funder states them, for the applicant to read. */
  readonly documentRequirements: readonly PublishedDocumentRequirement[];
  /** Funding statements, each with the wording it was read from. */
  readonly fundingStatements: readonly PublishedFundingStatement[];
  readonly sources: PublishedOpportunitySource[];
}

export interface PublishedDocumentRequirement {
  readonly categorySlug: string;
  readonly applicantTypeSlug: string | null;
  readonly label: string | null;
  readonly description: string | null;
  readonly mandatory: boolean;
  readonly acceptedFormats: readonly string[];
  readonly requiresExpiry: boolean;
  readonly requiresVerification: boolean;
}

export interface PublishedFundingStatement {
  readonly kind: string;
  /** Null for a rate statement, which carries `basisPoints` instead. */
  readonly amountMinor: number | null;
  readonly basisPoints: number | null;
  readonly currencyCode: string | null;
  readonly beneficiaryCategory: string | null;
  readonly qualifier: string | null;
  readonly period: string | null;
  readonly awardCount: number | null;
  /** The publisher's own name for the tier this figure belongs to. */
  readonly tierLabel: string | null;
  readonly sourceWording: string;
}

/**
 * Public detail read. Returns only a PUBLISHED record, joins public provider
 * fields, and exposes only human-accepted sources. Drafts, review notes and
 * pending evidence never leave this function.
 */
export async function findPublishedOpportunityBySlug(
  db: Database,
  slug: string,
): Promise<PublishedOpportunityDetail | undefined> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(opportunities)
      .innerJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
      .where(and(eq(opportunities.slug, slug), eq(opportunities.status, "published")))
      .limit(1);

    if (!row) return undefined;
    const opportunity = row.opportunities;
    const provider = row.funding_providers;

    const categories = await tx
      .select({ slug: opportunityCategories.categorySlug })
      .from(opportunityCategories)
      .where(eq(opportunityCategories.opportunityId, opportunity.id))
      .orderBy(asc(opportunityCategories.categorySlug));

    const countries = await tx
      .select({ code: opportunityCountries.countryCode })
      .from(opportunityCountries)
      .where(eq(opportunityCountries.opportunityId, opportunity.id))
      .orderBy(asc(opportunityCountries.countryCode));

    const beneficiaries = await tx
      .select({ slug: opportunityBeneficiaryTypes.applicantTypeSlug })
      .from(opportunityBeneficiaryTypes)
      .where(eq(opportunityBeneficiaryTypes.opportunityId, opportunity.id))
      .orderBy(asc(opportunityBeneficiaryTypes.applicantTypeSlug));

    const documents = await tx
      .select({
        slug: opportunityRequiredDocuments.documentCategorySlug,
        applicantTypeSlug: opportunityRequiredDocuments.applicantTypeSlug,
        label: opportunityRequiredDocuments.label,
        description: opportunityRequiredDocuments.description,
        mandatory: opportunityRequiredDocuments.mandatory,
        acceptedFormats: opportunityRequiredDocuments.acceptedFormats,
        requiresExpiry: opportunityRequiredDocuments.requiresExpiry,
        requiresVerification: opportunityRequiredDocuments.requiresVerification,
      })
      .from(opportunityRequiredDocuments)
      .where(eq(opportunityRequiredDocuments.opportunityId, opportunity.id))
      .orderBy(
        asc(opportunityRequiredDocuments.sortOrder),
        asc(opportunityRequiredDocuments.documentCategorySlug),
      );

    // A statement the review has not accepted, or has rejected, is not shown on
    // a public page. Only an accepted claim, or a statement a reviewer entered
    // by hand with no claim attached, can be read by an applicant.
    const statements = await tx
      .select({
        kind: opportunityFundingAmounts.kind,
        amountMinor: opportunityFundingAmounts.amountMinor,
        basisPoints: opportunityFundingAmounts.basisPoints,
        currencyCode: opportunityFundingAmounts.currencyCode,
        beneficiaryCategory: opportunityFundingAmounts.beneficiaryCategory,
        qualifier: opportunityFundingAmounts.qualifier,
        period: opportunityFundingAmounts.period,
        awardCount: opportunityFundingAmounts.awardCount,
        tierLabel: opportunityFundingAmounts.tierLabel,
        sourceWording: opportunityFundingAmounts.sourceWording,
      })
      .from(opportunityFundingAmounts)
      .leftJoin(
        opportunityEvidence,
        eq(opportunityEvidence.id, opportunityFundingAmounts.evidenceId),
      )
      .where(
        and(
          eq(opportunityFundingAmounts.opportunityId, opportunity.id),
          or(
            isNull(opportunityFundingAmounts.evidenceId),
            eq(opportunityEvidence.status, "accepted"),
          ),
        ),
      )
      .orderBy(asc(opportunityFundingAmounts.sortOrder));

    const sources = await tx
      .select({
        url: opportunitySources.sourceUrl,
        title: opportunitySources.sourceTitle,
        sourceType: opportunitySources.sourceType,
        lastCheckedAt: opportunitySources.lastCheckedAt,
      })
      .from(opportunitySources)
      .where(
        and(
          eq(opportunitySources.opportunityId, opportunity.id),
          eq(opportunitySources.status, "accepted"),
        ),
      )
      .orderBy(asc(opportunitySources.retrievedAt));

    return {
      ...opportunity,
      provider: {
        name: provider.displayName,
        slug: provider.slug,
        websiteUrl: provider.officialWebsiteUrl,
        description: provider.description,
        typeSlug: provider.providerTypeSlug,
        countryCode: provider.countryCode,
      },
      categorySlugs: categories.map((entry) => entry.slug),
      countryCodes: countries.map((entry) => entry.code),
      beneficiaryTypeSlugs: beneficiaries.map((entry) => entry.slug),
      requiredDocumentSlugs: documents.map((entry) => entry.slug),
      documentRequirements: documents.map((entry) => ({
        categorySlug: entry.slug,
        applicantTypeSlug: entry.applicantTypeSlug,
        label: entry.label,
        description: entry.description,
        mandatory: entry.mandatory,
        acceptedFormats: entry.acceptedFormats,
        requiresExpiry: entry.requiresExpiry,
        requiresVerification: entry.requiresVerification,
      })),
      fundingStatements: statements,
      sources,
    };
  });
}

/**
 * Workflow edges. Authorisation (who may make a move) is enforced by the
 * caller's access context; this map only prevents structurally invalid jumps
 * such as DRAFT -> PUBLISHED.
 */
const ALLOWED_TRANSITIONS: Record<OpportunityStatus, readonly OpportunityStatus[]> = {
  draft: ["pending_review", "rejected", "archived"],
  pending_review: ["verified", "rejected", "draft"],
  // A verified record returns to review when its source changes materially.
  verified: ["published", "rejected", "archived", "pending_review"],
  // A published record leaves public view when suspended or withdrawn.
  published: ["expired", "archived", "suspended", "withdrawn"],
  suspended: ["published", "pending_review", "archived", "withdrawn"],
  withdrawn: ["archived"],
  rejected: ["draft", "archived"],
  expired: ["archived"],
  archived: ["draft"],
};

export function isTransitionAllowed(
  from: OpportunityStatus,
  to: OpportunityStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export interface TransitionOpportunityInput {
  readonly opportunityId: string;
  readonly toStatus: OpportunityStatus;
  readonly actorType: "user" | "system" | "automation";
  readonly actorUserId?: string | null;
  readonly evidenceId?: string | null;
  readonly reason?: string | null;
}

/**
 * Applies a status change and appends the history row in one transaction.
 * Database rules reject VERIFIED/PUBLISHED without a human actor and reject
 * PUBLISHED without accepted source evidence.
 */
export async function transitionOpportunityStatus(
  db: Database,
  context: AccessContext,
  input: TransitionOpportunityInput,
): Promise<Opportunity> {
  requireSystemContext(context, ["admin_console", "background_job"]);

  // Verification and publication are human decisions. A system context may
  // expire, suspend or archive, but it may never assert that a person approved.
  if (
    (input.toStatus === "verified" || input.toStatus === "published") &&
    input.actorType !== "user"
  ) {
    throw new AppError("Verification and publication require a named human actor.", {
      code: "FORBIDDEN",
    });
  }

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, input.opportunityId))
      .for("update");

    if (!current) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
    if (current.status === input.toStatus) {
      throw new AppError(`Opportunity is already ${input.toStatus}.`, {
        code: "CONFLICT",
      });
    }
    if (!isTransitionAllowed(current.status, input.toStatus)) {
      throw new AppError(
        `Cannot move an opportunity from ${current.status} to ${input.toStatus}.`,
        {
          code: "CONFLICT",
        },
      );
    }

    const now = new Date();
    const publishedAt =
      input.toStatus === "published" ? (current.publishedAt ?? now) : current.publishedAt;

    const [updated] = await tx
      .update(opportunities)
      .set({
        status: input.toStatus,
        publishedAt,
        archivedAt: input.toStatus === "archived" ? (current.archivedAt ?? now) : null,
      })
      .where(eq(opportunities.id, input.opportunityId))
      .returning();

    if (!updated)
      throw new AppError("Opportunity update returned no row.", { code: "INTERNAL" });

    await tx.insert(opportunityStatusHistory).values({
      opportunityId: input.opportunityId,
      fromStatus: current.status,
      toStatus: input.toStatus,
      actorType: input.actorType,
      actorUserId: input.actorUserId ?? null,
      evidenceId: input.evidenceId ?? null,
      reason: input.reason ?? null,
    });

    return updated;
  });
}

export async function listOpportunityStatusHistory(
  db: Database,
  context: AccessContext,
  opportunityId: string,
): Promise<OpportunityStatusHistoryRow[]> {
  requireSystemContext(context, ["admin_console", "background_job"]);

  return db
    .select()
    .from(opportunityStatusHistory)
    .where(eq(opportunityStatusHistory.opportunityId, opportunityId))
    .orderBy(desc(opportunityStatusHistory.createdAt));
}

/** Marks published opportunities whose deadline has passed as EXPIRED. */
export async function expireDueOpportunities(
  db: Database,
  context: AccessContext,
  now: Date = new Date(),
): Promise<number> {
  requireSystemContext(context, ["background_job"]);

  return db.transaction(async (tx) => {
    const due = await tx
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.status, "published"),
          sql`${opportunities.closesAt} is not null`,
          sql`${opportunities.closesAt} < ${now.toISOString()}`,
        ),
      )
      .for("update");

    for (const row of due) {
      await tx
        .update(opportunities)
        .set({ status: "expired" })
        .where(eq(opportunities.id, row.id));
      await tx.insert(opportunityStatusHistory).values({
        opportunityId: row.id,
        fromStatus: "published",
        toStatus: "expired",
        actorType: "system",
        reason: "closing date passed",
      });
    }

    return due.length;
  });
}

/** Slugs already used by any opportunity, for duplicate detection. */
export async function findOpportunitySlugs(
  db: Database,
  context: AccessContext,
  slugs: readonly string[],
): Promise<string[]> {
  requireSystemContext(context, ["admin_console", "background_job"]);
  if (slugs.length === 0) return [];

  const rows = await db
    .select({ slug: opportunities.slug })
    .from(opportunities)
    .where(inArray(opportunities.slug, [...slugs]));
  return rows.map((row) => row.slug);
}
