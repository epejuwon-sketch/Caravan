import "./load-env";

/**
 * Reads every draft, states whether its evidence is complete enough for a
 * reviewer to look at, and optionally moves the ones that pass into the review
 * queue.
 *
 *   npm run register:submit            # report only
 *   npm run register:submit -- --apply # submit the records that pass
 *
 * A draft is submitted, never approved: verification and publication remain a
 * named reviewer's decision (`transitionOpportunityStatus` refuses them from a
 * system context).
 */
import { and, eq, inArray, sql } from "drizzle-orm";

import { systemContext } from "@/modules/auth/access";
import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import {
  discoveryCandidateMatches,
  discoveryCandidates,
  opportunityEvidence,
  opportunitySources,
  opportunities,
} from "@/modules/database/schema";
import { submitOpportunityForReview } from "@/modules/opportunities/service";

const ADMIN = systemContext("admin_console");

/** Claims a reviewer needs before the record can be judged at all. */
const REQUIRED_CLAIMS = ["provider_identity", "programme_purpose"] as const;

interface Assessment {
  readonly id: string;
  readonly title: string;
  readonly sources: number;
  readonly claims: number;
  readonly claimKinds: string[];
  readonly blockers: string[];
  readonly warnings: string[];
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  if (!isDatabaseConfigured()) {
    console.error("DATABASE_URL is not configured.");
    process.exitCode = 1;
    return;
  }
  const db = getDatabase();

  const drafts = await db
    .select({
      id: opportunities.id,
      title: opportunities.title,
      description: opportunities.description,
      closesAt: opportunities.closesAt,
      status: opportunities.status,
    })
    .from(opportunities)
    .where(eq(opportunities.status, "draft"))
    .orderBy(opportunities.title);

  const ids = drafts.map((draft) => draft.id);
  const sourceCounts = new Map<string, number>();
  const claimKinds = new Map<string, string[]>();
  const pendingMatches = new Set<string>();

  if (ids.length > 0) {
    const sourceRows = await db
      .select({
        opportunityId: opportunitySources.opportunityId,
        count: sql<number>`count(*)::int`,
      })
      .from(opportunitySources)
      .where(inArray(opportunitySources.opportunityId, ids))
      .groupBy(opportunitySources.opportunityId);
    for (const row of sourceRows) sourceCounts.set(row.opportunityId, row.count);

    const claimRows = await db
      .select({
        opportunityId: opportunityEvidence.opportunityId,
        claim: opportunityEvidence.claim,
      })
      .from(opportunityEvidence)
      .where(inArray(opportunityEvidence.opportunityId, ids));
    for (const row of claimRows) {
      const list = claimKinds.get(row.opportunityId) ?? [];
      list.push(row.claim);
      claimKinds.set(row.opportunityId, list);
    }

    const matchRows = await db
      .select({
        candidateId: discoveryCandidateMatches.candidateId,
        opportunityId: discoveryCandidates.opportunityId,
      })
      .from(discoveryCandidateMatches)
      .innerJoin(
        discoveryCandidates,
        eq(discoveryCandidates.id, discoveryCandidateMatches.candidateId),
      )
      .where(
        and(
          inArray(discoveryCandidateMatches.status, ["pending_review", "unresolved"]),
          inArray(discoveryCandidates.opportunityId, ids),
        ),
      );
    for (const row of matchRows) {
      if (row.opportunityId) pendingMatches.add(row.opportunityId);
    }
  }

  const assessments: Assessment[] = drafts.map((draft) => {
    const claims = claimKinds.get(draft.id) ?? [];
    const blockers: string[] = [];
    const warnings: string[] = [];

    const sources = sourceCounts.get(draft.id) ?? 0;
    if (sources === 0) blockers.push("no cited source");

    for (const claim of REQUIRED_CLAIMS) {
      if (!claims.includes(claim)) blockers.push(`no ${claim} evidence`);
    }

    const hasDateEvidence =
      claims.includes("deadline") || claims.includes("opening_date");
    // A programme whose closing date is a rule ("three months from publication")
    // is still evidenced; the reviewer decides what date that means.
    const statesDeadlineRule =
      /\bdeadline\b|\bclosing date\b|\bapplications? (?:open|close)\b/i.test(
        draft.description ?? "",
      );
    if (!hasDateEvidence && !draft.closesAt) {
      if (statesDeadlineRule) {
        warnings.push("closing date is stated as a rule, not a date");
      } else {
        blockers.push("no closing or opening date evidenced");
      }
    }
    if (!claims.includes("award_amount")) warnings.push("no amount evidenced");
    if (pendingMatches.has(draft.id)) blockers.push("unresolved duplicate match");

    return {
      id: draft.id,
      title: draft.title,
      sources,
      claims: claims.length,
      claimKinds: [...new Set(claims)].sort(),
      blockers,
      warnings,
    };
  });

  const ready = assessments.filter((row) => row.blockers.length === 0);
  const held = assessments.filter((row) => row.blockers.length > 0);

  for (const row of assessments) {
    const state = row.blockers.length === 0 ? "READY" : "HOLD";
    console.log(
      [
        state.padEnd(5),
        String(row.sources).padStart(2),
        String(row.claims).padStart(2),
        row.title.slice(0, 70).padEnd(72),
        row.blockers.length > 0 ? `blockers: ${row.blockers.join("; ")}` : "",
        row.warnings.length > 0 ? `warnings: ${row.warnings.join("; ")}` : "",
      ]
        .join(" ")
        .trimEnd(),
    );
  }

  console.log(
    `\n${assessments.length} draft(s): ${ready.length} ready, ${held.length} held back.`,
  );

  if (!apply) {
    console.log("Report only. Re-run with --apply to submit the ready records.");
    return;
  }

  let submitted = 0;
  for (const row of ready) {
    await submitOpportunityForReview(db, ADMIN, row.id);
    submitted += 1;
  }
  console.log(`Submitted ${submitted} record(s) for review.`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
