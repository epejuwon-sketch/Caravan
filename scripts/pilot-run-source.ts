import "./load-env";

/**
 * One-off operational pilot: record a compliance review for one source, activate
 * it through the real governance transition, then run it.
 *
 * The terms/robots decision must be supplied explicitly with `--reviewed`,
 * because that is the operator asserting they checked the publisher's terms and
 * robots.txt. Activation and the run are then the engine's normal paths: the
 * allow-list applies, robots.txt is honoured, and everything produced arrives
 * as a draft candidate for human review.
 *
 *   npm run pilot:run -- find-a-grant-uk --reviewed "Reason (10+ chars)."
 */
import { eq } from "drizzle-orm";

import {
  closeDatabase,
  getDatabase,
  isDatabaseConfigured,
} from "@/modules/database/client";
import { systemContext } from "@/modules/auth/access";
import { discoverySources } from "@/modules/database/schema";
import { transitionSource } from "@/modules/discovery/governance/lifecycle";
import { runSourceBySlug } from "@/modules/discovery/services/discovery-service";
import * as discoveryRepo from "@/modules/discovery/repositories";

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) throw new Error("DATABASE_URL is not configured.");
  const [slug, ...rest] = process.argv.slice(2);
  const reviewed = rest.includes("--reviewed");
  const reason = rest
    .filter((arg) => arg !== "--reviewed")
    .join(" ")
    .trim();
  if (!slug || !reviewed || reason.length < 10) {
    throw new Error(
      "Usage: pilot:run -- <slug> --reviewed <reason of at least 10 characters>",
    );
  }

  const db = getDatabase();
  const admin = systemContext("admin_console");
  const source = await discoveryRepo.findSourceBySlug(db, admin, slug);
  if (!source) throw new Error(`Source ${slug} is not registered.`);

  if (source.status !== "active") {
    await db
      .update(discoverySources)
      .set({
        termsReviewStatus: "permitted",
        robotsReviewStatus: "permitted",
        reliability: "official_primary",
        reliabilityGrade: "high",
        reliabilityRationale: [{ basis: reason, recordedAt: new Date().toISOString() }],
        reliabilityReviewedAt: new Date(),
      })
      .where(eq(discoverySources.id, source.id));

    await transitionSource(db, admin, {
      sourceId: source.id,
      to: "under_review",
      reason,
    });
    await transitionSource(db, admin, { sourceId: source.id, to: "active", reason });
  }

  const result = await runSourceBySlug(slug, { trigger: "manual", maxDocuments: 5 });
  console.log(JSON.stringify({ event: "pilot_run", slug, result }, null, 2));
}

main()
  .catch((error: unknown) => {
    console.error(
      JSON.stringify({
        event: "pilot_run_failed",
        message: error instanceof Error ? error.message.slice(0, 400) : String(error),
      }),
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
