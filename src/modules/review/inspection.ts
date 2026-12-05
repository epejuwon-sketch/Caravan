import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import {
  fundingProviders,
  opportunityBeneficiaryTypes,
  opportunityCategories,
  opportunityCountries,
  opportunitySources,
  opportunityVerifications,
  opportunities,
} from "@/modules/database/schema";

import { requireReviewer } from "./authorisation";

/**
 * Reviewer inspection for a single opportunity.
 *
 * Read-only. It assembles what a reviewer needs to judge a record: the
 * classification, the provenance, the latest verification decision, and the
 * gaps that would block publication. It never changes a record and never
 * decides anything itself.
 */

export interface InspectionIssue {
  readonly code: string;
  readonly severity: "high" | "medium" | "low";
  readonly message: string;
}

export interface OpportunityInspection {
  readonly opportunity: {
    readonly id: string;
    readonly slug: string;
    readonly title: string;
    readonly status: string;
    readonly opportunityType: string;
    readonly financialInstrument: string | null;
    readonly fundingStructure: string | null;
    readonly closesAt: Date | null;
    readonly rollingDeadline: boolean;
    readonly lastSourceCheckedAt: Date | null;
    readonly publishedAt: Date | null;
  };
  readonly provider: {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly verificationStatus: string;
  };
  readonly classification: {
    readonly categories: readonly string[];
    readonly countries: readonly string[];
    readonly applicantTypes: readonly string[];
  };
  readonly sources: readonly {
    readonly url: string;
    readonly status: string;
    readonly reliability: string;
    readonly lastCheckedAt: Date;
  }[];
  readonly evidence: {
    readonly accepted: number;
    readonly pending: number;
    readonly rejected: number;
  };
  readonly latestVerification: {
    readonly outcome: string;
    readonly createdAt: Date;
    readonly reason: string;
  } | null;
  readonly issues: readonly InspectionIssue[];
}

export async function buildOpportunityInspection(
  db: Database,
  actor: Actor,
  opportunityId: string,
): Promise<OpportunityInspection> {
  await requireReviewer(db, actor, "review_queue.read");

  const [row] = await db
    .select({
      opportunity: opportunities,
      providerName: fundingProviders.displayName,
      providerSlug: fundingProviders.slug,
      providerStatus: fundingProviders.verificationStatus,
    })
    .from(opportunities)
    .innerJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
    .where(eq(opportunities.id, opportunityId))
    .limit(1);

  if (!row) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
  const o = row.opportunity;

  const [categories, countries, applicants, sources, evidenceCounts, verification] =
    await Promise.all([
      db
        .select({ slug: opportunityCategories.categorySlug })
        .from(opportunityCategories)
        .where(eq(opportunityCategories.opportunityId, o.id)),
      db
        .select({ code: opportunityCountries.countryCode })
        .from(opportunityCountries)
        .where(eq(opportunityCountries.opportunityId, o.id)),
      db
        .select({ slug: opportunityBeneficiaryTypes.applicantTypeSlug })
        .from(opportunityBeneficiaryTypes)
        .where(eq(opportunityBeneficiaryTypes.opportunityId, o.id)),
      db
        .select({
          url: opportunitySources.sourceUrl,
          status: opportunitySources.status,
          reliability: opportunitySources.reliability,
          lastCheckedAt: opportunitySources.lastCheckedAt,
        })
        .from(opportunitySources)
        .where(eq(opportunitySources.opportunityId, o.id))
        .orderBy(desc(opportunitySources.lastCheckedAt)),
      db.execute<{ accepted: number; pending: number; rejected: number }>(sql`
        select
          count(*) filter (where status = 'accepted')::int as "accepted",
          count(*) filter (where status = 'pending')::int as "pending",
          count(*) filter (where status = 'rejected')::int as "rejected"
        from opportunity_sources where opportunity_id = ${o.id}
      `),
      db
        .select({
          outcome: opportunityVerifications.outcome,
          createdAt: opportunityVerifications.createdAt,
          reason: opportunityVerifications.reason,
          reviewerUserId: opportunityVerifications.reviewerUserId,
        })
        .from(opportunityVerifications)
        .where(eq(opportunityVerifications.opportunityId, o.id))
        .orderBy(desc(opportunityVerifications.createdAt))
        .limit(1),
    ]);

  const issues: InspectionIssue[] = [];
  const accepted = evidenceCounts[0]?.accepted ?? 0;

  if (o.status === "published" && accepted === 0) {
    issues.push({
      code: "published_without_accepted_source",
      severity: "high",
      message: "Published without a human-accepted source.",
    });
  }
  if (!o.financialInstrument) {
    issues.push({
      code: "missing_instrument",
      severity: "high",
      message: "The financial instrument is not recorded.",
    });
  }
  if (categories.length === 0) {
    issues.push({
      code: "missing_category",
      severity: "low",
      message: "No funding category is assigned.",
    });
  }
  if (!o.closesAt && !o.rollingDeadline) {
    issues.push({
      code: "missing_deadline",
      severity: "medium",
      message: "No closing date and not marked as rolling.",
    });
  }
  if (!o.lastSourceCheckedAt) {
    issues.push({
      code: "never_checked",
      severity: "high",
      message: "The source has never been checked.",
    });
  }
  if (
    o.status === "verified" &&
    verification[0]?.outcome === "verified" &&
    verification[0].reviewerUserId === actor.userId
  ) {
    issues.push({
      code: "publication_requires_second_reviewer",
      severity: "high",
      message:
        "You verified this record. A different reviewer must publish it.",
    });
  }

  return {
    opportunity: {
      id: o.id,
      slug: o.slug,
      title: o.title,
      status: o.status,
      opportunityType: o.opportunityType,
      financialInstrument: o.financialInstrument,
      fundingStructure: o.fundingStructure,
      closesAt: o.closesAt,
      rollingDeadline: o.rollingDeadline,
      lastSourceCheckedAt: o.lastSourceCheckedAt,
      publishedAt: o.publishedAt,
    },
    provider: {
      id: o.providerId,
      name: row.providerName,
      slug: row.providerSlug,
      verificationStatus: row.providerStatus,
    },
    classification: {
      categories: categories.map((c) => c.slug),
      countries: countries.map((c) => c.code),
      applicantTypes: applicants.map((a) => a.slug),
    },
    sources: sources.map((s) => ({
      url: s.url,
      status: s.status,
      reliability: s.reliability,
      lastCheckedAt: s.lastCheckedAt,
    })),
    evidence: {
      accepted,
      pending: evidenceCounts[0]?.pending ?? 0,
      rejected: evidenceCounts[0]?.rejected ?? 0,
    },
    latestVerification: verification[0]
      ? {
          outcome: verification[0].outcome,
          createdAt: verification[0].createdAt,
          reason: verification[0].reason,
        }
      : null,
    issues,
  };
}

export const __inspectionInternals = { and };
