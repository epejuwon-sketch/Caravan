import "server-only";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { systemContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import * as evidenceRepo from "@/modules/database/repositories/evidence";
import { getDatabase } from "@/modules/database/client";
import { requireReviewer } from "@/modules/review/authorisation";

import { sourceHealthReport } from "../governance/health";
import * as discoveryRepo from "../repositories";
import { runSourceBySlug } from "./discovery-service";

/**
 * Reviewer-facing discovery operations.
 *
 * Authorisation happens here, once per call, against a specific permission; the
 * repositories below then run in the narrow internal context they expect. A
 * route never passes a caller-supplied identity into a repository.
 */

const ADMIN = systemContext("admin_console");

export async function listSourcesForReviewer(db: Database, actor: Actor) {
  await requireReviewer(db, actor, "source.read");
  return discoveryRepo.listSources(db, ADMIN);
}

export async function getSourceForReviewer(db: Database, actor: Actor, sourceId: string) {
  await requireReviewer(db, actor, "source.read");
  const source = await discoveryRepo.findSourceById(db, ADMIN, sourceId);
  if (!source) throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });
  return source;
}

export async function getSourceHealthForReviewer(
  db: Database,
  actor: Actor,
  sourceId: string,
) {
  await requireReviewer(db, actor, "source.read");
  return sourceHealthReport(db, ADMIN, sourceId);
}

export async function listExecutionsForReviewer(
  db: Database,
  actor: Actor,
  options: { readonly sourceId?: string; readonly limit?: number } = {},
) {
  await requireReviewer(db, actor, "source.read");
  return discoveryRepo.listRuns(db, ADMIN, {
    ...(options.sourceId ? { sourceId: options.sourceId } : {}),
    ...(options.limit ? { limit: options.limit } : {}),
  });
}

export async function getExecutionForReviewer(
  db: Database,
  actor: Actor,
  executionId: string,
) {
  await requireReviewer(db, actor, "source.read");
  const runs = await discoveryRepo.listRuns(db, ADMIN, { limit: 200 });
  const run = runs.find((candidate) => candidate.id === executionId);
  if (!run) throw new AppError("Discovery execution not found.", { code: "NOT_FOUND" });
  const errors = await discoveryRepo.listRunErrors(db, ADMIN, executionId);
  return { run, errors };
}

export async function startExecutionForReviewer(
  db: Database,
  actor: Actor,
  input: { readonly sourceId: string; readonly dryRun?: boolean },
) {
  await requireReviewer(db, actor, "discovery.run");
  const source = await discoveryRepo.findSourceById(db, ADMIN, input.sourceId);
  if (!source) throw new AppError("Discovery source not found.", { code: "NOT_FOUND" });
  return runSourceBySlug(source.slug, {
    trigger: "admin",
    dryRun: input.dryRun ?? false,
    db,
  });
}

export async function getOpportunityEvidenceForReviewer(
  db: Database,
  actor: Actor,
  opportunityId: string,
) {
  await requireReviewer(db, actor, "review_candidate.inspect");
  const sources = await evidenceRepo.listSources(db, ADMIN, opportunityId);
  const withChecks = [];
  for (const source of sources) {
    withChecks.push({
      source,
      checks: await evidenceRepo.listSourceChecks(db, ADMIN, source.id),
      claims: await evidenceRepo.listEvidenceClaims(db, ADMIN, source.id),
    });
  }
  return { opportunityId, evidence: withChecks };
}

export async function listDuplicateCandidatesForReviewer(db: Database, actor: Actor) {
  await requireReviewer(db, actor, "review_duplicate.resolve");
  return discoveryRepo.listMatches(db, ADMIN, { status: "pending_review" });
}

export function defaultDatabase(): Database {
  return getDatabase();
}
