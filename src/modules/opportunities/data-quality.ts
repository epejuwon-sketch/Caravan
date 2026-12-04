import "server-only";

import { and, eq, isNull, lt, or, sql } from "drizzle-orm";

import { requireSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import {
  fundingProviders,
  opportunityBeneficiaryTypes,
  opportunityCategories,
  opportunityEvidence,
  opportunitySources,
  opportunities,
  providerSources,
} from "@/modules/database/schema";

import { SOURCE_FRESHNESS_DAYS } from "./availability";

/**
 * Data-quality reporting for the registry.
 *
 * Every finding is derived from stored rows. The report never guesses: it
 * states which published record is missing which field, or which source pair
 * disagrees, so an operator can fix the record rather than the report.
 */

export type DataQualitySeverity = "high" | "medium" | "low";

export type DataQualityCode =
  | "published_without_accepted_source"
  | "published_without_source_check"
  | "published_with_stale_source"
  | "published_without_deadline"
  | "published_without_application_route"
  | "published_without_category"
  | "published_without_beneficiary"
  | "unpublished_without_source"
  | "provider_without_source"
  | "duplicate_provider"
  | "conflicting_evidence"
  | "published_without_instrument"
  | "legacy_generic_category"
  | "duplicate_source_url";

export interface DataQualityIssue {
  readonly code: DataQualityCode;
  readonly severity: DataQualitySeverity;
  readonly entityType: "opportunity" | "funding_provider";
  readonly entityId: string;
  readonly entityRef: string;
  readonly message: string;
}

export interface DataQualityReport {
  readonly generatedAt: Date;
  readonly counts: {
    readonly published: number;
    readonly inReview: number;
    readonly draft: number;
  };
  readonly issues: readonly DataQualityIssue[];
  readonly byCode: Readonly<Record<string, number>>;
}

const SEVERITY: Readonly<Record<DataQualityCode, DataQualitySeverity>> = {
  published_without_accepted_source: "high",
  published_without_source_check: "high",
  published_with_stale_source: "medium",
  published_without_deadline: "medium",
  published_without_application_route: "medium",
  published_without_category: "low",
  published_without_beneficiary: "low",
  unpublished_without_source: "low",
  provider_without_source: "low",
  duplicate_provider: "medium",
  conflicting_evidence: "high",
  published_without_instrument: "high",
  legacy_generic_category: "low",
  duplicate_source_url: "medium",
};

function issue(
  code: DataQualityCode,
  entityType: DataQualityIssue["entityType"],
  entityId: string,
  entityRef: string,
  message: string,
): DataQualityIssue {
  return { code, severity: SEVERITY[code], entityType, entityId, entityRef, message };
}

export async function buildDataQualityReport(
  db: Database,
  context: AccessContext,
  now: Date = new Date(),
): Promise<DataQualityReport> {
  requireSystemContext(context, ["admin_console", "background_job"]);

  const staleBefore = new Date(now.getTime() - SOURCE_FRESHNESS_DAYS * 86_400_000);
  const issues: DataQualityIssue[] = [];

  const published = await db
    .select({
      id: opportunities.id,
      slug: opportunities.slug,
      closesAt: opportunities.closesAt,
      rollingDeadline: opportunities.rollingDeadline,
      lastSourceCheckedAt: opportunities.lastSourceCheckedAt,
      applicationUrl: opportunities.applicationUrl,
      informationUrl: opportunities.informationUrl,
      opportunityType: opportunities.opportunityType,
      financialInstrument: opportunities.financialInstrument,
      hasAcceptedSource: sql<boolean>`exists (
        select 1 from ${opportunitySources} s
        where s.opportunity_id = ${opportunities.id} and s.status = 'accepted'
      )`,
      hasCategory: sql<boolean>`exists (
        select 1 from ${opportunityCategories} c
        where c.opportunity_id = ${opportunities.id}
      )`,
      hasBeneficiary: sql<boolean>`exists (
        select 1 from ${opportunityBeneficiaryTypes} b
        where b.opportunity_id = ${opportunities.id}
      )`,
    })
    .from(opportunities)
    .where(eq(opportunities.status, "published"));

  for (const row of published) {
    if (!row.hasAcceptedSource) {
      issues.push(
        issue(
          "published_without_accepted_source",
          "opportunity",
          row.id,
          row.slug,
          "Published without a human-accepted source.",
        ),
      );
    }
    if (!row.lastSourceCheckedAt) {
      issues.push(
        issue(
          "published_without_source_check",
          "opportunity",
          row.id,
          row.slug,
          "Published without a recorded source check.",
        ),
      );
    } else if (row.lastSourceCheckedAt < staleBefore) {
      issues.push(
        issue(
          "published_with_stale_source",
          "opportunity",
          row.id,
          row.slug,
          `Source last checked on ${row.lastSourceCheckedAt.toISOString().slice(0, 10)}.`,
        ),
      );
    }
    if (!row.closesAt && !row.rollingDeadline) {
      issues.push(
        issue(
          "published_without_deadline",
          "opportunity",
          row.id,
          row.slug,
          "No closing date and not marked as rolling.",
        ),
      );
    }
    if (!row.applicationUrl && !row.informationUrl) {
      issues.push(
        issue(
          "published_without_application_route",
          "opportunity",
          row.id,
          row.slug,
          "Neither an application URL nor an information URL is recorded.",
        ),
      );
    }
    if (!row.hasCategory) {
      issues.push(
        issue(
          "published_without_category",
          "opportunity",
          row.id,
          row.slug,
          "No funding category assigned.",
        ),
      );
    }
    if (!row.hasBeneficiary) {
      issues.push(
        issue(
          "published_without_beneficiary",
          "opportunity",
          row.id,
          row.slug,
          "No beneficiary type assigned.",
        ),
      );
    }
    if (!row.financialInstrument) {
      issues.push(
        issue(
          "published_without_instrument",
          "opportunity",
          row.id,
          row.slug,
          "The financial instrument is not recorded, so a reader cannot tell whether this is repayable.",
        ),
      );
    }
    if (row.opportunityType === "grant") {
      issues.push(
        issue(
          "legacy_generic_category",
          "opportunity",
          row.id,
          row.slug,
          'Uses the generic "grant" category; reclassify as a government or private grant.',
        ),
      );
    }
  }

  const unpublished = await db
    .select({ id: opportunities.id, slug: opportunities.slug })
    .from(opportunities)
    .where(
      and(
        or(eq(opportunities.status, "draft"), eq(opportunities.status, "pending_review")),
        sql`not exists (
          select 1 from ${opportunitySources} s
          where s.opportunity_id = ${opportunities.id}
        )`,
      ),
    );

  for (const row of unpublished) {
    issues.push(
      issue(
        "unpublished_without_source",
        "opportunity",
        row.id,
        row.slug,
        "Record has no source yet.",
      ),
    );
  }

  const providerRows = await db
    .select({
      id: fundingProviders.id,
      slug: fundingProviders.slug,
      hasSource: sql<boolean>`exists (
        select 1 from ${providerSources} s
        where s.provider_id = ${fundingProviders.id}
      )`,
    })
    .from(fundingProviders)
    .where(
      and(eq(fundingProviders.status, "active"), isNull(fundingProviders.archivedAt)),
    );

  for (const row of providerRows) {
    if (!row.hasSource) {
      issues.push(
        issue(
          "provider_without_source",
          "funding_provider",
          row.id,
          row.slug,
          "Active provider has no source reference.",
        ),
      );
    }
  }

  const duplicates = await db
    .select({
      normalisedName: fundingProviders.normalisedName,
      ids: sql<
        string[]
      >`array_agg(${fundingProviders.id}::text order by ${fundingProviders.createdAt})`,
      slugs: sql<
        string[]
      >`array_agg(${fundingProviders.slug} order by ${fundingProviders.createdAt})`,
    })
    .from(fundingProviders)
    .groupBy(fundingProviders.normalisedName)
    .having(sql`count(*) > 1`);

  for (const row of duplicates) {
    const firstId = row.ids[0];
    if (!firstId) continue;
    issues.push(
      issue(
        "duplicate_provider",
        "funding_provider",
        firstId,
        row.slugs.join(", "),
        "More than one provider shares this normalised name; review before merging.",
      ),
    );
  }

  // The same source URL attached to different records is a strong duplicate
  // signal. Canonical matching (tracking parameters, trailing slash) happens in
  // the discovery pipeline; this check reports exact repeats that survived.
  const duplicateUrls = await db
    .select({
      url: sql<string>`coalesce(${opportunitySources.canonicalUrl}, ${opportunitySources.sourceUrl})`,
      opportunityIds: sql<
        string[]
      >`array_agg(distinct ${opportunitySources.opportunityId}::text)`,
    })
    .from(opportunitySources)
    .groupBy(
      sql`coalesce(${opportunitySources.canonicalUrl}, ${opportunitySources.sourceUrl})`,
    )
    .having(sql`count(distinct ${opportunitySources.opportunityId}) > 1`);

  for (const row of duplicateUrls) {
    const firstId = row.opportunityIds[0];
    if (!firstId) continue;
    issues.push(
      issue(
        "duplicate_source_url",
        "opportunity",
        firstId,
        row.url.slice(0, 120),
        `The same source URL is attached to ${row.opportunityIds.length} records.`,
      ),
    );
  }

  const conflicts = await db
    .select({
      opportunityId: opportunityEvidence.opportunityId,
      claim: opportunityEvidence.claim,
      values: sql<string[]>`array_agg(distinct ${opportunityEvidence.valueText})`,
    })
    .from(opportunityEvidence)
    .where(
      and(
        eq(opportunityEvidence.status, "accepted"),
        sql`${opportunityEvidence.valueText} is not null`,
      ),
    )
    .groupBy(opportunityEvidence.opportunityId, opportunityEvidence.claim)
    .having(sql`count(distinct ${opportunityEvidence.valueText}) > 1`);

  for (const row of conflicts) {
    issues.push(
      issue(
        "conflicting_evidence",
        "opportunity",
        row.opportunityId,
        row.claim,
        `Accepted evidence disagrees: ${row.values.join(" | ")}.`,
      ),
    );
  }

  const [counts] = await db
    .select({
      published: sql<number>`count(*) filter (where ${opportunities.status} = 'published')::int`,
      inReview: sql<number>`count(*) filter (where ${opportunities.status} in ('pending_review', 'verified'))::int`,
      draft: sql<number>`count(*) filter (where ${opportunities.status} in ('draft', 'rejected'))::int`,
    })
    .from(opportunities);

  const byCode: Record<string, number> = {};
  for (const entry of issues) {
    byCode[entry.code] = (byCode[entry.code] ?? 0) + 1;
  }

  return {
    generatedAt: now,
    counts: {
      published: counts?.published ?? 0,
      inReview: counts?.inReview ?? 0,
      draft: counts?.draft ?? 0,
    },
    issues,
    byCode,
  };
}

/** Convenience for the scheduled job and admin console. */
export async function listStalePublishedOpportunities(
  db: Database,
  context: AccessContext,
  now: Date = new Date(),
): Promise<{ id: string; slug: string; lastSourceCheckedAt: Date | null }[]> {
  requireSystemContext(context, ["admin_console", "background_job"]);

  const staleBefore = new Date(now.getTime() - SOURCE_FRESHNESS_DAYS * 86_400_000);
  return db
    .select({
      id: opportunities.id,
      slug: opportunities.slug,
      lastSourceCheckedAt: opportunities.lastSourceCheckedAt,
    })
    .from(opportunities)
    .where(
      and(
        eq(opportunities.status, "published"),
        or(
          isNull(opportunities.lastSourceCheckedAt),
          lt(opportunities.lastSourceCheckedAt, staleBefore),
        ),
      ),
    );
}
