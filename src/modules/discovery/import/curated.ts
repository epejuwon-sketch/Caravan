import "server-only";

import { ZodError } from "zod";

import { requireSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import type { DiscoveryRun, DiscoverySource } from "@/modules/database/schema";

import { assessDuplicate } from "../deduplication/match";
import { parseDate } from "../normalisation/date";
import { extractMoney } from "../normalisation/money";
import { canonicaliseUrl } from "../normalisation/url";
import { sha256Hex, truncate } from "../normalisation/text";
import {
  createDraftFromCandidate,
  loadExistingIdentities,
  loadVocabulary,
  type RunSourceResult,
} from "../ingestion/pipeline";
import * as discoveryRepo from "../repositories";
import { curatedRowSchema, type CandidateDraft, type CuratedRow } from "../schemas";
import type {
  ExtractedOpportunity,
  ExtractedField,
  FieldStatus,
} from "../extraction/extract";
import type { SourceDocument } from "../extraction/extract";

/**
 * Curated CSV/JSON import.
 *
 * A reviewer prepares a file of opportunities with the official page for each
 * one. The import is not a shortcut around provenance: every row becomes a
 * candidate with its URL, a pending source and unaccepted claims, exactly like a
 * fetched page. It is the same draft-only path, with `curated_import` recorded
 * as the extraction method so the origin of the data is never ambiguous.
 */

export interface CuratedImportOptions {
  readonly sourceSlug: string;
  readonly format: "csv" | "json";
  readonly content: string;
  readonly dryRun?: boolean;
  readonly requestId?: string | null;
}

export interface CuratedImportResult extends RunSourceResult {
  readonly rowErrors: readonly { readonly row: number; readonly message: string }[];
}

/** RFC 4180-style CSV: quoted fields, doubled quotes, CRLF or LF. */
export function parseCsv(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]!;

    if (quoted) {
      if (char === '"') {
        if (input[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += char;
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((entry) => entry.some((value) => value.trim().length > 0));
}

export function rowsFromCsv(content: string): Record<string, string>[] {
  const [header, ...body] = parseCsv(content);
  if (!header) return [];
  const columns = header.map((name) => name.trim());
  return body.map((values) => {
    const record: Record<string, string> = {};
    columns.forEach((column, index) => {
      record[column] = (values[index] ?? "").trim();
    });
    return record;
  });
}

export function rowsFromJson(content: string): Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(content);
  if (Array.isArray(parsed)) return parsed as Record<string, unknown>[];
  if (
    parsed &&
    typeof parsed === "object" &&
    Array.isArray((parsed as { rows?: unknown }).rows)
  ) {
    return (parsed as { rows: Record<string, unknown>[] }).rows;
  }
  throw new Error(
    "The JSON import must be an array of rows or an object with a rows array.",
  );
}

function field<T>(value: T | null | undefined): ExtractedField<T> {
  if (value === null || value === undefined)
    return { value: null, status: "not_stated", raw: null };
  if (typeof value === "string" && value.trim().length === 0) {
    return { value: null, status: "not_stated", raw: null };
  }
  return { value, status: "found" as FieldStatus, raw: String(value) };
}

function list(value: string | undefined): string[] | undefined {
  if (!value) return undefined;
  const items = value
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return items.length > 0 ? items : undefined;
}

function dateValue(value: string | undefined): ExtractedField<string> {
  if (!value) return { value: null, status: "not_stated", raw: null };
  const parsed = parseDate(value);
  if (parsed.status === "found" && parsed.iso) {
    return { value: parsed.iso, status: "found", raw: value };
  }
  const status = parsed.status === "not_found" ? "not_stated" : parsed.status;
  return { value: null, status, raw: value };
}

const NO_CLASSIFICATION = {
  instrument: "unknown",
  basis: "none",
  confidence: 0,
  evidence: null,
  components: [],
  ambiguous: false,
} as const;

function fundingValue(row: CuratedRow): ExtractedOpportunity["funding"] {
  if (!row.amount) {
    return {
      kind: { value: null, status: "not_stated", raw: null },
      currencyCode: row.currency
        ? field(row.currency.toUpperCase())
        : field<string>(null),
      minMinor: field<number>(null),
      maxMinor: field<number>(null),
      fixedMinor: field<number>(null),
      statements: [],
      tiers: [],
      rates: [],
      instrument: NO_CLASSIFICATION,
    };
  }

  const money = extractMoney(`${row.currency ?? ""} ${row.amount}`);
  const amount = money.amounts[0];
  if (!amount || money.ambiguous) {
    return {
      kind: { value: null, status: "ambiguous", raw: row.amount },
      currencyCode: field<string>(row.currency?.toUpperCase() ?? null),
      minMinor: field<number>(null),
      maxMinor: field<number>(null),
      fixedMinor: field<number>(null),
      statements: [],
      tiers: [],
      rates: [],
      instrument: NO_CLASSIFICATION,
    };
  }

  return {
    kind: field("fixed"),
    currencyCode: field<string>(amount.currencyCode),
    minMinor: field<number>(null),
    maxMinor: field<number>(null),
    fixedMinor: field<number>(amount.minorUnits),
    tiers: [],
    rates: [],
    instrument: NO_CLASSIFICATION,
    statements: [
      {
        kind: "fixed",
        amountMinor: amount.minorUnits,
        currencyCode: amount.currencyCode,
        qualifier: null,
        basisPoints: null,
        beneficiaryCategory: null,
        period: null,
        awardCount: null,
        wording: row.amount,
      },
    ],
  };
}

function extractionFromRow(row: CuratedRow): ExtractedOpportunity {
  const description = row.summary && row.summary.length > 0 ? row.summary : null;
  return {
    title: field<string>(row.title),
    providerName: field<string>(row.provider ?? null),
    description: field<string>(description),
    opportunityType: { value: null, status: "not_stated", raw: null },
    deadline: dateValue(row.deadline),
    deadlineTimezone: field<string>(null),
    opensAt: dateValue(row.opensAt),
    funding: fundingValue(row),
    countries: field<string[]>(list(row.countries)),
    applicantTypes: field<string[]>(list(row.applicantTypes)),
    categories: field<string[]>(list(row.categories)),
    applicationUrl: field<string>(row.applicationUrl ?? null),
    applicationInstructions: field<string>(null),
    rollingDeadline: field<boolean>(null),
    sourcePublishedAt: field<string>(null),
    sourceUpdatedAt: field<string>(null),
    warnings: [],
    suspiciousInstruction: false,
    excerpt: truncate(description ?? "", 1200),
  };
}

export async function importCuratedOpportunities(
  db: Database,
  context: AccessContext,
  options: CuratedImportOptions,
): Promise<CuratedImportResult> {
  requireSystemContext(context, ["discovery", "admin_console"]);

  const source: DiscoverySource | null = await discoveryRepo.findSourceBySlug(
    db,
    context,
    options.sourceSlug,
  );
  if (!source) throw new Error("Discovery source not found.");
  if (source.status !== "active") throw new Error("The discovery source is not active.");

  const run: DiscoveryRun = await discoveryRepo.startRun(db, context, {
    sourceId: source.id,
    trigger: "manual",
    requestId: options.requestId ?? null,
  });

  const counts = {
    retrievedCount: 0,
    extractedCount: 0,
    failedCount: 0,
    duplicateCount: 0,
    draftCount: 0,
    changedCount: 0,
    rejectedCount: 0,
  };
  const rowErrors: { row: number; message: string }[] = [];

  const rawRows =
    options.format === "csv"
      ? rowsFromCsv(options.content)
      : rowsFromJson(options.content);

  const vocabulary = await loadVocabulary(db);
  const existing = await loadExistingIdentities(db);
  const now = new Date();

  for (const [index, rawRow] of rawRows.entries()) {
    counts.retrievedCount += 1;

    let row: CuratedRow;
    try {
      row = curatedRowSchema.parse(rawRow);
    } catch (error) {
      const message =
        error instanceof ZodError
          ? error.issues
              .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
              .join("; ")
          : "The row could not be read.";
      rowErrors.push({ row: index + 1, message });
      counts.failedCount += 1;
      await discoveryRepo.addRunError(db, context, {
        runId: run.id,
        stage: "extraction",
        code: "invalid_row",
        message: `Row ${index + 1}: ${message}`,
      });
      continue;
    }

    const extraction = extractionFromRow(row);
    const canonicalUrl = canonicaliseUrl(row.url) ?? row.url;
    const document: SourceDocument = {
      url: row.url,
      title: row.title,
      summary: row.summary ?? null,
      text: row.summary ?? "",
      siteName: row.provider ?? null,
      publishedAt: null,
      updatedAt: null,
      links: [],
    };

    const draft: CandidateDraft = {
      originalUrl: row.url,
      canonicalUrl,
      title: row.title,
      providerName: row.provider ?? null,
      httpStatus: null,
      contentSha256: sha256Hex(JSON.stringify(rawRow)),
      extractionMethod: "curated_import",
      extractionStatus: "extracted",
      evidenceExcerpt: row.summary ?? null,
      extracted: { ...extraction, warnings: [...extraction.warnings] },
    };

    counts.extractedCount += 1;
    if (options.dryRun) continue;

    const saved = await discoveryRepo.upsertCandidate(db, context, {
      ...draft,
      runId: run.id,
      sourceId: source.id,
      retrievedAt: now,
    });
    if (saved.changed) counts.changedCount += 1;

    const match = assessDuplicate(
      {
        canonicalUrl,
        title: row.title,
        providerName: row.provider ?? null,
        applicationUrl: row.applicationUrl ?? null,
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
      canonicalUrl,
      document,
      extraction,
      contentSha256: draft.contentSha256,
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
        canonicalUrls: [canonicalUrl],
        title: row.title,
        providerName: row.provider ?? source.name,
        applicationUrl: row.applicationUrl ?? null,
      });
    }
  }

  if (counts.failedCount === 0) {
    await discoveryRepo.recordSuccess(db, context, source.id, now);
  }

  const status: RunSourceResult["status"] =
    counts.failedCount > 0
      ? counts.extractedCount > 0
        ? "partial"
        : "failed"
      : "succeeded";

  const finished = await discoveryRepo.finishRun(db, context, {
    runId: run.id,
    status,
    counts,
    errorSummary:
      counts.failedCount > 0
        ? `${counts.failedCount} row(s) could not be imported.`
        : null,
  });

  return { run: finished, status, counts, rowErrors };
}
