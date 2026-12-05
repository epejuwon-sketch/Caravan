import "./load-env";

/**
 * Re-derives an unpublished draft from its live source page.
 *
 *   npm run drafts:remediate -- --source find-a-grant-uk --dry-run
 *   npm run drafts:remediate -- --opportunity <uuid> --apply
 *   npm run drafts:remediate -- --archive <uuid> --reason "not an opportunity"
 *
 * A draft is written by the extractor that was running at the time, so a parser
 * fix does not reach drafts that already exist. This command reads the page
 * again with the current extractor and reports the difference. Only a value the
 * page states is written: a field the page no longer states is left alone rather
 * than cleared, and an opening date that lands after its closing date is refused.
 * Nothing is written without --apply, and only drafts (never published rows) are
 * touched.
 *
 * A publisher rule is applied when the source has one, and a page that states
 * several calls is read section by section, so a draft is re-derived from the
 * same text it was ingested from.
 */
import { and, eq } from "drizzle-orm";

import { systemContext } from "@/modules/auth/access";
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import {
  discoveryCandidates,
  discoverySources,
  opportunities,
  opportunityFundingAmounts,
  opportunitySources,
  type OpportunityType,
} from "@/modules/database/schema";
import { replaceFundingAmounts } from "@/modules/database/repositories";
import { publisherRuleForSource } from "@/modules/discovery/publishers";
import {
  planRemediationFromPage,
  type DraftSnapshot,
  type StoredAmount,
} from "@/modules/discovery/remediation";
import { createFetcher } from "@/modules/discovery/retrieval/fetcher";
import {
  archiveOpportunity,
  updateOpportunityDraftRecord,
} from "@/modules/opportunities/service";

interface DraftRow {
  readonly id: string;
  readonly title: string;
  readonly opportunityType: OpportunityType;
  readonly financialInstrument: string | null;
  readonly fundingStructure: string | null;
  readonly currencyCode: string | null;
  readonly fundingMinMinor: number | null;
  readonly fundingMaxMinor: number | null;
  readonly fixedAwardMinor: number | null;
  readonly opensAt: Date | null;
  readonly closesAt: Date | null;
  readonly url: string;
  readonly sourceSlug: string;
  readonly allowedDomains: readonly string[];
}

