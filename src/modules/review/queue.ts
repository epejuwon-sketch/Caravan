import "server-only";

import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { systemContext } from "@/modules/auth/access";
import * as repo from "@/modules/database/repositories/review";
import * as discoveryRepo from "@/modules/discovery/repositories";
import { listOpportunityStatusHistory } from "@/modules/database/repositories/opportunities";
import { requireReviewer } from "./authorisation";

/**
 * Reviewer read models.
 *
 * The queue is one query over a UNION of queue categories, so pagination and
 * totals cannot disagree. Private notes are only reachable from the detail
 * models, which require the inspect permission.
 */

const INTERNAL = systemContext("admin_console");

export interface ReviewQueuePage {
  readonly rows: readonly repo.ReviewQueueRow[];
  readonly counts: Record<repo.ReviewQueueCategory, number>;
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

export async function getReviewQueue(
  db: Database,
  actor: Actor,
  filters: repo.ReviewQueueFilters,
): Promise<ReviewQueuePage> {
  await requireReviewer(db, actor, "review_queue.read");

  const limit = Math.min(Math.max(filters.limit ?? 25, 1), 100);
  const offset = Math.max(filters.offset ?? 0, 0);
  const [rows, counts] = await Promise.all([
    repo.loadReviewQueue(db, INTERNAL, { ...filters, limit, offset }),
    repo.countReviewQueue(db, INTERNAL, filters),
  ]);

  return {
    rows,
    counts,
    total: Object.values(counts).reduce((sum, count) => sum + count, 0),
    limit,
    offset,
  };
}

export async function getCandidateDetail(
  db: Database,
  actor: Actor,
  candidateId: string,
) {
  await requireReviewer(db, actor, "review_candidate.inspect");

  const candidate = await repo.findCandidateForReview(db, INTERNAL, candidateId);
  if (!candidate) return null;

  const [matches, changes, decisions, tasks, assignment] = await Promise.all([
    repo.listMatchesForCandidate(db, INTERNAL, candidateId),
    discoveryRepo.listChanges(db, INTERNAL, candidateId),
    repo.listReviewDecisions(db, INTERNAL, "candidate", candidateId),
    repo.listTasksForSubject(db, INTERNAL, "candidate", candidateId),
    repo.findActiveAssignment(db, INTERNAL, "candidate", candidateId),
  ]);

  const opportunity = candidate.opportunity_id
    ? await repo.findOpportunityForReview(db, INTERNAL, candidate.opportunity_id)
    : undefined;

  return { candidate, matches, changes, decisions, tasks, assignment, opportunity };
}

export async function getOpportunityDetail(
  db: Database,
  actor: Actor,
  opportunityId: string,
) {
  await requireReviewer(db, actor, "review_candidate.inspect");

  const opportunity = await repo.findOpportunityForReview(db, INTERNAL, opportunityId);
  if (!opportunity) return null;

  const [
    sources,
    evidence,
    evidenceDecisions,
    conflicts,
    matches,
    verifications,
    tasks,
    assignment,
    decisions,
    history,
    provenance,
  ] = await Promise.all([
    repo.listSourcesForOpportunity(db, INTERNAL, opportunityId),
    repo.listEvidenceForOpportunity(db, INTERNAL, opportunityId),
    repo.listEvidenceDecisionsForOpportunity(db, INTERNAL, opportunityId),
    repo.listConflicts(db, INTERNAL, opportunityId),
    repo.listMatchesForOpportunity(db, INTERNAL, opportunityId),
    repo.listVerifications(db, INTERNAL, opportunityId),
    repo.listOpenTasks(db, INTERNAL, "opportunity", opportunityId),
    repo.findActiveAssignment(db, INTERNAL, "opportunity", opportunityId),
    repo.listReviewDecisions(db, INTERNAL, "opportunity", opportunityId),
    listOpportunityStatusHistory(db, INTERNAL, opportunityId),
    repo.findDiscoveryProvenance(db, INTERNAL, opportunityId),
  ]);

  const latestDecisionByEvidence = new Map<string, (typeof evidenceDecisions)[number]>();
  for (const decision of evidenceDecisions) {
    if (!latestDecisionByEvidence.has(decision.evidence_id)) {
      latestDecisionByEvidence.set(decision.evidence_id, decision);
    }
  }

  return {
    opportunity,
    sources,
    evidence,
    evidenceDecisions,
    latestDecisionByEvidence,
    conflicts,
    matches,
    verifications,
    tasks,
    assignment,
    decisions,
    history,
    provenance,
  };
}
