import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { AppError } from "@/lib/errors";
import { addQuestion, saveResponse } from "@/modules/applications/questions";
import {
  deleteBudgetItem,
  getBudget,
  saveBudgetItem,
  saveFundingRequest,
} from "@/modules/applications/budget";
import { addNote, listNotes, listNotesForReview } from "@/modules/applications/notes";
import { createTask, listTasks, setTaskStatus } from "@/modules/applications/tasks";
import {
  createApplication,
  getApplicationWorkspace,
  listApplications,
  submitApplication,
  transitionApplication,
  updateApplicationReference,
} from "@/modules/applications/service";
import { getDatabase, getSqlClient } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { applications } from "@/modules/database/schema";

import {
  actorFor,
  makeDraft,
  makeProvider,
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

async function setup() {
  const owner = await makeUser("owner@example.com");
  const { opportunity } = await makePublishedOpportunity({
    slug: "owner-grant",
    title: "Owner grant",
  });
  return { ownerId: owner, owner: actorFor(owner), opportunity };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("application creation", () => {
  it("creates a draft with history and an audit event", async () => {
    const { owner, opportunity } = await setup();
    const created = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });

    expect(created.status).toBe("draft");
    expect(created.attempt).toBe(1);
    expect(created.opportunity.id).toBe(opportunity.id);

    const workspace = await getApplicationWorkspace(getDatabase(), owner, created.id);
    expect(workspace.history[0]?.toStatus).toBe("draft");
    expect(workspace.allowedTransitions).toEqual(
      expect.arrayContaining(["preparing", "withdrawn"]),
    );

    const audit = await getSqlClient().unsafe(
      `select event_type from audit_events where entity_id = $1`,
      [created.id],
    );
    expect(audit.map((row) => row.event_type)).toContain("application.created");
  });

  it("refuses a second live application for the same opportunity", async () => {
    const { owner, opportunity } = await setup();
    const first = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });

    try {
      await createApplication(getDatabase(), owner, { opportunityId: opportunity.id });
      throw new Error("expected conflict");
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe("CONFLICT");
      expect((error as AppError).details).toMatchObject({ applicationId: first.id });
    }
  });

  it("refuses an unpublished opportunity", async () => {
    const { owner } = await setup();
    const provider = await makeProvider({
      slug: "draft-funder-2",
      officialName: "Draft Funder Two",
    });
    const draft = await makeDraft({ providerId: provider.id, slug: "draft-grant-2" });

    await expectCode(
      createApplication(getDatabase(), owner, { opportunityId: draft.id }),
      "CONFLICT",
    );
  });

  it("refuses an opportunity whose deadline has passed", async () => {
    const { owner } = await setup();
    const { opportunity } = await makePublishedOpportunity({
      slug: "past-grant",
      provider: { slug: "past-funder", officialName: "Past Funder" },
      reviewerEmail: "past-reviewer@example.com",
      closesAt: new Date("2020-01-31T23:59:59Z"),
    });

    await expectCode(
      createApplication(getDatabase(), owner, { opportunityId: opportunity.id }),
      "CONFLICT",
    );
  });
});

describe("application isolation", () => {
  it("lists only the actor's own applications", async () => {
    const { owner, opportunity } = await setup();
    await createApplication(getDatabase(), owner, { opportunityId: opportunity.id });

    const stranger = actorFor(await makeUser("stranger@example.com"));
    expect(await listApplications(getDatabase(), stranger)).toHaveLength(0);
    expect(await listApplications(getDatabase(), owner)).toHaveLength(1);
  });

  it("reports another user's application as missing", async () => {
    const { owner, opportunity } = await setup();
    const created = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });
    const stranger = actorFor(await makeUser("stranger2@example.com"));

    await expectCode(
      getApplicationWorkspace(getDatabase(), stranger, created.id),
      "NOT_FOUND",
    );
    await expectCode(
      updateApplicationReference(getDatabase(), stranger, {
        applicationId: created.id,
        reference: "x",
      }),
      "NOT_FOUND",
    );
  });
});

describe("application lifecycle", () => {
  it("moves draft to preparing and records history", async () => {
    const { owner, opportunity } = await setup();
    const created = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });

    const moved = await transitionApplication(getDatabase(), owner, {
      applicationId: created.id,
      toStatus: "preparing",
    });
    expect(moved.status).toBe("preparing");

    const workspace = await getApplicationWorkspace(getDatabase(), owner, created.id);
    expect(workspace.history.map((entry) => entry.toStatus)).toEqual([
      "preparing",
      "draft",
    ]);
  });

  it("refuses reviewer-only statuses", async () => {
    const { owner, opportunity } = await setup();
    const created = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });

    await expectCode(
      transitionApplication(getDatabase(), owner, {
        applicationId: created.id,
        toStatus: "acknowledged",
      }),
      "CONFLICT",
    );
  });

  it("requires the explicit submit action", async () => {
    const { owner, opportunity } = await setup();
    const created = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });
    await transitionApplication(getDatabase(), owner, {
      applicationId: created.id,
      toStatus: "preparing",
    });
    await transitionApplication(getDatabase(), owner, {
      applicationId: created.id,
      toStatus: "ready_to_submit",
    });

    await expectCode(
      transitionApplication(getDatabase(), owner, {
        applicationId: created.id,
        toStatus: "submitted",
      }),
      "CONFLICT",
    );

    const submitted = await submitApplication(getDatabase(), owner, {
      applicationId: created.id,
      reference: "FUND-123",
    });
    expect(submitted.status).toBe("submitted");
    expect(submitted.reference).toBe("FUND-123");
    expect(submitted.submittedAt).not.toBeNull();

    await expectCode(
      submitApplication(getDatabase(), owner, { applicationId: created.id }),
      "CONFLICT",
    );
  });

  it("refuses edits once a decision is terminal", async () => {
    const { owner, opportunity } = await setup();
    const created = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });
    await getDatabase()
      .update(applications)
      .set({ status: "awarded", submittedAt: new Date() })
      .where(eq(applications.id, created.id));

    await expectCode(
      updateApplicationReference(getDatabase(), owner, {
        applicationId: created.id,
        reference: "late",
      }),
      "CONFLICT",
    );
  });
});

