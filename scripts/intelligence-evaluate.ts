import "./load-env";

/**
 * Controlled evaluation of the Gemini extraction prompt.
 *
 * Two rules govern this script:
 *
 * 1. It never invents a result. Without a configured key it reports
 *    NOT_CONFIGURED and stops; it does not replay a fixture as if it were live.
 * 2. It never fetches a source whose governance limits retrieval. A case marked
 *    `stored-only` is skipped, and the skip is reported.
 *
 * Scoring compares what the model returned with expectations taken from the
 * committed register, which was read from the official pages. A field the
 * register does not state is not scored: an unscored field is not a pass.
 */
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import { systemContext } from "@/modules/auth/access";
import { closeDatabase, getDatabase } from "@/modules/database/client";
import { documentFromHtml } from "@/modules/discovery/extraction/document";
import { findSourceBySlug } from "@/modules/discovery/repositories";
import { createFetcher } from "@/modules/discovery/retrieval/fetcher";
import {
  analyseDocument,
  type AnalysisOutcome,
} from "@/modules/intelligence/gemini/analyse";
import {
  GEMINI_PROMPT_VERSION,
  readGeminiConfiguration,
} from "@/modules/intelligence/gemini/config";
import { estimateCostMicros } from "@/modules/intelligence/gemini/pricing";
import { assertBudget, createRunBudget } from "@/modules/intelligence/budget";
import * as intelligenceRepo from "@/modules/intelligence/repository";

const CASES_PATH = path.join(process.cwd(), "governance", "ai-evaluation-cases.json");
const SYSTEM = systemContext("admin_console");

const expectedSchema = z
  .object({
    title: z.string().optional(),
    funder: z.string().optional(),
    currency: z.string().nullable().optional(),
    closingDate: z.string().optional(),
    amountAbsent: z.boolean().optional(),
  })
  .strict();

const caseSchema = z.object({
  id: z.string(),
  label: z.string(),
  sourceSlug: z.string(),
  url: z.string().url(),
  fetch: z.enum(["allowed", "stored-only"]),
  focus: z.string(),
  expected: expectedSchema,
});

const casesFileSchema = z.object({
  version: z.number().int(),
  promptVersion: z.string(),
  notes: z.string(),
  cases: z.array(caseSchema).min(1),
});

type EvaluationCase = z.infer<typeof caseSchema>;

function argument(name: string): string | null {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? (process.argv[index + 1] ?? null) : null;
}

function normalise(value: string): string {
  return value.toLowerCase().replace(/[£$,]/g, "").replace(/\s+/g, " ").trim();
}

function claimValue(outcome: AnalysisOutcome, field: string): string | null {
  return outcome.claims.find((claim) => claim.field === field)?.value ?? null;
}

interface Score {
  readonly field: string;
  readonly expected: string | boolean;
  readonly actual: string | null;
  readonly passed: boolean;
}

function scoreCase(outcome: AnalysisOutcome, expected: z.infer<typeof expectedSchema>) {
  const scores: Score[] = [];
  const compare = (field: "title" | "funder" | "closingDate") => {
    const want = expected[field];
    if (want === undefined) return;
    const actual = claimValue(outcome, field);
    const passed =
      actual !== null &&
      (normalise(actual).includes(normalise(want)) ||
        normalise(want).includes(normalise(actual)));
    scores.push({ field, expected: want, actual, passed });
  };
  compare("title");
  compare("funder");
  compare("closingDate");

  if (expected.currency !== undefined) {
    const actual = claimValue(outcome, "currency");
    const passed =
      expected.currency === null
        ? actual === null
        : actual !== null && normalise(actual) === normalise(expected.currency);
    scores.push({
      field: "currency",
      expected: expected.currency ?? "absent",
      actual,
      passed,
    });
  }
  if (expected.amountAbsent !== undefined) {
    const actual = claimValue(outcome, "amountText");
    const passed = expected.amountAbsent ? actual === null : actual !== null;
    scores.push({
      field: "amountText",
      expected: expected.amountAbsent ? "absent" : "present",
      actual,
      passed,
    });
  }
  return scores;
}

