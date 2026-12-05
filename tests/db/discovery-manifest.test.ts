import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import {
  auditEvents,
  discoverySources,
  discoverySourceReviews,
} from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import {
  applyManifestApplication,
  planManifestApplication,
} from "@/modules/discovery/governance/manifest-apply";
import { parseManifest } from "@/modules/discovery/governance/manifest";
import { registerSource } from "@/modules/discovery/repositories/sources";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";

import { truncateRegistry } from "./registry-helpers";

const ADMIN = systemContext("admin_console");

const SOURCE: DiscoverySourceInput = {
  slug: "manifest-source",
  name: "Manifest Source",
  category: "government_portal",
  baseUrl: "https://example.gov.ng/grants",
  countryCode: "NG",
  languages: ["en"],
  retrievalMethod: "html",
  strategy: "listing_page",
  allowedDomains: ["example.gov.ng"],
  pollingIntervalMinutes: 1440,
  reliability: "unknown",
  config: {},
};

function manifest(
  overrides: Record<string, unknown> = {},
  entryOverrides: Record<string, unknown> = {},
) {
  return parseManifest({
    manifestVersion: "1.0.0",
    updatedAt: "2026-12-05",
    reviewerPolicy: "Reviews name the accountable reviewer and the evidence date.",
    sources: [
      {
        slug: SOURCE.slug,
        publisher: "Example Government Agency",
        countryCode: "NG",
        domains: ["example.gov.ng"],
        opportunitiesUrl: "https://example.gov.ng/grants",
        retrieval: {
          method: "html",
          strategy: "listing_page",
          pollingIntervalMinutes: 1440,
          restrictions: ["Public listing pages only."],
        },
        decision: "approved",
        terms: {
          status: "permitted",
          evidenceUrl: "https://example.gov.ng/terms",
          observed: "The terms permit reuse with attribution.",
        },
        robots: {
          status: "permitted",
          evidenceUrl: "https://example.gov.ng/robots.txt",
          observed: "disallowed_paths",
        },
        review: {
          reviewedBy: "Reviewer",
          reviewedAt: "2026-12-05",
          reason: "Reviewed the terms and robots policy before approving retrieval.",
        },
        evidenceMaxAgeDays: 180,
        ...entryOverrides,
      },
    ],
    ...overrides,
  });
}

async function reviewsFor(slug: string) {
  const db = getDatabase();
  const [source] = await db
    .select()
    .from(discoverySources)
    .where(eq(discoverySources.slug, slug))
    .limit(1);
  if (!source) throw new Error("source missing");
  return db
    .select()
    .from(discoverySourceReviews)
    .where(eq(discoverySourceReviews.sourceId, source.id));
}

beforeAll(async () => {
  const db = getDatabase();
  await runMigrations(db);
  await seedReferenceData(db);
});

beforeEach(async () => {
  await truncateRegistry();
  await registerSource(getDatabase(), ADMIN, SOURCE);
});

