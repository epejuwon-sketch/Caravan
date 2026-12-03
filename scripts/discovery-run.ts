import "./load-env";

/**
 * Runs discovery from the command line.
 *
 *   npm run discovery:run -- --source <slug> [--dry-run] [--max-documents 5]
 *   npm run discovery:run -- --due [--limit 5]
 *   npm run discovery:run -- --source <slug> --import <file> --format csv|json
 *
 * Exit code 1 on a failed run or a refused start (disabled switches, unknown
 * source). Nothing is published: the pipeline only creates drafts.
 */
import { readFile } from "node:fs/promises";

import { closeDatabase, isDatabaseConfigured } from "@/modules/database/client";
import {
  discoveryReadiness,
  importCuratedFile,
  runDueDiscoverySources,
  runSourceBySlug,
} from "@/modules/discovery/services/discovery-service";

interface Arguments {
  readonly source: string | null;
  readonly due: boolean;
  readonly dryRun: boolean;
  readonly maxDocuments: number | null;
  readonly limit: number | null;
  readonly importPath: string | null;
  readonly format: "csv" | "json" | null;
}

function parseArguments(argv: readonly string[]): Arguments {
  const get = (flag: string): string | null => {
    const index = argv.indexOf(flag);
    return index >= 0 ? (argv[index + 1] ?? null) : null;
  };
  return {
    source: get("--source"),
    due: argv.includes("--due"),
    dryRun: argv.includes("--dry-run"),
    maxDocuments: get("--max-documents") ? Number(get("--max-documents")) : null,
    limit: get("--limit") ? Number(get("--limit")) : null,
    importPath: get("--import"),
    format:
      get("--format") === "json" ? "json" : get("--format") === "csv" ? "csv" : null,
  };
}

async function main(): Promise<void> {
  const args = parseArguments(process.argv.slice(2));
  const readiness = discoveryReadiness();

  if (!isDatabaseConfigured()) {
    console.log(JSON.stringify({ event: "discovery_run", state: "NOT_CONFIGURED" }));
    process.exitCode = 1;
    return;
  }
  if (!readiness.enabled || !readiness.networkAllowed) {
    console.log(JSON.stringify({ event: "discovery_run", state: "DISABLED", readiness }));
    process.exitCode = 1;
    return;
  }

  if (args.importPath) {
    if (!args.source || !args.format) {
      console.error(
        "Usage: npm run discovery:run -- --source <slug> --import <file> --format csv|json [--dry-run]",
      );
      process.exitCode = 2;
      return;
    }
    const content = await readFile(args.importPath, "utf8");
    const result = await importCuratedFile({
      sourceSlug: args.source,
      format: args.format,
      content,
      dryRun: args.dryRun,
    });
    console.log(
      JSON.stringify(
        {
          event: "discovery_import",
          source: args.source,
          status: result.status,
          counts: result.counts,
          rowErrors: result.rowErrors,
        },
        null,
        2,
      ),
    );
    if (result.status === "failed") process.exitCode = 1;
    return;
  }

  if (!args.source && !args.due) {
    console.error(
      "Usage: npm run discovery:run -- --source <slug> [--dry-run] | --due [--limit 5]",
    );
    process.exitCode = 2;
    return;
  }

  if (args.due) {
    const summary = await runDueDiscoverySources({
      ...(args.limit ? { limit: args.limit } : {}),
    });
    console.log(JSON.stringify({ event: "discovery_due", ...summary }, null, 2));
    if (summary.failures.length > 0) process.exitCode = 1;
    return;
  }

  const result = await runSourceBySlug(args.source!, {
    dryRun: args.dryRun,
    ...(args.maxDocuments ? { maxDocuments: args.maxDocuments } : {}),
  });
  console.log(
    JSON.stringify(
      {
        event: "discovery_source",
        source: args.source,
        status: result.status,
        counts: result.counts,
      },
      null,
      2,
    ),
  );
  if (result.status === "failed") process.exitCode = 1;
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "discovery_run_failed",
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
