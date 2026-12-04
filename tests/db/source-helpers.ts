import { eq } from "drizzle-orm";

import { systemContext } from "@/modules/auth/access";
import { getDatabase } from "@/modules/database/client";
import { discoverySources } from "@/modules/database/schema";
import { transitionSource } from "@/modules/discovery/governance/lifecycle";

/**
 * Test-only: walk a freshly registered source through the real governance path
 * so it becomes runnable. Compliance fields are recorded as permitted because a
 * fixture source has no terms page to review.
 */
export async function activateSource(sourceId: string): Promise<void> {
  const db = getDatabase();
  await db
    .update(discoverySources)
    .set({ termsReviewStatus: "permitted", robotsReviewStatus: "permitted" })
    .where(eq(discoverySources.id, sourceId));
  const admin = systemContext("admin_console");
  await transitionSource(db, admin, {
    sourceId,
    to: "under_review",
    reason: "Test fixture: source reviewed for automated retrieval.",
  });
  await transitionSource(db, admin, {
    sourceId,
    to: "active",
    reason: "Test fixture: terms and robots reviewed as permitted.",
  });
}