function option(name: string): string | null {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? (process.argv[index + 1] ?? null) : null;
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function snapshot(draft: DraftRow, amounts: readonly StoredAmount[]): DraftSnapshot {
  return { ...draft, amounts };
}

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL is not configured.");

  const db = getDatabase();
  const admin = systemContext("admin_console");

  const archiveId = option("archive");
  if (archiveId) {
    const reason = option("reason") ?? "archived by an internal operator";
    if (!flag("apply")) {
      console.log(
        JSON.stringify({
          event: "draft_remediate",
          mode: "archive",
          id: archiveId,
          reason,
          applied: false,
        }),
      );
      return;
    }
    const archived = await archiveOpportunity(db, admin, archiveId, reason);
    console.log(
      JSON.stringify({
        event: "draft_remediate",
        mode: "archive",
        id: archived.id,
        status: archived.status,
        applied: true,
      }),
    );
    return;
  }

  const apply = flag("apply");
  const sourceSlug = option("source");
  const opportunityId = option("opportunity");
  const limit = Number(option("limit") ?? "50");

  const filters = [eq(opportunities.status, "draft")];
  if (sourceSlug) filters.push(eq(discoverySources.slug, sourceSlug));
  if (opportunityId) filters.push(eq(opportunities.id, opportunityId));

  const rows: DraftRow[] = await db
    .select({
      id: opportunities.id,
      title: opportunities.title,
      opportunityType: opportunities.opportunityType,
      financialInstrument: opportunities.financialInstrument,
      fundingStructure: opportunities.fundingStructure,
      currencyCode: opportunities.currencyCode,
      fundingMinMinor: opportunities.fundingMinMinor,
      fundingMaxMinor: opportunities.fundingMaxMinor,
      fixedAwardMinor: opportunities.fixedAwardMinor,
      opensAt: opportunities.opensAt,
      closesAt: opportunities.closesAt,
      url: discoveryCandidates.canonicalUrl,
      sourceSlug: discoverySources.slug,
      allowedDomains: discoverySources.allowedDomains,
    })
    .from(opportunities)
    .innerJoin(
      discoveryCandidates,
      eq(discoveryCandidates.opportunityId, opportunities.id),
    )
    .innerJoin(discoverySources, eq(discoveryCandidates.sourceId, discoverySources.id))
    .where(and(...filters))
    .limit(limit);

  if (rows.length === 0) {
    console.log(JSON.stringify({ event: "draft_remediate", drafts: 0, applied: apply }));
    return;
  }

  const fetcher = createFetcher();
  const results: Record<string, unknown>[] = [];

  for (const row of rows) {
    try {
      const page = await fetcher.fetch(row.url, { allowedDomains: row.allowedDomains });
      if (page.status >= 400) {
        results.push({
          id: row.id,
          url: row.url,
          outcome: "http_error",
          status: page.status,
        });
        continue;
      }

      const [source] = await db
        .select({ sectionKey: opportunitySources.sectionKey })
        .from(opportunitySources)
        .where(eq(opportunitySources.opportunityId, row.id))
        .limit(1);
      const sectionKey = source?.sectionKey ?? "";

      const rule = publisherRuleForSource(row.sourceSlug);

      const storedAmounts: StoredAmount[] = await db
        .select({
          kind: opportunityFundingAmounts.kind,
          amountMinor: opportunityFundingAmounts.amountMinor,
          basisPoints: opportunityFundingAmounts.basisPoints,
          currencyCode: opportunityFundingAmounts.currencyCode,
          period: opportunityFundingAmounts.period,
          awardCount: opportunityFundingAmounts.awardCount,
          tierLabel: opportunityFundingAmounts.tierLabel,
          qualifier: opportunityFundingAmounts.qualifier,
          sourceWording: opportunityFundingAmounts.sourceWording,
          sortOrder: opportunityFundingAmounts.sortOrder,
        })
        .from(opportunityFundingAmounts)
        .where(eq(opportunityFundingAmounts.opportunityId, row.id));

      const planned = planRemediationFromPage({
        rule,
        html: page.body,
        url: page.finalUrl,
        sectionKey,
        draft: snapshot(row, storedAmounts),
      });
      if ("missingSection" in planned) {
        results.push({
          id: row.id,
          url: row.url,
          outcome: "section_not_found",
          sectionKey,
        });
        continue;
      }
      const plan = planned.plan;

      if (plan.blocker) {
        results.push({
          id: row.id,
          url: row.url,
          outcome: "date_conflict",
          reason: plan.blocker,
          patch: plan.patch,
        });
        continue;
      }

      if (Object.keys(plan.patch).length === 0 && !plan.amountsChanged) {
        results.push({ id: row.id, url: row.url, outcome: "unchanged" });
        continue;
      }

      if (!apply) {
        results.push({
          id: row.id,
          url: row.url,
          outcome: "would_change",
          patch: plan.patch,
          amountsChanged: plan.amountsChanged,
          amounts: plan.amountsChanged ? plan.amounts.length : undefined,
        });
        continue;
      }

      if (Object.keys(plan.patch).length > 0) {
        await updateOpportunityDraftRecord(db, admin, row.id, plan.patch);
      }
      if (plan.amountsChanged) {
        await replaceFundingAmounts(db, admin, row.id, plan.amounts);
      }
      results.push({
        id: row.id,
        url: row.url,
        outcome: "updated",
        patch: plan.patch,
        amountsChanged: plan.amountsChanged,
      });
    } catch (error) {
      results.push({
        id: row.id,
        url: row.url,
        outcome: "error",
        message: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      });
    }
  }

  console.log(
    JSON.stringify(
      {
        event: "draft_remediate",
        applied: apply,
        drafts: rows.length,
        results,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "draft_remediate_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(() => {
    closeDatabase();
  });
