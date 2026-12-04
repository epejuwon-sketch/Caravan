import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { sql } from "drizzle-orm";

import type { Actor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { saveProfile } from "@/modules/profiles/service";
import type { ProfileWriteInput } from "@/modules/profiles/schema";
import {
  buildActionPlan,
  listActions,
  updateActionStatus,
} from "@/modules/readiness/actions";
import {
  assessReadiness,
  clearReadinessClaims,
  getReadinessAssessment,
  listReadinessAssessments,
  setReadinessClaim,
} from "@/modules/readiness/service";

import {
  SYSTEM,
  actorFor,
  makePublishedOpportunity,
  makeUser,
  truncateRegistry,
} from "./registry-helpers";

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

async function makeActor(email = "applicant@example.com"): Promise<Actor> {
  return actorFor(await makeUser(email));
}

function individualInput(overrides: Partial<ProfileWriteInput> = {}): ProfileWriteInput {
  return {
    ownerType: "individual",
    applicantTypeSlug: "founders",
    countryCode: "NG",
    industrySectorSlug: "agriculture",
    businessStageSlug: "growth",
    organisationSize: "small",
    yearEstablished: 2020,
    fundingObjectives: ["Working capital"],
    sectors: ["agriculture"],
    ...overrides,
  };
}

async function publishedOpportunity(slug = "readiness-grant") {
  const { opportunity } = await makePublishedOpportunity({
    slug,
    title: "Readiness grant for founders",
    provider: { slug: `${slug}-funder`, officialName: "Readiness Funder" },
    reviewerEmail: `${slug}@reviewer.example.com`,
    closesAt: new Date("2099-01-31T23:59:59Z"),
  });
  return opportunity;
}

describe("applicant readiness", () => {
  it("refuses to assess a profile that does not exist", async () => {
    const actor = await makeActor();
    await expect(assessReadiness(getDatabase(), actor, {})).rejects.toThrow(
      /create an eligibility profile/i,
    );
  });

  it("stores a checklist and reads it back for the owner only", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput());

    const view = await assessReadiness(getDatabase(), actor, {});
    expect(view.templateSlug).toBe("individual-general");
    expect(view.requirements.length).toBeGreaterThan(0);
    expect(view.counts.total).toBe(view.requirements.length);
    expect(["not_started", "in_progress", "needs_information"]).toContain(view.outcome);

    const stored = await getReadinessAssessment(getDatabase(), actor, view.id);
    expect(stored.id).toBe(view.id);
    expect(stored.requirements.map((row) => row.code)).toEqual(
      view.requirements.map((row) => row.code),
    );

    const stranger = await makeActor("stranger@example.com");
    await expect(
      getReadinessAssessment(getDatabase(), stranger, view.id),
    ).rejects.toThrow(/not found/i);
    expect(await listReadinessAssessments(getDatabase(), stranger, {})).toEqual([]);
  });

  it("reuses the stored assessment when nothing changed", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput());
    const first = await assessReadiness(getDatabase(), actor, {});
    const second = await assessReadiness(getDatabase(), actor, {});
    expect(second.id).toBe(first.id);
  });

  it("records a claim only for a claimable requirement", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput());

    await setReadinessClaim(getDatabase(), actor, {
      requirementCode: "preparation.proposal",
      status: "provided",
    });
    const afterClaim = await assessReadiness(getDatabase(), actor, {});
    const proposal = afterClaim.requirements.find(
      (row) => row.code === "preparation.proposal",
    );
    expect(proposal?.status).toBe("provided");

    await expect(
      setReadinessClaim(getDatabase(), actor, {
        requirementCode: "identity.country",
        status: "provided",
      }),
    ).rejects.toThrow(/taken from your profile/i);

    await expect(
      setReadinessClaim(getDatabase(), actor, {
        requirementCode: "preparation.unknown",
        status: "provided",
      }),
    ).rejects.toThrow(/not on your readiness checklist/i);

    await clearReadinessClaims(getDatabase(), actor, {});
    const cleared = await assessReadiness(getDatabase(), actor, {});
    expect(
      cleared.requirements.find((row) => row.code === "preparation.proposal")?.status,
    ).toBe("missing");
  });

  it("keeps one applicant's claims away from another", async () => {
    const owner = await makeActor("owner@example.com");
    const other = await makeActor("other@example.com");
    await saveProfile(getDatabase(), owner, individualInput());
    await saveProfile(getDatabase(), other, individualInput());
    await setReadinessClaim(getDatabase(), owner, {
      requirementCode: "preparation.budget",
      status: "provided",
    });

    const otherView = await assessReadiness(getDatabase(), other, {});
    expect(
      otherView.requirements.find((row) => row.code === "preparation.budget")?.status,
    ).toBe("missing");
  });

  it("assesses an organisation checklist from the organisation name and profile", async () => {
    const actor = await makeActor("founder@example.com");
    const organisation = await repo.createOrganisation(getDatabase(), SYSTEM, {
      legalName: "Caravan Test Startup Ltd",
      organisationTypeSlug: "startup",
      countryCode: "NG",
    });
    await repo.addMembership(getDatabase(), SYSTEM, {
      organisationId: organisation.id,
      userId: actor.userId,
      role: "owner",
      status: "active",
    });
    await saveProfile(
      getDatabase(),
      actor,
      individualInput({
        ownerType: "organisation",
        organisationId: organisation.id,
        applicantTypeSlug: "startups",
        registrationStatus: "registered",
      }),
    );

    const view = await assessReadiness(getDatabase(), actor, {
      organisationId: organisation.id,
    });
    expect(view.templateSlug).toBe("startup-early-stage");
    const legalName = view.requirements.find(
      (row) => row.code === "organisation.legal_name",
    );
    expect(legalName?.status).toBe("provided");

    const outsider = await makeActor("outsider@example.com");
    await expect(
      assessReadiness(getDatabase(), outsider, { organisationId: organisation.id }),
    ).rejects.toThrow(/not found/i);
  });
});

