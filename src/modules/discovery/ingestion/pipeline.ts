import "server-only";

import { eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { requireSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import {
  applicantTypes,
  countries,
  currencies,
  fundingCategories,
  fundingProviders,
  opportunities,
  opportunitySources,
  type DiscoveryRun,
  type DiscoverySource,
} from "@/modules/database/schema";
import * as repo from "@/modules/database/repositories";

import {
  discoverDocuments,
  type ConnectorMethod,
  type ConnectorStrategy,
} from "../connectors";
import { connectorForRetrievalMethod } from "../connectors/registry";
import { documentFromFeedItem, documentFromHtml } from "../extraction/document";
import {
  evaluatePublisherPage,
  matchesOpportunityUrl,
  publisherRuleForSource,
  type PublisherPage,
} from "../publishers";
import { assessCandidate } from "../publishers/quality";
import { isRefusedPageType } from "../publishers/page-type";
import type { PublisherRule } from "../publishers/types";
import { recordSourceFailure, recordSourceSuccess } from "../governance/health";
import {
  extractOpportunity,
  isFound,
  locateExcerpt,
  type ExtractedOpportunity,
  type FundingRate,
  type FundingTier,
  type SourceDocument,
} from "../extraction/extract";
import type { PublisherContent } from "../publishers/content";
import {
  assessDuplicate,
  type ExistingOpportunityIdentity,
} from "../deduplication/match";
import { isoDateToDate } from "../normalisation/date";
import { instrumentForType, structureForType } from "@/modules/opportunities/instrument";
import { canonicaliseUrl } from "../normalisation/url";
import {
  normaliseProviderName,
  normaliseWhitespace,
  sha256Hex,
  slugWithSuffix,
  truncate,
} from "../normalisation/text";
import type { Fetcher } from "../retrieval/fetcher";
import { RetrievalError } from "../retrieval/http-client";
import { isHostAllowed } from "../retrieval/url-safety";
import type { CandidateDraft } from "../schemas";
import * as discoveryRepo from "../repositories";

/**
 * The ingestion pipeline.
 *
 * A run reads one registered source, turns what it finds into candidates, and
 * - only when nothing already covers the opportunity - creates a DRAFT with a
 * pending source and unaccepted claims. It cannot verify, publish, update or
 * delete an opportunity, and it never touches an existing record because of a
 * match. Everything it writes is attributable to the run and the URL it read.
 */

export interface PipelineDependencies {
  readonly fetcher: Fetcher;
  readonly now?: () => Date;
}

export interface RunSourceOptions {
  readonly trigger: "manual" | "schedule" | "admin";
  readonly requestId?: string | null;
  readonly dryRun?: boolean;
  readonly maxDocuments?: number;
}

export interface RunSourceResult {
  readonly run: DiscoveryRun;
  readonly status: "succeeded" | "partial" | "failed";
  readonly counts: discoveryRepo.RunCounts;
}

const HARD_MAX_DOCUMENTS = 25;

/**
 * The financial instrument is a separate column from the funding structure.
 * A loan stays a loan here even though its structure is "loan"; a competition
 * is a prize award, never a grant.
 */
export interface Vocabulary {
  readonly categories: ReadonlySet<string>;
  readonly applicantTypes: ReadonlySet<string>;
  readonly countries: ReadonlySet<string>;
  readonly currencies: ReadonlySet<string>;
}

export async function loadVocabulary(db: Database): Promise<Vocabulary> {
  const [categories, applicants, countryRows, currencyRows] = await Promise.all([
    db.select({ slug: fundingCategories.slug }).from(fundingCategories),
    db.select({ slug: applicantTypes.slug }).from(applicantTypes),
    db.select({ code: countries.code }).from(countries),
    db.select({ code: currencies.code }).from(currencies),
  ]);
  return {
    categories: new Set(categories.map((row) => row.slug)),
    applicantTypes: new Set(applicants.map((row) => row.slug)),
    countries: new Set(countryRows.map((row) => row.code)),
    currencies: new Set(currencyRows.map((row) => row.code)),
  };
}

export async function loadExistingIdentities(
  db: Database,
): Promise<ExistingOpportunityIdentity[]> {
  const rows = await db
    .select({
      id: opportunities.id,
      title: opportunities.title,
      applicationUrl: opportunities.applicationUrl,
      providerName: fundingProviders.officialName,
    })
    .from(opportunities)
    .innerJoin(fundingProviders, eq(opportunities.providerId, fundingProviders.id))
    .limit(1000);

  const sources = await db
    .select({
      opportunityId: opportunitySources.opportunityId,
      sourceUrl: opportunitySources.sourceUrl,
      canonicalUrl: opportunitySources.canonicalUrl,
      sectionKey: opportunitySources.sectionKey,
    })
    .from(opportunitySources)
    .limit(5000);

  const byOpportunity = new Map<string, { url: string; sectionKey: string }[]>();
  for (const source of sources) {
    const list = byOpportunity.get(source.opportunityId) ?? [];
    list.push({
      url: source.canonicalUrl ?? source.sourceUrl,
      sectionKey: source.sectionKey,
    });
    byOpportunity.set(source.opportunityId, list);
  }

  return rows.map((row) => {
    const own = byOpportunity.get(row.id) ?? [];
    return {
      id: row.id,
      canonicalUrls: own.map((entry) => entry.url),
      sectionKeys: own.map((entry) => entry.sectionKey),
      title: row.title,
      providerName: row.providerName,
      applicationUrl: row.applicationUrl,
    };
  });
}

function providerFor(extraction: ExtractedOpportunity, source: DiscoverySource): string {
  return isFound(extraction.providerName) ? extraction.providerName.value : source.name;
}

async function ensureProvider(
  db: Database,
  context: AccessContext,
  source: DiscoverySource,
  extraction: ExtractedOpportunity,
): Promise<string> {
  const name = providerFor(extraction, source);
  const normalised = normaliseProviderName(name);

  const [existing] = await db
    .select({ id: fundingProviders.id })
    .from(fundingProviders)
    .where(eq(fundingProviders.normalisedName, normalised))
    .limit(1);
  if (existing) return existing.id;

  const slug = slugWithSuffix(name, sha256Hex(normalised).slice(0, 8), 111);
  try {
    const provider = await repo.createProvider(db, context, {
      slug,
      officialName: truncate(name, 200),
      providerTypeSlug: "other",
      officialWebsiteUrl: `${new URL(source.baseUrl).origin}/`,
      countryCode: source.countryCode,
    });
    return provider.id;
  } catch (error) {
    // A concurrent run may have created the same provider between the lookup
    // and the insert; re-read instead of failing the candidate.
    const [raced] = await db
      .select({ id: fundingProviders.id })
      .from(fundingProviders)
      .where(eq(fundingProviders.normalisedName, normalised))
      .limit(1);
    if (raced) return raced.id;
    throw error;
  }
}

export function fundingFields(extraction: ExtractedOpportunity) {
  const currencyCode = isFound(extraction.funding.currencyCode)
    ? extraction.funding.currencyCode.value
    : null;
  const kind = isFound(extraction.funding.kind) ? extraction.funding.kind.value : null;

  // An amount without a stated currency is left out entirely: inventing NGN
  // because the source is Nigerian would misstate the award.
  if (!currencyCode) {
    return {
      currencyCode: null,
      fundingMinMinor: null,
      fundingMaxMinor: null,
      fixedAwardMinor: null,
    };
  }

  if (kind === "fixed" && isFound(extraction.funding.fixedMinor)) {
    return {
      currencyCode,
      fundingMinMinor: null,
      fundingMaxMinor: null,
      fixedAwardMinor: extraction.funding.fixedMinor.value,
    };
  }
  if (
    kind === "range" &&
    isFound(extraction.funding.minMinor) &&
    isFound(extraction.funding.maxMinor)
  ) {
    return {
      currencyCode,
      fundingMinMinor: extraction.funding.minMinor.value,
      fundingMaxMinor: extraction.funding.maxMinor.value,
      fixedAwardMinor: null,
    };
  }
  if (kind === "min" && isFound(extraction.funding.minMinor)) {
    return {
      currencyCode,
      fundingMinMinor: extraction.funding.minMinor.value,
      fundingMaxMinor: null,
      fixedAwardMinor: null,
    };
  }
  if (kind === "max" && isFound(extraction.funding.maxMinor)) {
    return {
      currencyCode,
      fundingMinMinor: null,
      fundingMaxMinor: extraction.funding.maxMinor.value,
      fixedAwardMinor: null,
    };
  }
  return {
    currencyCode,
    fundingMinMinor: null,
    fundingMaxMinor: null,
    fixedAwardMinor: null,
  };
}

interface PageUnit {
  readonly document: SourceDocument;
  readonly content: PublisherContent | null;
  readonly tiers: readonly FundingTier[];
  readonly rates: readonly FundingRate[];
  /** Empty when the page is one record; the call's key when it is not. */
  readonly sectionKey: string;
  readonly sectionLabel: string | null;
  readonly contentSha256: string;
}

function buildCandidateDraft(
  document: SourceDocument,
  extraction: ExtractedOpportunity,
  contentSha256: string,
  httpStatus: number | null,
): CandidateDraft {
  const canonicalUrl = canonicaliseUrl(document.url) ?? document.url;
  const title = isFound(extraction.title) ? extraction.title.value : null;
  const description = isFound(extraction.description)
    ? extraction.description.value
    : null;
  const extractionStatus =
    title !== null && description !== null
      ? "extracted"
      : title !== null
        ? "partial"
        : "failed";

  return {
    originalUrl: document.url,
    canonicalUrl,
    title,
    providerName: isFound(extraction.providerName) ? extraction.providerName.value : null,
    httpStatus,
    contentSha256,
    extractionMethod: "html",
    extractionStatus,
    evidenceExcerpt: extraction.excerpt.length > 0 ? extraction.excerpt : null,
    extracted: { ...extraction, warnings: [...extraction.warnings] },
  };
}

/**
 * Records each named tier as its own pair of figures.
 *
 * A tiered programme keeps one row per tier: collapsing eight tiers into one
 * "range" would state a range the publisher never gave. Rows never overwrite
 * the opportunity's normalised amounts; a reviewer decides what they mean.
 */
async function recordFundingTiers(
  db: Database,
  context: AccessContext,
  opportunityId: string,
  evidenceId: string | null,
  tiers: ExtractedOpportunity["funding"]["tiers"],
): Promise<void> {
  let order = 0;
  for (const tier of tiers) {
    const label = truncate(tier.label, 120);
    await repo.addFundingAmount(db, context, {
      opportunityId,
      kind: "minimum",
      amountMinor: tier.minMinor,
      currencyCode: tier.currencyCode,
      tierLabel: label,
      qualifier: tier.perUnit,
      sourceWording: truncate(tier.wording, 300),
      evidenceId,
      sortOrder: order++,
    });
    await repo.addFundingAmount(db, context, {
      opportunityId,
      kind: "maximum",
      amountMinor: tier.maxMinor,
      currencyCode: tier.currencyCode,
      tierLabel: label,
      qualifier: tier.perUnit,
      sourceWording: truncate(tier.wording, 300),
      evidenceId,
      sortOrder: order++,
    });
  }
}

export interface DraftContext {
  readonly db: Database;
  readonly context: AccessContext;
  readonly source: DiscoverySource;
  readonly vocabulary: Vocabulary;
  readonly canonicalUrl: string;
  readonly document: SourceDocument;
  readonly extraction: ExtractedOpportunity;
  readonly contentSha256: string;
  /** Which call on the page, when the page states several. */
  readonly sectionKey?: string;
  readonly sectionLabel?: string | null;
  readonly now: Date;
}

export async function createDraftFromCandidate(
  draft: DraftContext,
): Promise<string | null> {
  const { db, context, source, vocabulary, extraction, document, canonicalUrl } = draft;
  const title = isFound(extraction.title) ? extraction.title.value : null;
  if (!title) return null;

  const providerId = await ensureProvider(db, context, source, extraction);
  const providerName = providerFor(extraction, source);
  const slug = slugWithSuffix(
    `${providerName} ${title}`,
    sha256Hex(canonicalUrl).slice(0, 8),
  );

  const existing = await repo.findOpportunityBySlug(db, context, slug);
  if (existing) return existing.id;

  const deadline = isFound(extraction.deadline)
    ? isoDateToDate(extraction.deadline.value, true)
    : null;
  const opensAt = isFound(extraction.opensAt)
    ? isoDateToDate(extraction.opensAt.value, false)
    : null;
  const rolling = isFound(extraction.rollingDeadline) && extraction.rollingDeadline.value;
  const closesAt = rolling ? null : deadline;
  const validOpensAt = opensAt && closesAt && opensAt >= closesAt ? null : opensAt;

  const description = isFound(extraction.description)
    ? extraction.description.value
    : `No description was stated at the source. See ${canonicalUrl}.`;
  const summary = truncate(description, 280);

  const money = fundingFields(extraction);
  const countryCodes = isFound(extraction.countries)
    ? extraction.countries.value.filter((code) => vocabulary.countries.has(code))
    : [];
  const global = isFound(extraction.countries) && extraction.countries.value.length === 0;
  const opportunityType = isFound(extraction.opportunityType)
    ? extraction.opportunityType.value
    : "other";
  const applicationUrl =
    isFound(extraction.applicationUrl) &&
    /^https?:\/\//.test(extraction.applicationUrl.value)
      ? extraction.applicationUrl.value
      : null;

  const created = await repo.createOpportunity(db, context, {
    slug,
    title,
    summary,
    description,
    providerId,
    opportunityType,
    financialInstrument: instrumentForType(opportunityType),
    opensAt: validOpensAt,
    closesAt,
    rollingDeadline: rolling,
    ...(isFound(extraction.deadlineTimezone) &&
    extraction.deadlineTimezone.value.length <= 64
      ? { deadlineTimezone: extraction.deadlineTimezone.value }
      : {}),
    ...money,
    fundingStructure: structureForType(opportunityType),
    ...(global
      ? { geographicScope: "international" as const }
      : countryCodes.length > 0
        ? { geographicScope: "national" as const }
        : {}),
    applicationInstructions: isFound(extraction.applicationInstructions)
      ? extraction.applicationInstructions.value
      : null,
    applicationUrl,
    informationUrl: canonicalUrl,
    categorySlugs: isFound(extraction.categories)
      ? extraction.categories.value.filter((slugValue) =>
          vocabulary.categories.has(slugValue),
        )
      : [],
    countryCodes,
    beneficiaryTypeSlugs: isFound(extraction.applicantTypes)
      ? extraction.applicantTypes.value.filter((slugValue) =>
          vocabulary.applicantTypes.has(slugValue),
        )
      : [],
  });

  const evidenceSource = await repo.addSource(db, context, {
    opportunityId: created.id,
    sourceUrl: document.url,
    canonicalUrl,
    sourceTitle: truncate(title, 300),
    sourceType:
      source.strategy === "feed_items" ? "programme_announcement" : "provider_page",
    publisherName: providerName,
    reliability: source.reliability,
    retrievedAt: draft.now,
    contentSha256: draft.contentSha256,
    sectionKey: draft.sectionKey ?? "",
    sectionLabel: draft.sectionLabel ?? null,
  });

  const claims: {
    claim: Parameters<typeof repo.addEvidenceClaim>[2]["claim"];
    text: string;
    /** Text to locate the supporting sentence by, when it differs from `text`. */
    needle?: string;
  }[] = [];
  if (isFound(extraction.deadline))
    claims.push({ claim: "deadline", text: extraction.deadline.value });
  if (isFound(extraction.opensAt))
    claims.push({ claim: "opening_date", text: extraction.opensAt.value });
  if (isFound(extraction.funding.fixedMinor)) {
    claims.push({ claim: "award_amount", text: extraction.funding.fixedMinor.raw ?? "" });
  }
  if (isFound(extraction.funding.maxMinor)) {
    claims.push({ claim: "award_amount", text: extraction.funding.maxMinor.raw ?? "" });
  }
  if (isFound(extraction.countries) && extraction.countries.value.length > 0) {
    claims.push({
      claim: "eligible_countries",
      text: extraction.countries.value.join(", "),
    });
  }
  if (isFound(extraction.applicantTypes)) {
    claims.push({
      claim: "applicant_category",
      text: extraction.applicantTypes.value.join(", "),
    });
  }
  if (applicationUrl) claims.push({ claim: "application_url", text: applicationUrl });
  if (isFound(extraction.description)) {
    claims.push({
      claim: "programme_purpose",
      text: truncate(extraction.description.value, 500),
    });
  }
  if (providerName.trim().length > 0) {
    claims.push({ claim: "provider_identity", text: providerName });
  }
  claims.push({
    claim: "financial_instrument",
    text: `Classified as ${opportunityType} from the wording on the page.`,
  });
  if (countryCodes.length > 0) {
    claims.push({ claim: "geographic_scope", text: countryCodes.join(", ") });
  } else if (global) {
    claims.push({ claim: "geographic_scope", text: "International" });
  }
  if (applicationUrl) {
    claims.push({
      claim: "application_method",
      text: `Applications are made through the link published on the page: ${applicationUrl}`,
    });
  }

  const documentText = normaliseWhitespace(document.summary ?? document.text);
  const connector = connectorForRetrievalMethod(source.retrievalMethod);
  let awardEvidenceId: string | null = null;

  for (const entry of claims) {
    if (entry.text.trim().length === 0) continue;
    // Each claim cites the sentence it came from, not the whole page. When the
    // sentence cannot be located the claim still records the page-level
    // excerpt, so nothing is invented.
    const located = locateExcerpt(documentText, entry.needle ?? entry.text);
    const row = await repo.addEvidenceClaim(db, context, {
      opportunityId: created.id,
      sourceId: evidenceSource.id,
      claim: entry.claim,
      valueText: truncate(entry.text, 500),
      excerpt:
        located?.excerpt ?? (extraction.excerpt.length > 0 ? extraction.excerpt : null),
      excerptStart: located?.start ?? null,
      excerptEnd: located?.end ?? null,
      sourceLocation: canonicalUrl,
      extractionMethod: "deterministic_regex",
      connectorId: connector?.id ?? null,
      connectorVersion: connector?.version ?? null,
      retrievedAt: draft.now,
      capturedAt: draft.now,
    });
    if (entry.claim === "award_amount" && !awardEvidenceId) awardEvidenceId = row.id;
  }

  // Tiers cite the heading they were read from. The claim is created only when
  // the ordinary claims did not already produce an award-amount row, so a tiered
  // programme still has provenance for every figure it records.
  if (extraction.funding.tiers.length > 0 && !awardEvidenceId) {
    const first = extraction.funding.tiers[0]!;
    const located = locateExcerpt(documentText, first.wording);
    const row = await repo.addEvidenceClaim(db, context, {
      opportunityId: created.id,
      sourceId: evidenceSource.id,
      claim: "award_amount",
      valueText: truncate(first.wording, 500),
      excerpt:
        located?.excerpt ?? (extraction.excerpt.length > 0 ? extraction.excerpt : null),
      excerptStart: located?.start ?? null,
      excerptEnd: located?.end ?? null,
      sourceLocation: canonicalUrl,
      extractionMethod: "deterministic_regex",
      connectorId: connector?.id ?? null,
      connectorVersion: connector?.version ?? null,
      retrievedAt: draft.now,
      capturedAt: draft.now,
    });
    awardEvidenceId = row.id;
  }

  await recordFundingTiers(
    db,
    context,
    created.id,
    awardEvidenceId,
    extraction.funding.tiers,
  );

  // Every amount the page states is kept as its own statement. They are never
  // merged into a range, and the normalised amount columns stay untouched.
  for (const [index, statement] of extraction.funding.statements.entries()) {
    // A money statement needs a currency we know; a rate statement needs none.
    if (statement.amountMinor !== null) {
      if (statement.currencyCode === null) continue;
      if (!vocabulary.currencies.has(statement.currencyCode)) continue;
    }
    await repo.addFundingAmount(db, context, {
      opportunityId: created.id,
      kind: statement.kind,
      amountMinor: statement.amountMinor,
      basisPoints: statement.basisPoints,
      currencyCode: statement.currencyCode,
      beneficiaryCategory: statement.beneficiaryCategory,
      qualifier: statement.qualifier,
      period: statement.period,
      awardCount: statement.awardCount,
      sourceWording: statement.wording,
      evidenceId: awardEvidenceId,
      sortOrder: extraction.funding.tiers.length * 2 + index,
    });
  }

  return created.id;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

/**
 * A register assembled from pages read by hand is imported from its committed
 * file. Fetching its `baseUrl` would crawl the file host and draft nothing.
 */
export function isImportOnlySource(source: { readonly config?: unknown }): boolean {
  const config = source.config;
  if (!config || typeof config !== "object" || Array.isArray(config)) return false;
  return (config as Record<string, unknown>).importOnly === true;
}

export async function runSource(
  db: Database,
  context: AccessContext,
  source: DiscoverySource,
  options: RunSourceOptions,
  dependencies: PipelineDependencies,
): Promise<RunSourceResult> {
  requireSystemContext(context, ["discovery", "admin_console"]);
  if (isImportOnlySource(source)) {
    throw new AppError(
      "This source is imported from a committed file; run it with --import.",
      { code: "CONFLICT" },
    );
  }
  const now = dependencies.now?.() ?? new Date();
  const maxDocuments = Math.min(options.maxDocuments ?? 10, HARD_MAX_DOCUMENTS);
  const policy = { allowedDomains: source.allowedDomains };

  const connector = connectorForRetrievalMethod(source.retrievalMethod);
  const run = await discoveryRepo.startRun(db, context, {
    sourceId: source.id,
    trigger: options.trigger,
    requestId: options.requestId ?? null,
    connectorId: connector?.id ?? null,
    connectorVersion: connector?.version ?? null,
  });
  await discoveryRepo.recordAttempt(db, context, source.id, now);

  const counts = {
    retrievedCount: 0,
    extractedCount: 0,
    failedCount: 0,
    duplicateCount: 0,
    draftCount: 0,
    changedCount: 0,
    rejectedCount: 0,
  };

  let lastErrorClass: string | null = null;

  const recordError = async (
    stage: Parameters<typeof discoveryRepo.addRunError>[2]["stage"],
    code: string,
    message: string,
    url?: string,
  ) => {
    lastErrorClass ??= code;
    counts.failedCount += 1;
    await discoveryRepo.addRunError(db, context, {
      runId: run.id,
      stage,
      code,
      message,
      url: url ?? null,
    });
  };

  const finish = async (
    status: "succeeded" | "partial" | "failed",
    errorSummary: string | null,
  ) => {
    const finished = await discoveryRepo.finishRun(db, context, {
      runId: run.id,
      status,
      counts,
      errorSummary,
    });
    // Operational health is recorded next to the run, never instead of it.
    if (status === "failed") {
      await recordSourceFailure(db, context, {
        sourceId: source.id,
        errorClass: lastErrorClass ?? "retrieval_failed",
        requestId: options.requestId ?? null,
      });
    } else {
      await recordSourceSuccess(db, context, {
        sourceId: source.id,
        requestId: options.requestId ?? null,
      });
    }
    return { run: finished, status, counts } satisfies RunSourceResult;
  };

  try {
    // The reviewer approves a specific page, so a run fetches that page and not
    // the publisher's home page. `baseUrl` remains the source's identity.
    const listingUrl = source.opportunitiesUrl ?? source.baseUrl;
    if (!isHostAllowed(hostOf(listingUrl), source.allowedDomains)) {
      await recordError(
        "retrieval",
        "unsafe_url",
        "The listing URL is outside the source's domain allow-list.",
        listingUrl,
      );
      return finish("failed", "The listing URL is outside the allow-list.");
    }

    let listing;
    try {
      listing = await dependencies.fetcher.fetch(listingUrl, policy);
    } catch (error) {
      const code = error instanceof RetrievalError ? error.code : "retrieval_failed";
      await recordError(
        "retrieval",
        code,
        error instanceof Error ? error.message : "Retrieval failed.",
        listingUrl,
      );
      return finish("failed", "The source could not be retrieved.");
    }

    if (listing.status >= 400) {
      await recordError(
        "retrieval",
        "http_error",
        `The source returned ${listing.status}.`,
        listing.finalUrl,
      );
      return finish("failed", `The source returned HTTP ${listing.status}.`);
    }

    // A publisher rule narrows which links may become candidates. It never
    // widens the allow-list, which is still checked before any fetch.
    const rule = publisherRuleForSource(source.slug);
    const linkFilter =
      rule && source.strategy === "listing_page"
        ? (url: string) => matchesOpportunityUrl(rule, url)
        : undefined;

    let documents;
    let feedTitle: string | null = null;
    try {
      const discovered = discoverDocuments(
        source.retrievalMethod as ConnectorMethod,
        source.strategy as ConnectorStrategy,
        {
          content: listing.body,
          url: listing.finalUrl,
          contentType: listing.contentType,
          maxItems: maxDocuments,
          ...(linkFilter ? { linkFilter } : {}),
        },
      );
      documents = discovered.documents;
      feedTitle = discovered.feedTitle;
      for (const warning of discovered.warnings) {
        await discoveryRepo.addRunError(db, context, {
          runId: run.id,
          stage: "parsing",
          code: warning,
          message: `The connector reported ${warning}.`,
          url: listing.finalUrl,
        });
      }
      // A refused link is recorded once, with its URL, so the run shows what
      // the publisher rule excluded and why nothing was fetched from it.
      for (const refused of discovered.filteredOut.slice(0, 10)) {
        await discoveryRepo.addRunError(db, context, {
          runId: run.id,
          stage: "extraction",
          code: "link_filtered",
          message: `The ${rule?.id ?? "publisher"} rule does not treat this link as a funding opportunity.`,
          url: refused,
        });
      }
    } catch (error) {
      await recordError(
        "parsing",
        "parse_failed",
        error instanceof Error ? error.message : "The source could not be parsed.",
        listing.finalUrl,
      );
      return finish("failed", "The source could not be parsed.");
    }

    const vocabulary = await loadVocabulary(db);
    const existing = await loadExistingIdentities(db);
    const singlePageDocument = documentFromHtml(listing.body, listing.finalUrl);

    for (const item of documents) {
      // A listing page links to programme pages the source owns. A link that
      // leaves the allow-list is not fetched, so treating its text as a
      // document would invent an opportunity from a link label.
      if (
        source.strategy === "listing_page" &&
        !isHostAllowed(hostOf(item.url), source.allowedDomains)
      ) {
        counts.rejectedCount += 1;
        continue;
      }

      counts.retrievedCount += 1;

      let sourceDocument: SourceDocument;
      let httpStatus: number | null = null;
      let contentSha256: string;
      let pageHtml = listing.body;
      let pageUrl = listing.finalUrl;

      if (source.strategy === "single_page") {
        sourceDocument = singlePageDocument;
        httpStatus = listing.status;
        contentSha256 = sha256Hex(listing.body);
      } else if (isHostAllowed(new URL(item.url).hostname, source.allowedDomains)) {
        try {
          const page = await dependencies.fetcher.fetch(item.url, policy);
          if (page.status >= 400) {
            await recordError(
              "retrieval",
              "http_error",
              `The page returned ${page.status}.`,
              item.url,
            );
            continue;
          }
          pageHtml = page.body;
          pageUrl = page.finalUrl;
          const parsed = documentFromHtml(page.body, page.finalUrl);
          sourceDocument = {
            ...parsed,
            title: parsed.title ?? item.title,
            siteName: parsed.siteName ?? feedTitle,
            publishedAt: parsed.publishedAt ?? item.publishedAt,
            updatedAt: parsed.updatedAt ?? item.updatedAt,
          };
          httpStatus = page.status;
          contentSha256 = sha256Hex(page.body);
        } catch (error) {
          const code = error instanceof RetrievalError ? error.code : "retrieval_failed";
          await recordError(
            "retrieval",
            code,
            error instanceof Error ? error.message : "Retrieval failed.",
            item.url,
          );
          continue;
        }
      } else {
        sourceDocument = documentFromFeedItem({ ...item, feedTitle });
        contentSha256 = sha256Hex(`${item.title ?? ""}\n${item.summary ?? ""}`);
      }

      // A publisher rule reads the page before extraction: it decides what kind
      // of page this is, which region carries the programme, and whether the
      // page states enough to become a draft at all.
      let evaluation: PublisherPage | null = null;
      if (rule && source.strategy !== "feed_items") {
        evaluation = evaluatePublisherPage({ rule, html: pageHtml, url: pageUrl });
        if (isRefusedPageType(evaluation.pageType.type)) {
          counts.rejectedCount += 1;
          await recordError(
            "extraction",
            `page_type_${evaluation.pageType.type}`,
            `The page is a ${evaluation.pageType.type} page, not a funding opportunity (${evaluation.pageType.reasons.join("; ")}).`,
            sourceDocument.url,
          );
          continue;
        }
        sourceDocument = {
          ...evaluation.document,
          title: evaluation.document.title ?? sourceDocument.title,
          siteName: evaluation.document.siteName ?? feedTitle,
        };
      }

      // One page may state several concurrent calls. Each becomes its own unit
      // with its own text, evidence and quality gate; a page without the
      // publisher's call marker stays a single unit.
      const units: readonly PageUnit[] =
        evaluation && evaluation.sections.length >= 2
          ? evaluation.sections.map((section) => ({
              document: {
                ...evaluation.document,
                title: section.content.title,
                text: section.content.text,
                links: section.content.links,
              },
              content: section.content,
              tiers: evaluation.tiers,
              rates: evaluation.rates,
              sectionKey: section.key,
              sectionLabel: section.label,
              contentSha256: sha256Hex(
                `${pageUrl}#${section.key}\n${section.content.text}`,
              ),
            }))
          : [
              {
                document: sourceDocument,
                content: evaluation?.content ?? null,
                tiers: evaluation?.tiers ?? [],
                rates: evaluation?.rates ?? [],
                sectionKey: "",
                sectionLabel: null,
                contentSha256,
              },
            ];

      for (const unit of units) {
        const extraction = extractOpportunity(unit.document, {
          ...(unit.content ? { tiers: unit.tiers, rates: unit.rates } : {}),
          ...(unit.sectionKey && evaluation
            ? { instrumentText: evaluation.content.text }
            : {}),
          ...(rule && unit.content
            ? {
                historicalCycle: rule.dates.historicalCycle.some((p) =>
                  p.test(unit.content!.text),
                ),
              }
            : {}),
        });
        const draft = {
          ...buildCandidateDraft(
            unit.document,
            extraction,
            unit.contentSha256,
            httpStatus,
          ),
          sectionKey: unit.sectionKey,
          sectionLabel: unit.sectionLabel,
        };

        if (rule && evaluation && unit.content) {
          const assessment = assessCandidate({
            rule,
            content: unit.content,
            extraction,
            pageType: evaluation.pageType,
            today: now.toISOString().slice(0, 10),
          });
          const withQuality = {
            ...draft,
            extracted: {
              ...draft.extracted,
              quality: {
                ...assessment,
                ruleId: rule.id,
                ruleVersion: rule.version,
              },
            },
          };
          if (!assessment.passed) {
            counts.rejectedCount += 1;
            await recordError(
              "extraction",
              `quality_${assessment.rejectionReasons[0] ?? "score"}`,
              `The candidate did not pass the ${rule.id} v${rule.version} quality gate: ${assessment.rejectionReasons.join(", ") || `score ${assessment.score}`}.`,
              unit.document.url,
            );
            if (!options.dryRun) {
              const saved = await discoveryRepo.upsertCandidate(db, context, {
                ...withQuality,
                runId: run.id,
                sourceId: source.id,
                retrievedAt: listing.retrievedAt,
              });
              await discoveryRepo.setCandidateStatus(
                db,
                context,
                saved.candidate.id,
                "error",
              );
            }
            continue;
          }
          Object.assign(draft, withQuality);
        }

        if (draft.extractionStatus === "failed") {
          await recordError(
            "extraction",
            "no_title",
            "The page did not state a title.",
            unit.document.url,
          );
          if (!options.dryRun) {
            const saved = await discoveryRepo.upsertCandidate(db, context, {
              ...draft,
              runId: run.id,
              sourceId: source.id,
              retrievedAt: listing.retrievedAt,
            });
            await discoveryRepo.setCandidateStatus(
              db,
              context,
              saved.candidate.id,
              "error",
            );
          }
          continue;
        }

        counts.extractedCount += 1;
        if (options.dryRun) continue;

        const saved = await discoveryRepo.upsertCandidate(db, context, {
          ...draft,
          runId: run.id,
          sourceId: source.id,
          retrievedAt: listing.retrievedAt,
        });
        if (saved.changed) counts.changedCount += 1;

        const match = assessDuplicate(
          {
            canonicalUrl: draft.canonicalUrl,
            sectionKey: unit.sectionKey,
            title: draft.title,
            providerName: draft.providerName,
            applicationUrl: isFound(extraction.applicationUrl)
              ? extraction.applicationUrl.value
              : null,
          },
          existing,
        );

        if (match.outcome !== "no_match" && match.matchedOpportunityId) {
          await discoveryRepo.recordMatch(db, context, {
            candidateId: saved.candidate.id,
            matchedOpportunityId: match.matchedOpportunityId,
            method: match.method ?? "title_similarity",
            scoreBasisPoints: match.scoreBasisPoints,
            evidence: match.evidence,
          });

          // "related" means the same provider ran a different programme. That is
          // context for a reviewer, not a reason to suppress a new draft.
          if (match.outcome !== "related") {
            await discoveryRepo.setCandidateStatus(
              db,
              context,
              saved.candidate.id,
              match.outcome === "possible_duplicate" ? "related" : "duplicate",
            );
            counts.duplicateCount += 1;
            continue;
          }
        }

        const opportunityId = await createDraftFromCandidate({
          db,
          context,
          source,
          vocabulary,
          canonicalUrl: draft.canonicalUrl,
          document: unit.document,
          extraction,
          contentSha256: unit.contentSha256,
          sectionKey: unit.sectionKey,
          sectionLabel: unit.sectionLabel,
          now,
        });

        if (opportunityId) {
          await discoveryRepo.linkCandidateToOpportunity(
            db,
            context,
            saved.candidate.id,
            opportunityId,
          );
          counts.draftCount += 1;
          existing.push({
            id: opportunityId,
            canonicalUrls: [draft.canonicalUrl],
            sectionKeys: [unit.sectionKey],
            title: draft.title ?? "",
            providerName: draft.providerName ?? source.name,
            applicationUrl: isFound(extraction.applicationUrl)
              ? extraction.applicationUrl.value
              : null,
          });
        }
      }
    }

    if (counts.failedCount === 0) {
      await discoveryRepo.recordSuccess(db, context, source.id, now);
    }

    const status: "succeeded" | "partial" | "failed" =
      counts.failedCount > 0
        ? counts.extractedCount > 0
          ? "partial"
          : "failed"
        : "succeeded";

    return finish(
      status,
      counts.failedCount > 0
        ? `${counts.failedCount} document(s) could not be processed.`
        : null,
    );
  } catch (error) {
    // An unexpected exception must still close the run record. Leaving it
    // "running" would block every future run of this source, because startRun
    // refuses a source that already has a live run.
    const message = error instanceof Error ? error.message : String(error);
    await discoveryRepo
      .finishRun(db, context, {
        runId: run.id,
        status: "failed",
        counts,
        errorSummary: `The run stopped unexpectedly: ${message.slice(0, 300)}`,
      })
      .catch(() => undefined);
    await recordSourceFailure(db, context, {
      sourceId: source.id,
      errorClass: lastErrorClass ?? "internal_error",
      requestId: options.requestId ?? null,
    }).catch(() => undefined);
    throw error;
  }
}
