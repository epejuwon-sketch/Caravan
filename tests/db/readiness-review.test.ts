import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { auditEvents, readinessRequirementClaims } from "@/modules/database/schema";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { saveProfile } from "@/modules/profiles/service";
import {
  listReadinessClaimsForReview,
  recordReadinessClaimDecision,
} from "@/modules/readiness/review";
import { setReadinessClaim } from "@/modules/readiness/service";

import { makeReviewerAccount } from "./review-helpers";
import { actorFor, makeUser, truncateRegistry } from "./registry-helpers";

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code}, but the call succeeded.`);
}

const REVIEW_PERMISSIONS = ["readiness.review"] as const;

async function applicantWithClaim(email = "claimant@example.com"): Promise<{
  actor: Actor;
  claimId: string;
}> {
  const actor = actorFor(await makeUser(email));
  await saveProfile(getDatabase(), actor, {
    ownerType: "individual",
    applicantTypeSlug: "founders",
    countryCode: "NG",
    industrySectorSlug: "agriculture",
    businessStageSlug: "growth",
    organisationSize: "small",
    yearEstablished: 2020,
    fundingObjectives: ["Working capital"],
    sectors: ["agriculture"],
  });
  await setReadinessClaim(getDatabase(), actor, {
    requirementCode: "preparation.proposal",
    status: "provided",
    note: "Board-approved proposal dated March.",
  });

  const [claim] = await getDatabase()
    .select({ id: readinessRequirementClaims.id })
    .from(readinessRequirementClaims)
    .where(eq(readinessRequirementClaims.requirementCode, "preparation.proposal"));
  if (!claim) throw new Error("Claim fixture was not created.");
  return { actor, claimId: claim.id };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("readiness claim review", () => {
  it("lists pending claims with the applicant reference", async () => {
    await applicantWithClaim("listed@example.com");
    const { actor } = await makeReviewerAccount("readiness-reviewer@example.com", [
      ...REVIEW_PERMISSIONS,
    ]);

    const claims = await listReadinessClaimsForReview(getDatabase(), actor, {
      pendingOnly: true,
    });
    expect(claims).toHaveLength(1);
    expect(claims[0]?.requirementCode).toBe("preparation.proposal");
    expect(claims[0]?.applicant.email).toBe("listed@example.com");
    expect(claims[0]?.decision).toBeNull();
  });

  it("refuses the queue to an account without readiness.review", async () => {
    await applicantWithClaim();
    const { actor } = await makeReviewerAccount("other-reviewer@example.com", [
      "application.review",
    ]);
    await expectCode(listReadinessClaimsForReview(getDatabase(), actor), "FORBIDDEN");
  });

  it("requires a reason before a decision is recorded", async () => {
    const { claimId } = await applicantWithClaim();
    const { actor } = await makeReviewerAccount("reason@example.com", [
      ...REVIEW_PERMISSIONS,
    ]);
    await expectCode(
      recordReadinessClaimDecision(getDatabase(), actor, {
        claimId,
        decision: "approved",
        note: "ok",
      }),
      "BAD_REQUEST",
    );
  });

  it("refuses a reviewer who is the applicant", async () => {
    const self = await makeReviewerAccount("self@example.com", [...REVIEW_PERMISSIONS]);
    await saveProfile(getDatabase(), self.actor, {
      ownerType: "individual",
      applicantTypeSlug: "founders",
      countryCode: "NG",
      industrySectorSlug: "agriculture",
      businessStageSlug: "growth",
      organisationSize: "small",
      yearEstablished: 2020,
      fundingObjectives: ["Working capital"],
      sectors: ["agriculture"],
    });
    await setReadinessClaim(getDatabase(), self.actor, {
      requirementCode: "preparation.proposal",
      status: "provided",
    });
    const [claim] = await getDatabase()
      .select({ id: readinessRequirementClaims.id })
      .from(readinessRequirementClaims)
      .limit(1);
    if (!claim) throw new Error("Claim fixture was not created.");

    await expectCode(
      recordReadinessClaimDecision(getDatabase(), self.actor, {
        claimId: claim.id,
        decision: "approved",
        note: "I approve my own claim.",
      }),
      "FORBIDDEN",
    );
  });

  it("records the decision once, leaving the claim status untouched", async () => {
    const { claimId } = await applicantWithClaim("decided@example.com");
    const { actor } = await makeReviewerAccount("decider@example.com", [
      ...REVIEW_PERMISSIONS,
    ]);

    const result = await recordReadinessClaimDecision(getDatabase(), actor, {
      claimId,
      decision: "clarification_requested",
      note: "Attach the signed board minute for the proposal.",
    });
    expect(result.decision).toBe("clarification_requested");

    const [row] = await getDatabase()
      .select()
      .from(readinessRequirementClaims)
      .where(eq(readinessRequirementClaims.id, claimId));
    expect(row?.decision).toBe("clarification_requested");
    expect(row?.status).toBe("provided");
    expect(row?.decisionNote).toContain("signed board minute");

    await expectCode(
      recordReadinessClaimDecision(getDatabase(), actor, {
        claimId,
        decision: "approved",
        note: "Second decision attempt should fail.",
      }),
      "CONFLICT",
    );

    const pending = await listReadinessClaimsForReview(getDatabase(), actor, {
      pendingOnly: true,
    });
    expect(pending).toHaveLength(0);

    const all = await listReadinessClaimsForReview(getDatabase(), actor, {
      pendingOnly: false,
    });
    expect(all).toHaveLength(1);
  });

  it("audits the decision", async () => {
    const { claimId } = await applicantWithClaim("audited-claim@example.com");
    const { actor } = await makeReviewerAccount("audit-decider@example.com", [
      ...REVIEW_PERMISSIONS,
    ]);
    await recordReadinessClaimDecision(getDatabase(), actor, {
      claimId,
      decision: "rejected",
      note: "The proposal is not dated within the eligibility window.",
    });

    const events = await getDatabase()
      .select({ eventType: auditEvents.eventType, entityId: auditEvents.entityId })
      .from(auditEvents)
      .where(eq(auditEvents.eventType, "readiness.claim_decided"));
    expect(events).toHaveLength(1);
    expect(events[0]?.entityId).toBe(claimId);
  });
});
