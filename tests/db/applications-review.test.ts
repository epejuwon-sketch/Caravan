import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import {
  addDisbursement,
  advanceDisbursement,
  getAward,
  recordAward,
} from "@/modules/applications/awards";
import {
  getApplicationForReview,
  listApplicationsForReview,
  recordReviewDecision,
  reviewAward,
} from "@/modules/applications/review";
import {
  createApplication,
  submitApplication,
  transitionApplication,
} from "@/modules/applications/service";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { seedReferenceData } from "@/modules/database/seed/reference-data";

import {
  actorFor,
  makePublishedOpportunity,
  makeUser,
  truncateRegistry,
} from "./registry-helpers";
import { makeReviewerAccount } from "./review-helpers";

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(code);
    return;
  }
  throw new Error(`Expected an error with code ${code}, but the call succeeded.`);
}

async function submittedApplication() {
  const userId = await makeUser("applicant@example.com");
  const applicant = actorFor(userId);
  const { opportunity } = await makePublishedOpportunity({ slug: "review-grant" });
  const created = await createApplication(getDatabase(), applicant, {
    opportunityId: opportunity.id,
  });
  for (const status of ["preparing", "ready_to_submit"] as const) {
    await transitionApplication(getDatabase(), applicant, {
      applicationId: created.id,
      toStatus: status,
    });
  }
  await submitApplication(getDatabase(), applicant, { applicationId: created.id });
  return { applicant, applicationId: created.id };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("reviewer decisions", () => {
  it("refuses an account without reviewer access", async () => {
    const { applicant, applicationId } = await submittedApplication();

    await expectCode(
      recordReviewDecision(getDatabase(), applicant, {
        applicationId,
        decision: "acknowledge",
        reason: "Acknowledged by email.",
      }),
      "FORBIDDEN",
    );
    await expectCode(
      getApplicationForReview(getDatabase(), applicant, applicationId),
      "FORBIDDEN",
    );
    await expectCode(listApplicationsForReview(getDatabase(), applicant), "FORBIDDEN");
  });

  it("walks an application through acknowledgement to award", async () => {
    const { applicationId } = await submittedApplication();
    const reviewer = await makeReviewerAccount("reviewer-a@example.com", [
      "application.review",
    ]);

    const decisions = [
      "acknowledge",
      "start_review",
      "invite_interview",
      "record_offer",
      "record_award",
    ] as const;
    for (const decision of decisions) {
      const result = await recordReviewDecision(getDatabase(), reviewer.actor, {
        applicationId,
        decision,
        reason: `Funder confirmed ${decision}.`,
      });
      expect(result.status).toBeDefined();
    }

    const workspace = await getApplicationForReview(
      getDatabase(),
      reviewer.actor,
      applicationId,
    );
    expect(workspace.status).toBe("awarded");
    expect(workspace.history[0]?.actorCapability).toBe("reviewer");
  });

  it("refuses a decision the lifecycle does not allow", async () => {
    const { applicationId } = await submittedApplication();
    const reviewer = await makeReviewerAccount("reviewer-b@example.com", [
      "application.review",
    ]);

    await expectCode(
      recordReviewDecision(getDatabase(), reviewer.actor, {
        applicationId,
        decision: "record_award",
        reason: "Skipping straight to award.",
      }),
      "CONFLICT",
    );
  });

  it("lists submitted applications in the review queue", async () => {
    const { applicationId } = await submittedApplication();
    const reviewer = await makeReviewerAccount("reviewer-c@example.com", [
      "application.review",
    ]);

    const queue = await listApplicationsForReview(getDatabase(), reviewer.actor);
    expect(queue.map((entry) => entry.id)).toContain(applicationId);
  });
});

describe("awards and disbursements", () => {
  async function atOffer() {
    const { applicationId, applicant } = await submittedApplication();
    const reviewer = await makeReviewerAccount("reviewer-d@example.com", [
      "application.review",
    ]);
    for (const decision of ["acknowledge", "start_review", "record_offer"] as const) {
      await recordReviewDecision(getDatabase(), reviewer.actor, {
        applicationId,
        decision,
        reason: `Funder confirmed ${decision}.`,
      });
    }
    return { applicationId, applicant, reviewer };
  }

  it("records an award only at offer stage, with evidence", async () => {
    const { applicant, applicationId } = await submittedApplication();

    await expectCode(
      recordAward(getDatabase(), applicant, {
        applicationId,
        amountMinor: 1_000_000,
        currencyCode: "NGN",
        awardedAt: new Date(),
        evidenceNote: "Award letter.",
      }),
      "CONFLICT",
    );
  });

  it("records, reviews and disburses an award", async () => {
    const { applicationId, applicant, reviewer } = await atOffer();

    const award = await recordAward(getDatabase(), applicant, {
      applicationId,
      amountMinor: 1_000_000,
      currencyCode: "NGN",
      awardedAt: new Date(),
      evidenceNote: "Award letter dated today.",
    });
    expect(award.verificationStatus).toBe("unverified");

    await expectCode(
      recordAward(getDatabase(), applicant, {
        applicationId,
        amountMinor: 500_000,
        currencyCode: "NGN",
        awardedAt: new Date(),
        evidenceNote: "Second letter.",
      }),
      "CONFLICT",
    );

    await expectCode(
      addDisbursement(getDatabase(), applicant, {
        applicationId,
        amountMinor: 1_500_000,
      }),
      "BAD_REQUEST",
    );

    const first = await addDisbursement(getDatabase(), applicant, {
      applicationId,
      amountMinor: 600_000,
    });
    await addDisbursement(getDatabase(), applicant, {
      applicationId,
      amountMinor: 400_000,
    });

    await expectCode(
      advanceDisbursement(getDatabase(), applicant, {
        applicationId,
        disbursementId: first.id,
        evidenceNote: "",
      }),
      "BAD_REQUEST",
    );

    const confirmed = await advanceDisbursement(getDatabase(), applicant, {
      applicationId,
      disbursementId: first.id,
      evidenceNote: "Bank alert received.",
    });
    expect(confirmed.status).toBe("confirmed");

    await reviewAward(getDatabase(), reviewer.actor, {
      applicationId,
      evidenceNote: "Checked the award letter.",
    });
    await expectCode(
      reviewAward(getDatabase(), reviewer.actor, {
        applicationId,
        evidenceNote: "Again.",
      }),
      "CONFLICT",
    );

    const view = await getAward(getDatabase(), applicant, applicationId);
    expect(view.award?.verificationStatus).toBe("reviewed");
    expect(view.totals.planned).toBe(400_000);
    expect(view.totals.confirmed).toBe(600_000);
    expect(view.totals.received).toBe(0);
  });

  it("hides another applicant's award", async () => {
    const { applicationId } = await atOffer();
    const stranger = actorFor(await makeUser("award-stranger@example.com"));

    await expectCode(getAward(getDatabase(), stranger, applicationId), "NOT_FOUND");
  });
});
