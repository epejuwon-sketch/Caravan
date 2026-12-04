import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { auditEvents, discoverySources } from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import {
  recordSourceFailure,
  recordSourceSuccess,
  sourceHealthReport,
} from "@/modules/discovery/governance/health";
import {
  activationBlockers,
  canTransition,
  transitionSource,
} from "@/modules/discovery/governance/lifecycle";
import { registerSource } from "@/modules/discovery/repositories/sources";
import { listDueSources } from "@/modules/discovery/repositories/sources";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";

import { captureError, truncateRegistry } from "./registry-helpers";

const ADMIN = systemContext("admin_console");
const DISCOVERY = systemContext("discovery");

const SOURCE_INPUT: DiscoverySourceInput = {
  slug: "governance-foundation",
  name: "Governance Foundation",
  category: "foundation",
  baseUrl: "https://governance.example.org/grants",
  countryCode: "NG",
  languages: ["en"],
  retrievalMethod: "html",
  strategy: "listing_page",
  allowedDomains: ["governance.example.org"],
  pollingIntervalMinutes: 1440,
  reliability: "official_primary",
  config: {},
};

async function register() {
  return registerSource(getDatabase(), ADMIN, SOURCE_INPUT);
}

async function permit(sourceId: string) {
  await getDatabase()
    .update(discoverySources)
    .set({ termsReviewStatus: "permitted", robotsReviewStatus: "permitted" })
    .where(eq(discoverySources.id, sourceId));
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("source lifecycle", () => {
  it("registers a source as discovered, not active", async () => {
    const source = await register();
    expect(source.status).toBe("discovered");
    expect(source.reliabilityGrade).toBe("unknown");
    expect(source.health).toBe("unknown");
    expect(source.activatedAt).toBeNull();
  });

  it("does not schedule a newly registered source", async () => {
    await register();
    const due = await listDueSources(getDatabase(), ADMIN, {
      limit: 10,
      now: new Date("2030-01-01T00:00:00Z"),
    });
    expect(due).toEqual([]);
  });

  it("refuses to jump straight from discovered to active", async () => {
    const source = await register();
    await permit(source.id);
    const error = await captureError(
      transitionSource(getDatabase(), ADMIN, {
        sourceId: source.id,
        to: "active",
        reason: "Attempting to skip the review step entirely.",
      }),
    );
    expect(error).toMatchObject({ code: "CONFLICT" });
    expect(canTransition("discovered", "active")).toBe(false);
  });

  it("refuses activation while terms or robots are unreviewed", async () => {
    const source = await register();
    await transitionSource(getDatabase(), ADMIN, {
      sourceId: source.id,
      to: "under_review",
      reason: "Opening the source for governance review.",
    });
    const error = await captureError(
      transitionSource(getDatabase(), ADMIN, {
        sourceId: source.id,
        to: "active",
        reason: "Activating before the compliance review is complete.",
      }),
    );
    expect(error).toMatchObject({ code: "CONFLICT" });
    expect(activationBlockers(source).length).toBe(2);
  });

  it("activates after review and records who decided, why and on what evidence", async () => {
    const source = await register();
    await permit(source.id);
    await transitionSource(getDatabase(), ADMIN, {
      sourceId: source.id,
      to: "under_review",
      reason: "Opening the source for governance review.",
    });
    const { source: active, decision } = await transitionSource(getDatabase(), ADMIN, {
      sourceId: source.id,
      to: "active",
      reason: "Terms and robots reviewed as permitted.",
      evidenceUrl: "https://governance.example.org/terms",
      evidenceNotes: "Terms permit automated retrieval of programme pages.",
    });

    expect(active.status).toBe("active");
    expect(active.activatedAt).not.toBeNull();
    expect(decision).toBe("approve");

    const reviews = await getDatabase()
      .select()
      .from(discoverySources)
      .where(eq(discoverySources.id, source.id));
    expect(reviews).toHaveLength(1);

    const sql = getSqlClient();
    const reviewRows = await sql<
      {
        decision: string;
        reason: string;
        previous_status: string;
        resulting_status: string;
      }[]
    >`select decision, reason, previous_status, resulting_status
      from discovery_source_reviews where source_id = ${source.id} order by created_at`;
    expect(reviewRows).toHaveLength(2);
    expect(reviewRows[1]).toMatchObject({
      decision: "approve",
      previous_status: "under_review",
      resulting_status: "active",
    });

    const audit = await getDatabase()
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.entityId, source.id));
    expect(
      audit.some((event) => event.eventType === "discovery.source.status_changed"),
    ).toBe(true);
  });

  it("refuses a decision without a real reason", async () => {
    const source = await register();
    const error = await captureError(
      transitionSource(getDatabase(), ADMIN, {
        sourceId: source.id,
        to: "under_review",
        reason: "short",
      }),
    );
    expect(error).toMatchObject({ code: "BAD_REQUEST" });
  });

  it("refuses a non-administrative context", async () => {
    const source = await register();
    const error = await captureError(
      transitionSource(getDatabase(), DISCOVERY, {
        sourceId: source.id,
        to: "under_review",
        reason: "Automation must not approve its own source.",
      }),
    );
    expect(error).toBeTruthy();
  });

  it("keeps a retired source retired", async () => {
    const source = await register();
    await transitionSource(getDatabase(), ADMIN, {
      sourceId: source.id,
      to: "retired",
      reason: "Institution no longer publishes funding programmes.",
    });
    const error = await captureError(
      transitionSource(getDatabase(), ADMIN, {
        sourceId: source.id,
        to: "active",
        reason: "Attempting to revive a retired source directly.",
      }),
    );
    expect(error).toMatchObject({ code: "CONFLICT" });
  });

  it("makes the review record append-only", async () => {
    const source = await register();
    await transitionSource(getDatabase(), ADMIN, {
      sourceId: source.id,
      to: "under_review",
      reason: "Opening the source for governance review.",
    });
    const sql = getSqlClient();
    const [row] = await sql<{ id: string }[]>`
      select id from discovery_source_reviews where source_id = ${source.id} limit 1`;
    const error = await captureError(
      sql`update discovery_source_reviews set reason = 'rewritten' where id = ${row!.id}`,
    );
    expect(error).toBeTruthy();
  });
});