describe("governance manifest application", () => {
  it("plans activation without writing anything", async () => {
    const db = getDatabase();
    const plan = await planManifestApplication(db, manifest());

    expect(plan.counts.apply).toBe(1);
    expect(plan.entries[0]?.path).toEqual(["under_review", "active"]);

    const [source] = await db
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.slug, SOURCE.slug));
    expect(source?.status).toBe("discovered");
    expect(await reviewsFor(SOURCE.slug)).toHaveLength(0);
  });

  it("activates an approved source and records the review and audit trail", async () => {
    const db = getDatabase();
    const result = await applyManifestApplication(db, manifest(), { confirm: true });

    expect(result.applied).toEqual([SOURCE.slug]);

    const [source] = await db
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.slug, SOURCE.slug));
    expect(source?.status).toBe("active");
    expect(source?.termsReviewStatus).toBe("permitted");
    expect(source?.robotsReviewStatus).toBe("permitted");
    expect(source?.activatedAt).not.toBeNull();
    expect(source?.config).toMatchObject({
      restrictions: ["Public listing pages only."],
    });

    const reviews = await reviewsFor(SOURCE.slug);
    expect(reviews.some((review) => review.decision === "approve")).toBe(true);
    expect(reviews.some((review) => review.decision === "review")).toBe(true);

    const events = await db
      .select({ eventType: auditEvents.eventType })
      .from(auditEvents)
      .where(eq(auditEvents.entityId, source!.id));
    const types = events.map((event) => event.eventType);
    expect(types).toContain("discovery.source.compliance_reviewed");
    expect(types).toContain("discovery.source.status_changed");
    expect(types).toContain("discovery.source.retrieval_updated");
  });

  it("is idempotent: a second apply writes nothing", async () => {
    const db = getDatabase();
    await applyManifestApplication(db, manifest(), { confirm: true });
    const before = await reviewsFor(SOURCE.slug);

    const second = await applyManifestApplication(db, manifest(), { confirm: true });
    expect(second.applied).toEqual([]);
    expect(second.unchanged).toEqual([SOURCE.slug]);

    const after = await reviewsFor(SOURCE.slug);
    expect(after).toHaveLength(before.length);
  });

  it("refuses to apply without explicit confirmation", async () => {
    const db = getDatabase();
    await expect(
      applyManifestApplication(db, manifest(), { confirm: false }),
    ).rejects.toThrow(/explicit confirmation/);

    const [source] = await db
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.slug, SOURCE.slug));
    expect(source?.status).toBe("discovered");
  });

  it("refuses an entry for a source that is not registered", async () => {
    const db = getDatabase();
    const other = manifest({}, { slug: "not-registered" });
    const plan = await planManifestApplication(db, other);
    expect(plan.entries[0]?.action).toBe("refuse");
    expect(plan.entries[0]?.blockers[0]).toContain("not registered");
  });

  it("refuses when the database holds a newer review than the manifest", async () => {
    const db = getDatabase();
    await applyManifestApplication(db, manifest(), { confirm: true });

    const stale = manifest(
      { updatedAt: "2026-12-01" },
      {
        review: {
          reviewedBy: "Reviewer",
          reviewedAt: "2026-11-01",
          reason: "Older decision that must not overwrite the newer one.",
        },
      },
    );
    const plan = await planManifestApplication(db, stale);
    expect(plan.entries[0]?.action).toBe("refuse");
    expect(plan.entries[0]?.blockers.join(" ")).toContain("newer than the manifest");

    await expect(applyManifestApplication(db, stale, { confirm: true })).rejects.toThrow(
      /some entries are refused/,
    );
  });

  it("refuses a stale review instead of reactivating on old evidence", async () => {
    const db = getDatabase();
    const stale = manifest({ updatedAt: "2026-12-05" }, { evidenceMaxAgeDays: 1 });
    const plan = await planManifestApplication(db, stale, {
      now: new Date("2026-12-10T00:00:00Z"),
    });
    expect(plan.entries[0]?.action).toBe("refuse");
    expect(plan.entries[0]?.blockers.join(" ")).toContain("older than 1 days");
  });

  it("refuses when the registered allow-list differs from the manifest", async () => {
    const db = getDatabase();
    const plan = await planManifestApplication(
      db,
      manifest({}, { domains: ["example.gov.ng", "other.gov.ng"] }),
    );
    expect(plan.entries[0]?.action).toBe("refuse");
    expect(plan.entries[0]?.blockers.join(" ")).toContain("does not match the manifest");
  });

  it("blocks a source from a pre-activation state", async () => {
    const db = getDatabase();
    const result = await applyManifestApplication(
      db,
      manifest(
        {},
        {
          decision: "blocked",
          terms: {
            status: "not_reviewed",
            evidenceUrl: "https://example.gov.ng/privacy",
            observed: "No terms of use could be reviewed.",
          },
          robots: {
            status: "not_reviewed",
            evidenceUrl: "https://example.gov.ng/robots.txt",
            observed: "not_a_robots_file",
          },
        },
      ),
      { confirm: true },
    );
    expect(result.applied).toEqual([SOURCE.slug]);

    const [source] = await db
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.slug, SOURCE.slug));
    expect(source?.status).toBe("blocked");
    expect(source?.activatedAt).toBeNull();
  });

  it("leaves a source inert when its decision is under_review", async () => {
    const db = getDatabase();
    await applyManifestApplication(
      db,
      manifest(
        {},
        {
          decision: "under_review",
          terms: {
            status: "not_reviewed",
            evidenceUrl: "https://example.gov.ng/privacy",
            observed: "No terms of use were found on the site.",
          },
        },
      ),
      { confirm: true },
    );

    const [source] = await db
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.slug, SOURCE.slug));
    expect(source?.status).toBe("under_review");
    expect(source?.activatedAt).toBeNull();
  });

  it("can apply the safe entries only when partial application is allowed", async () => {
    const db = getDatabase();
    await registerSource(db, ADMIN, {
      ...SOURCE,
      slug: "second-source",
      baseUrl: "https://second.gov.ng/grants",
      allowedDomains: ["second.gov.ng"],
    });

    const combined = parseManifest({
      manifestVersion: "1.0.0",
      updatedAt: "2026-12-05",
      reviewerPolicy: "Reviews name the accountable reviewer and the evidence date.",
      sources: [
        ...manifest().sources,
        {
          ...manifest().sources[0]!,
          slug: "unknown-source",
        },
      ],
    });

    const result = await applyManifestApplication(db, combined, {
      confirm: true,
      allowPartial: true,
    });
    expect(result.applied).toEqual([SOURCE.slug]);
    expect(result.refused.map((entry) => entry.slug)).toEqual(["unknown-source"]);
  });
});

describe("source retrieval updates", () => {
  it("records a review row when the allow-list changes", async () => {
    const db = getDatabase();
    const [source] = await db
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.slug, SOURCE.slug));

    const { updateSourceRetrieval } =
      await import("@/modules/discovery/repositories/sources");
    await updateSourceRetrieval(db, ADMIN, {
      sourceId: source!.id,
      opportunitiesUrl: "https://example.gov.ng/grants",
      retrievalMethod: "html",
      strategy: "single_page",
      pollingIntervalMinutes: 2880,
      allowedDomains: ["example.gov.ng"],
      restrictions: [],
      reason: "Narrowed the strategy to one page at a slower interval.",
    });

    const reviews = await reviewsFor(SOURCE.slug);
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.evidenceNotes).toContain("single_page");
  });

  it("rejects an opportunities URL outside the allow-list", async () => {
    const db = getDatabase();
    const [source] = await db
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.slug, SOURCE.slug));

    const { updateSourceRetrieval } =
      await import("@/modules/discovery/repositories/sources");
    await expect(
      updateSourceRetrieval(db, ADMIN, {
        sourceId: source!.id,
        opportunitiesUrl: "https://outside.example/grants",
        retrievalMethod: "html",
        strategy: "listing_page",
        pollingIntervalMinutes: 1440,
        allowedDomains: ["example.gov.ng"],
        restrictions: [],
        reason: "Attempt to widen the allow-list without review.",
      }),
    ).rejects.toThrow(/allow-list/);
  });
});