describe("application preparation records", () => {
  it("stores questions and versions responses", async () => {
    const { owner, opportunity } = await setup();
    const created = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });
    const question = await addQuestion(getDatabase(), owner, {
      applicationId: created.id,
      prompt: "What will you do with the funds?",
      required: true,
      wordLimit: 200,
    });

    const first = await saveResponse(getDatabase(), owner, {
      applicationId: created.id,
      questionId: question.id,
      body: "A first answer.",
    });
    const second = await saveResponse(getDatabase(), owner, {
      applicationId: created.id,
      questionId: question.id,
      body: "A better answer.",
      status: "ready",
    });

    expect(second.version).toBe(first.version + 1);
    const workspace = await getApplicationWorkspace(getDatabase(), owner, created.id);
    expect(workspace.questions[0]?.response).toMatchObject({
      body: "A better answer.",
      status: "ready",
    });
  });

  it("computes budget line totals and refuses mismatched funding requests", async () => {
    const { owner, opportunity } = await setup();
    const created = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });

    await expectCode(
      saveFundingRequest(getDatabase(), owner, {
        applicationId: created.id,
        amountMinor: 500_000,
        currencyCode: null,
      }),
      "BAD_REQUEST",
    );

    await saveFundingRequest(getDatabase(), owner, {
      applicationId: created.id,
      amountMinor: 500_000,
      currencyCode: "NGN",
    });
    const line = await saveBudgetItem(getDatabase(), owner, {
      applicationId: created.id,
      label: "Laptops",
      quantity: "3",
      unitCostMinor: 120_000,
    });
    expect(line.totalMinor).toBe(360_000);

    const budget = await getBudget(getDatabase(), owner, created.id);
    expect(budget.requestedAmountMinor).toBe(500_000);
    expect(budget.totals.requested).toBe(360_000);

    await deleteBudgetItem(getDatabase(), owner, {
      applicationId: created.id,
      itemId: line.id,
    });
    expect((await getBudget(getDatabase(), owner, created.id)).lines).toHaveLength(0);
  });

  it("keeps a funder deadline honest", async () => {
    const { owner, opportunity } = await setup();
    const created = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });

    await expectCode(
      createTask(getDatabase(), owner, {
        applicationId: created.id,
        title: "Submit",
        dueSource: "funder",
        dueAt: new Date("2030-01-01T00:00:00Z"),
      }),
      "BAD_REQUEST",
    );

    const task = await createTask(getDatabase(), owner, {
      applicationId: created.id,
      title: "Submit",
      dueSource: "funder",
      dueAt: opportunity.closesAt ?? new Date("2099-01-31T23:59:59Z"),
    });
    await setTaskStatus(getDatabase(), owner, {
      applicationId: created.id,
      taskId: task.id,
      status: "done",
    });
    const tasks = await listTasks(getDatabase(), owner, created.id);
    expect(tasks[0]?.status).toBe("done");
  });
});

describe("application notes", () => {
  it("keeps internal notes away from the applicant", async () => {
    const { owner, opportunity } = await setup();
    const created = await createApplication(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });
    const reviewer = await makeReviewerAccount("notes-reviewer@example.com", [
      "application.review",
    ]);

    await addNote(getDatabase(), owner, {
      applicationId: created.id,
      body: "Applicant note.",
    });
    await addNote(getDatabase(), reviewer.actor, {
      applicationId: created.id,
      body: "Internal note.",
      visibility: "internal",
    });

    await expectCode(
      addNote(getDatabase(), owner, {
        applicationId: created.id,
        body: "Not allowed.",
        visibility: "internal",
      }),
      "FORBIDDEN",
    );

    const applicantNotes = await listNotes(getDatabase(), owner, created.id);
    expect(applicantNotes.map((note) => note.body)).toEqual(["Applicant note."]);

    const reviewNotes = await listNotesForReview(
      getDatabase(),
      reviewer.actor,
      created.id,
    );
    expect(reviewNotes.map((note) => note.body)).toEqual(
      expect.arrayContaining(["Applicant note.", "Internal note."]),
    );
  });
});