describe("operational health", () => {
  it("degrades after two failures and blocks after five, without touching reliability", async () => {
    const source = await register();
    await permit(source.id);
    await transitionSource(getDatabase(), ADMIN, {
      sourceId: source.id,
      to: "under_review",
      reason: "Opening the source for governance review.",
    });
    await transitionSource(getDatabase(), ADMIN, {
      sourceId: source.id,
      to: "active",
      reason: "Terms and robots reviewed as permitted.",
    });

    let current = await recordSourceFailure(getDatabase(), ADMIN, {
      sourceId: source.id,
      errorClass: "retrieval_timeout",
    });
    expect(current.health).toBe("degraded");
    expect(current.status).toBe("active");

    current = await recordSourceFailure(getDatabase(), ADMIN, {
      sourceId: source.id,
      errorClass: "retrieval_timeout",
    });
    expect(current.health).toBe("degraded");

    for (let attempt = 0; attempt < 3; attempt += 1) {
      current = await recordSourceFailure(getDatabase(), ADMIN, {
        sourceId: source.id,
        errorClass: "http_503",
      });
    }
    expect(current.health).toBe("blocked");
    expect(current.consecutiveFailures).toBe(5);
    // Operational trouble never rewrites trust.
    expect(current.reliabilityGrade).toBe("unknown");
    expect(current.status).toBe("active");
  });

  it("recovers to healthy on a successful retrieval", async () => {
    const source = await register();
    await recordSourceFailure(getDatabase(), ADMIN, {
      sourceId: source.id,
      errorClass: "retrieval_timeout",
    });
    const recovered = await recordSourceSuccess(getDatabase(), ADMIN, {
      sourceId: source.id,
    });
    expect(recovered.health).toBe("healthy");
    expect(recovered.consecutiveFailures).toBe(0);
    expect(recovered.lastErrorClass).toBeNull();
  });

  it("reports health with explicit recommendations", async () => {
    const source = await register();
    const report = await sourceHealthReport(getDatabase(), ADMIN, source.id);
    expect(report.reliabilityGrade).toBe("unknown");
    expect(report.recommendations.join(" ")).toMatch(/Terms of use/);
    expect(report.recommendations.join(" ")).toMatch(/robots/);
  });

  it("rejects an error class that is a sentence", async () => {
    const source = await register();
    const error = await captureError(
      recordSourceFailure(getDatabase(), ADMIN, {
        sourceId: source.id,
        errorClass: "Connection refused by the remote server",
      }),
    );
    expect(error).toMatchObject({ code: "BAD_REQUEST" });
  });
});