describe("applicant actions", () => {
  it("builds a plan from stored criteria and readiness, and does not duplicate it", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput());
    const opportunity = await publishedOpportunity();

    await repo.replaceCriteria(getDatabase(), SYSTEM, opportunity.id, [
      {
        criterionType: "applicant_type",
        applicantTypeSlug: "students",
        requirement: "required",
      },
    ] as never);

    const first = await buildActionPlan(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });
    expect(first.length).toBeGreaterThan(0);
    const eligibilityActions = first.filter((row) => row.source === "eligibility");
    expect(eligibilityActions.length).toBe(1);
    expect(eligibilityActions[0]?.priority).toBe("high");

    const second = await buildActionPlan(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });
    expect(second.map((row) => row.id).sort()).toEqual(first.map((row) => row.id).sort());

    const readinessAction = first.find((row) => row.source === "readiness");
    expect(readinessAction?.dueAt?.toISOString()).toBe("2099-01-31T23:59:59.000Z");
  });

  it("leaves the due date empty when the funder states no deadline", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput());
    const opportunity = await publishedOpportunity("rolling-grant");
    // A rolling programme has no closing date to carry onto an action.
    await getDatabase().execute(
      sql`update opportunities set closes_at = null, rolling_deadline = true where id = ${opportunity.id}`,
    );

    const actions = await buildActionPlan(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });
    expect(actions.every((row) => row.dueAt === null)).toBe(true);
  });

  it("lets only the owner change an action's status", async () => {
    const actor = await makeActor("planner@example.com");
    await saveProfile(getDatabase(), actor, individualInput());
    const opportunity = await publishedOpportunity("status-grant");
    const actions = await buildActionPlan(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });
    const target = actions[0]!;

    const updated = await updateActionStatus(getDatabase(), actor, target.id, "done");
    expect(updated.status).toBe("done");

    const stranger = await makeActor("meddler@example.com");
    await expect(
      updateActionStatus(getDatabase(), stranger, target.id, "dismissed"),
    ).rejects.toThrow(/not found/i);

    expect(await listActions(getDatabase(), stranger)).toEqual([]);
  });
});