async function main(): Promise<void> {
  const raw = JSON.parse(await readFile(CASES_PATH, "utf8")) as unknown;
  const parsed = casesFileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`The case file is invalid: ${parsed.error.issues[0]?.message ?? ""}`);
  }

  const configuration = readGeminiConfiguration();
  if (!configuration.configured) {
    console.log(
      JSON.stringify(
        {
          status: "NOT_CONFIGURED",
          detail:
            "No Gemini key is present, so no evaluation was run. Nothing below is a live result.",
          problems: configuration.problems,
          promptVersion: GEMINI_PROMPT_VERSION,
          cases: parsed.data.cases.map((entry) => entry.id),
        },
        null,
        2,
      ),
    );
    return;
  }

  if (!process.argv.includes("--live")) {
    console.log(
      JSON.stringify(
        {
          status: "NOT_RUN",
          detail: "A key is configured but --live was not passed; no request was sent.",
          model: configuration.model,
        },
        null,
        2,
      ),
    );
    return;
  }

  const only = argument("case");
  const maxCalls = Number(argument("max-calls") ?? "8");
  const outPath = path.resolve(argument("out") ?? "ai-evaluation-results.json");
  const db = getDatabase();
  await assertBudget(db, configuration);
  const runBudget = createRunBudget(Number.isFinite(maxCalls) ? maxCalls : 8);
  const fetcher = createFetcher();

  const results = [];
  for (const entry of parsed.data.cases) {
    if (only && entry.id !== only) continue;
    if (entry.fetch === "stored-only") {
      results.push({
        id: entry.id,
        status: "SKIPPED_RESTRICTED",
        detail: "The source's governance limits retrieval; no page was fetched.",
      });
      continue;
    }
    const source = await findSourceBySlug(db, SYSTEM, entry.sourceSlug);
    if (!source) {
      results.push({ id: entry.id, status: "SOURCE_NOT_FOUND" });
      continue;
    }
    runBudget.take();
    try {
      const page = await fetcher.fetch(entry.url, {
        allowedDomains: source.allowedDomains,
      });
      if (page.status >= 400) {
        results.push({ id: entry.id, status: "FETCH_FAILED", httpStatus: page.status });
        continue;
      }
      const document = documentFromHtml(page.body, page.finalUrl);
      const { outcome, call } = await analyseDocument({
        config: configuration,
        url: page.finalUrl,
        title: document.title,
        text: document.text,
      });
      const cost = estimateCostMicros({
        model: call.modelReported ?? call.model,
        promptTokens: call.usage?.promptTokens ?? null,
        outputTokens: call.usage?.outputTokens ?? null,
      });
      const scores = scoreCase(outcome, entry.expected);
      await intelligenceRepo.recordInvocation(db, {
        model: call.model,
        modelReported: call.modelReported,
        purpose: "evaluation",
        status: "succeeded",
        latencyMs: call.latencyMs,
        promptChars: call.promptChars,
        outputChars: call.outputChars,
        promptVersion: GEMINI_PROMPT_VERSION,
        promptTokens: call.usage?.promptTokens ?? null,
        outputTokens: call.usage?.outputTokens ?? null,
        thoughtTokens: call.usage?.thoughtTokens ?? null,
        totalTokens: call.usage?.totalTokens ?? null,
        attempts: call.attempts,
        estimatedCostMicros: cost.known ? cost.micros : null,
        sourceId: source.id,
        documentUrl: page.finalUrl,
      });
      results.push({
        id: entry.id,
        status: "EVALUATED",
        model: call.model,
        modelReported: call.modelReported,
        modelRouted: call.modelRouted,
        promptVersion: GEMINI_PROMPT_VERSION,
        latencyMs: call.latencyMs,
        attempts: call.attempts,
        tokens: call.usage,
        estimatedCostMicros: cost.known ? cost.micros : null,
        costStatus: cost.known ? "ESTIMATED" : "COST_UNKNOWN",
        scores,
        unsupportedClaims: outcome.dropped,
        duplicates: outcome.duplicates,
        missingInformation: outcome.missingInformation,
        contradictions: outcome.contradictions,
        claims: outcome.claims,
      });
    } catch (error) {
      results.push({
        id: entry.id,
        status: "ERROR",
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const evaluated = results.filter((row) => row.status === "EVALUATED");
  const summary = {
    status: "EVALUATED",
    promptVersion: GEMINI_PROMPT_VERSION,
    model: configuration.model,
    cases: results.length,
    evaluated: evaluated.length,
    passed: evaluated.reduce(
      (total, row) => total + (row.scores?.filter((s) => s.passed).length ?? 0),
      0,
    ),
    scored: evaluated.reduce((total, row) => total + (row.scores?.length ?? 0), 0),
    results,
  };
  await writeFile(outPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ ...summary, results: undefined, out: outPath }, null, 2));
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "evaluate_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
