import "./load-env";

/**
 * Re-derives an unpublished draft from its live source page.
 *
 *   npm run drafts:remediate -- --source find-a-grant-uk --dry-run
 *   npm run drafts:remediate -- --opportunity <uuid> --apply
 *   npm run drafts:remediate -- --archive <uuid> --reason "not an opportunity"
 *
 * A draft is written by the extractor that was running at the time, so a
 * parser fix does not reach drafts that already exist. This command reads the
 * page again with the current extractor and reports the difference. Only a
 * value the page states is written: a field the page no longer states is left
 * alone rather than cleared, and an opening date that lands after its closing
 * date is refused. Nothing is written without --apply, and only drafts (never
 * published rows) are touched.
 */
import { and, eq } from "drizzle-orm";

import { systemContext } from "@/modules/auth/access";
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import type { OpportunityType } from "@/modules/database/schema";
import {
  discoveryCandidates,
  discoverySources,
  opportunities,
} from "@/modules/database/schema";
import { documentFromHtml } from "@/modules/discovery/extraction/document";
import { extractOpportunity, isFound } from "@/modules/discovery/extraction/extract";
import { isoDateToDate } from "@/modules/discovery/normalisation/date";
import { fundingFields } from "@/modules/discovery/ingestion/pipeline";
import { instrumentForType, structureForType } from "@/modules/opportunities/instrument";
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

function dayOf(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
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

      const extraction = extractOpportunity(documentFromHtml(page.body, page.finalUrl));
      const rolling =
        isFound(extraction.rollingDeadline) && extraction.rollingDeadline.value;
      const closesAt =
        isFound(extraction.deadline) && !rolling
          ? isoDateToDate(extraction.deadline.value, true)
          : null;
      const opensAt = isFound(extraction.opensAt)
        ? isoDateToDate(extraction.opensAt.value, false)
        : null;

      const patch: Record<string, unknown> = {};
      if (isFound(extraction.title) && extraction.title.value !== row.title) {
        patch.title = extraction.title.value;
      }
      if (dayOf(closesAt) !== dayOf(row.closesAt)) patch.closesAt = closesAt;
      if (dayOf(opensAt) !== dayOf(row.opensAt)) patch.opensAt = opensAt;
      if (
        isFound(extraction.opportunityType) &&
        extraction.opportunityType.value !== row.opportunityType
      ) {
        patch.opportunityType = extraction.opportunityType.value;
      }

      // The award columns are re-derived too, so a figure the extractor no
      // longer accepts (a unit rate, a competing figure) is cleared rather than
      // left standing in the draft.
      const funding = fundingFields(extraction);
      if (funding.currencyCode !== row.currencyCode) {
        patch.currencyCode = funding.currencyCode;
      }
      if (funding.fundingMinMinor !== row.fundingMinMinor) {
        patch.fundingMinMinor = funding.fundingMinMinor;
      }
      if (funding.fundingMaxMinor !== row.fundingMaxMinor) {
        patch.fundingMaxMinor = funding.fundingMaxMinor;
      }
      if (funding.fixedAwardMinor !== row.fixedAwardMinor) {
        patch.fixedAwardMinor = funding.fixedAwardMinor;
      }

      // Type, instrument and structure are written together, so a corrected
      // type cannot leave a prize instrument on a grant.
      const type =
        (patch.opportunityType as OpportunityType | undefined) ?? row.opportunityType;
      const instrument = instrumentForType(type);
      const structure = structureForType(type);
      if (instrument !== row.financialInstrument) patch.financialInstrument = instrument;
      if (structure !== row.fundingStructure) patch.fundingStructure = structure;

      const effectiveOpens = (patch.opensAt as Date | null | undefined) ?? row.opensAt;
      const effectiveCloses = (patch.closesAt as Date | null | undefined) ?? row.closesAt;
      if (effectiveOpens && effectiveCloses && effectiveOpens >= effectiveCloses) {
        results.push({
          id: row.id,
          url: row.url,
          outcome: "date_conflict",
          patch: keysOf(patch),
        });
        continue;
      }

      if (Object.keys(patch).length === 0) {
        results.push({ id: row.id, url: row.url, outcome: "unchanged" });
        continue;
      }

      if (!apply) {
        results.push({
          id: row.id,
          url: row.url,
          outcome: "would_change",
          patch: keysOf(patch),
        });
        continue;
      }

      await updateOpportunityDraftRecord(db, admin, row.id, patch);
      results.push({
        id: row.id,
        url: row.url,
        outcome: "updated",
        patch: keysOf(patch),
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
      { event: "draft_remediate", applied: apply, drafts: rows.length, results },
      null,
      2,
    ),
  );
}

function keysOf(patch: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(patch).map(([key, value]) => [
      key,
      value instanceof Date ? value.toISOString() : value,
    ]),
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
