import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as reviewRepo from "@/modules/database/repositories/review";
import { discoveryRuns, discoverySources } from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { discoveryOverview } from "@/modules/discovery/overview";
import * as discoveryRepo from "@/modules/discovery/repositories";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";
import * as intelligenceRepo from "@/modules/intelligence/repository";

import { actorFor, makeReviewer, truncateRegistry } from "./registry-helpers";
import { activateSource } from "./source-helpers";

const ADMIN = systemContext("admin_console");

function sourceInput(slug: string, host: string): DiscoverySourceInput {
  return {
    slug,
    name: `Source ${slug}`,
    category: "government_portal",
    baseUrl: `https://${host}/grants`,
    countryCode: "NG",
    languages: ["en"],
    retrievalMethod: "html",
    strategy: "listing_page",
    allowedDomains: [host],
    pollingIntervalMinutes: 1440,
    reliability: "unknown",
    config: { region: "africa" },
  };
}

describe("discoveryOverview", () => {
  let reviewerId: string;

  beforeAll(async () => {
    await runMigrations(getDatabase());
    await seedReferenceData(getDatabase());
  });

  beforeEach(async () => {
    await truncateRegistry();
    reviewerId = await makeReviewer("overview-reviewer@example.com");
    await reviewRepo.grantReviewer(getDatabase(), ADMIN, {
      userId: reviewerId,
      grantedByUserId: reviewerId,
      reason: "Test fixture: discovery oversight.",
      permissions: ["source.read", "discovery.run"],
    });
  });

  it("refuses an actor without reviewer access", async () => {
    const outsider = await makeReviewer("outsider@example.com");
    await expect(
      discoveryOverview(getDatabase(), actorFor(outsider)),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("counts only governance-approved sources as active", async () => {
    const approved = await discoveryRepo.registerSource(
      getDatabase(),
      ADMIN,
      sourceInput("approved-source", "approved.example.org"),
    );
    await activateSource(approved.id);
    await discoveryRepo.registerSource(
      getDatabase(),
      ADMIN,
      sourceInput("pending-source", "pending.example.org"),
    );

    const overview = await discoveryOverview(getDatabase(), actorFor(reviewerId));

    expect(overview.sources.total).toBe(2);
    expect(overview.sources.activeApproved).toBe(1);
    expect(overview.sources.neverRetrieved).toBe(2);
    expect(
      overview.sources.byStatus.find((row) => row.status === "discovered")?.count,
    ).toBe(1);
  });

  it("reports zero rather than inventing activity when nothing has run", async () => {
    const overview = await discoveryOverview(getDatabase(), actorFor(reviewerId));

    expect(overview.sources.total).toBe(0);
    expect(overview.runs.total).toBe(0);
    expect(overview.runs.lastCompletedAt).toBeNull();
    expect(overview.runs.newCandidates7Days).toBe(0);
    expect(overview.opportunities.published).toBe(0);
    expect(overview.recentRuns).toHaveLength(0);
  });

  it("includes a recorded run in recent history with its source name", async () => {
    const source = await discoveryRepo.registerSource(
      getDatabase(),
      ADMIN,
      sourceInput("run-source", "run.example.org"),
    );
    await getDatabase().insert(discoveryRuns).values({
      sourceId: source.id,
      trigger: "manual",
      status: "succeeded",
      initiatedBy: "admin_console",
      startedAt: new Date(),
      finishedAt: new Date(),
      retrievedCount: 4,
      extractedCount: 3,
      draftCount: 2,
      duplicateCount: 1,
      failedCount: 0,
    });

    const overview = await discoveryOverview(getDatabase(), actorFor(reviewerId));

    expect(overview.runs.total).toBe(1);
    expect(overview.runs.lastCompletedAt).not.toBeNull();
    expect(overview.recentRuns[0]?.sourceName).toBe("Source run-source");
    expect(overview.recentRuns[0]?.draftCount).toBe(2);
  });

  it("separates a scheduled run from a manual one", async () => {
    const source = await discoveryRepo.registerSource(
      getDatabase(),
      ADMIN,
      sourceInput("scheduled-source", "scheduled.example.org"),
    );
    const base = {
      sourceId: source.id,
      status: "succeeded" as const,
      initiatedBy: "admin_console",
      startedAt: new Date(),
      finishedAt: new Date(),
    };
    await getDatabase()
      .insert(discoveryRuns)
      .values([
        { ...base, trigger: "manual" },
        { ...base, trigger: "schedule" },
        { ...base, trigger: "schedule", status: "failed", errorSummary: "Timed out" },
      ]);

    const overview = await discoveryOverview(getDatabase(), actorFor(reviewerId));

    expect(overview.runs.total).toBe(3);
    expect(overview.scheduler.scheduledRuns).toBe(2);
    expect(overview.scheduler.lastScheduledAt).not.toBeNull();
    expect(overview.scheduler.scheduledFailures7Days).toBe(1);
  });

  it("counts a source as due only once its polling interval has elapsed", async () => {
    const source = await discoveryRepo.registerSource(
      getDatabase(),
      ADMIN,
      sourceInput("due-source", "due.example.org"),
    );
    await activateSource(source.id);

    const due = await discoveryOverview(getDatabase(), actorFor(reviewerId));
    expect(due.scheduler.dueNow).toBe(1);
    expect(due.scheduler.overdue).toBe(0);

    // Retrieved successfully a minute ago: not due, not overdue.
    const recent = new Date(Date.now() - 60_000);
    await getDatabase()
      .update(discoverySources)
      .set({ lastAttemptAt: recent, lastSuccessAt: recent })
      .where(eq(discoverySources.id, source.id));
    const fresh = await discoveryOverview(getDatabase(), actorFor(reviewerId));
    expect(fresh.scheduler.dueNow).toBe(0);
    expect(fresh.scheduler.overdue).toBe(0);

    // Last answered three days ago on a daily cadence: due and overdue.
    const stale = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    await getDatabase()
      .update(discoverySources)
      .set({ lastAttemptAt: stale, lastSuccessAt: stale })
      .where(eq(discoverySources.id, source.id));
    const staleOverview = await discoveryOverview(getDatabase(), actorFor(reviewerId));
    expect(staleOverview.scheduler.dueNow).toBe(1);
    expect(staleOverview.scheduler.overdue).toBe(1);
  });

  it("does not count a source that is active but never reviewed", async () => {
    const source = await discoveryRepo.registerSource(
      getDatabase(),
      ADMIN,
      sourceInput("force-active", "force.example.org"),
    );
    await getDatabase()
      .update(discoverySources)
      .set({ status: "active" })
      .where(eq(discoverySources.id, source.id));

    const overview = await discoveryOverview(getDatabase(), actorFor(reviewerId));
    expect(overview.sources.activeApproved).toBe(0);
  });
});

describe("intelligence repository", () => {
  beforeAll(async () => {
    await runMigrations(getDatabase());
    await seedReferenceData(getDatabase());
  });

  beforeEach(async () => {
    await truncateRegistry();
    await getDatabase().execute(
      sql`truncate table ai_suggestions, ai_invocations cascade`,
    );
  });

  it("stores an invocation and counts only evidence-verified suggestions", async () => {
    const invocation = await intelligenceRepo.recordInvocation(getDatabase(), {
      model: "gemini-2.5-flash",
      purpose: "opportunity_extraction",
      status: "succeeded",
      latencyMs: 900,
      promptChars: 1000,
      outputChars: 200,
      documentUrl: "https://example.org/grant",
    });

    await intelligenceRepo.recordSuggestions(getDatabase(), {
      invocationId: invocation.id,
      sourceId: null,
      documentUrl: "https://example.org/grant",
      claims: [
        {
          field: "title",
          value: "Grant",
          evidenceQuote: "The Grant is open.",
          basis: "explicit",
          confidenceBasisPoints: null,
          evidenceVerified: true,
        },
      ],
      dropped: [{ field: "amountText", reason: "quote_not_in_source" }],
    });

    const summary = await intelligenceRepo.invocationSummary(getDatabase());
    const counts = await intelligenceRepo.suggestionCounts(getDatabase());

    expect(summary.succeeded).toBe(1);
    expect(summary.failed).toBe(0);
    expect(counts.verified).toBe(1);
    expect(counts.dropped).toBe(1);

    const stored = await intelligenceRepo.suggestionsForInvocation(
      getDatabase(),
      invocation.id,
    );
    expect(stored.map((row) => row.field).sort()).toEqual(["amountText", "title"]);
  });
});
