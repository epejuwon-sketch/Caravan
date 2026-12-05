import "server-only";

import { AppError } from "@/lib/errors";
import { requireSystemContext, systemContext } from "@/modules/auth/access";
import { getDatabase, type Database } from "@/modules/database/client";

import { discoveryEnabled, discoveryLimits, discoveryNetworkAllowed } from "../config";
import { importCuratedOpportunities, type CuratedImportOptions } from "../import/curated";
import {
  runSource,
  type PipelineDependencies,
  type RunSourceResult,
} from "../ingestion/pipeline";
import { createFetcher } from "../retrieval/fetcher";
import * as repo from "../repositories";
import { runDueSources } from "../scheduling/scheduler";
import { discoverySourceInputSchema, type DiscoverySourceInput } from "../schemas";

/**
 * Application-facing entry points.
 *
 * Discovery is off unless an operator enables it, and outbound retrieval is off
 * separately, so a development machine or a test run cannot reach the public
 * internet by accident. Both switches are checked here rather than deep in the
 * pipeline, so the reason a run did not start is obvious to the caller.
 */

export function discoveryReadiness() {
  return {
    enabled: discoveryEnabled(),
    networkAllowed: discoveryNetworkAllowed(),
    limits: discoveryLimits(),
  };
}

function assertEnabled(): void {
  if (!discoveryEnabled()) {
    throw new AppError(
      "Discovery is disabled. Set DISCOVERY_ENABLED=true to allow runs.",
      {
        code: "NOT_CONFIGURED",
      },
    );
  }
}

function assertCanRun(): void {
  if (!discoveryEnabled()) {
    throw new AppError(
      "Discovery is disabled. Set DISCOVERY_ENABLED=true to allow runs.",
      {
        code: "NOT_CONFIGURED",
      },
    );
  }
  if (!discoveryNetworkAllowed()) {
    throw new AppError(
      "Outbound discovery is disabled. Set DISCOVERY_ALLOW_NETWORK=true to allow retrieval.",
      { code: "NOT_CONFIGURED" },
    );
  }
}

export async function registerDiscoverySource(
  input: DiscoverySourceInput,
  options: { readonly db?: Database } = {},
) {
  const db = options.db ?? getDatabase();
  return repo.registerSource(db, systemContext("admin_console"), input);
}

export async function importCuratedFile(
  options: CuratedImportOptions & { readonly db?: Database },
): Promise<Awaited<ReturnType<typeof importCuratedOpportunities>>> {
  assertEnabled();
  const db = options.db ?? getDatabase();
  return importCuratedOpportunities(db, systemContext("discovery"), {
    sourceSlug: options.sourceSlug,
    format: options.format,
    content: options.content,
    dryRun: options.dryRun ?? false,
    requestId: options.requestId ?? null,
  });
}

export async function runSourceBySlug(
  slug: string,
  options: {
    readonly trigger?: "manual" | "schedule" | "admin";
    readonly dryRun?: boolean;
    readonly maxDocuments?: number;
    readonly requestId?: string | null;
    readonly db?: Database;
    readonly fetcher?: PipelineDependencies["fetcher"];
  } = {},
): Promise<RunSourceResult> {
  assertCanRun();
  const db = options.db ?? getDatabase();
  const context = systemContext("discovery");

  const source = await repo.findSourceBySlug(db, context, slug);
  if (!source) throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });
  if (source.status !== "active") {
    throw new AppError("The discovery source is not active.", { code: "CONFLICT" });
  }

  return runSource(
    db,
    context,
    source,
    {
      trigger: options.trigger ?? "manual",
      requestId: options.requestId ?? null,
      dryRun: options.dryRun ?? false,
      ...(options.maxDocuments !== undefined
        ? { maxDocuments: options.maxDocuments }
        : {}),
    },
    { fetcher: options.fetcher ?? createFetcher() },
  );
}

export async function runDueDiscoverySources(
  options: {
    readonly limit?: number;
    readonly db?: Database;
    readonly fetcher?: PipelineDependencies["fetcher"];
    readonly requestId?: string | null;
  } = {},
) {
  assertCanRun();
  const db = options.db ?? getDatabase();
  return runDueSources(
    db,
    systemContext("discovery"),
    { fetcher: options.fetcher ?? createFetcher() },
    {
      ...(options.limit !== undefined ? { limit: options.limit } : {}),
      ...(options.requestId !== undefined ? { requestId: options.requestId } : {}),
    },
  );
}

export async function listDiscoverySources(db: Database = getDatabase()) {
  return repo.listSources(db, systemContext("admin_console"));
}

export async function listDiscoveryRuns(
  options: {
    readonly sourceId?: string;
    readonly limit?: number;
    readonly db?: Database;
  } = {},
) {
  const db = options.db ?? getDatabase();
  return repo.listRuns(db, systemContext("admin_console"), {
    ...(options.sourceId ? { sourceId: options.sourceId } : {}),
    ...(options.limit ? { limit: options.limit } : {}),
  });
}

export async function reviewDuplicateMatches(options: { readonly db?: Database } = {}) {
  const db = options.db ?? getDatabase();
  return repo.listMatches(
    db,
    requireSystemContext(systemContext("admin_console"), ["admin_console"]),
    {
      status: "pending_review",
    },
  );
}

export { discoverySourceInputSchema };
