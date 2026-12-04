import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import type { Actor } from "@/modules/auth/actor";
import {
  assessOpportunity,
  getAssessment,
  listAssessments,
} from "@/modules/assessment/engine";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import * as repo from "@/modules/database/repositories";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { getProfile, getProfileVersion, saveProfile } from "@/modules/profiles/service";
import type { ProfileWriteInput } from "@/modules/profiles/schema";

import {
  actorFor,
  makePublishedOpportunity,
  makeUser,
  truncateRegistry,
} from "./registry-helpers";

const SYSTEM = systemContext("admin_console");

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

async function makeActor(email = "applicant@example.com"): Promise<Actor> {
  const userId = await makeUser(email);
  return actorFor(userId);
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

async function publishedOpportunity(slug = "seed-grant") {
  return makePublishedOpportunity({
    slug,
    title: "Seed grant for founders",
    provider: { slug: `${slug}-funder`, officialName: "Seed Funder" },
    reviewerEmail: `${slug}@reviewer.example.com`,
    closesAt: new Date("2099-01-31T23:59:59Z"),
  });
}

async function addCriteria(opportunityId: string, criteria: unknown[]) {
  await repo.replaceCriteria(getDatabase(), SYSTEM, opportunityId, criteria as never);
}

describe("eligibility profiles", () => {
  it("creates a profile at version 1 with a snapshot", async () => {
    const actor = await makeActor();
    const profile = await saveProfile(getDatabase(), actor, individualInput());

    expect(profile.version).toBe(1);
    expect(profile.completeness).toBe("complete");
    expect(profile.sectors).toEqual(["agriculture"]);

    const snapshot = await getProfileVersion(
      getDatabase(),
      actor,
      { ownerType: "individual" },
      1,
    );
    expect(snapshot?.snapshot.applicantTypeSlug).toBe("founders");
    expect(snapshot?.snapshot.countryCode).toBe("NG");
  });

  it("increments the version and keeps the previous snapshot", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput());
    const updated = await saveProfile(
      getDatabase(),
      actor,
      individualInput({ countryCode: "GB", fundingObjectives: ["Expansion"] }),
    );

    expect(updated.version).toBe(2);
    expect(updated.countryCode).toBe("GB");

    const first = await getProfileVersion(
      getDatabase(),
      actor,
      { ownerType: "individual" },
      1,
    );
    const second = await getProfileVersion(
      getDatabase(),
      actor,
      { ownerType: "individual" },
      2,
    );
    expect(first?.snapshot.countryCode).toBe("NG");
    expect(second?.snapshot.countryCode).toBe("GB");
  });

  it("reports incomplete when core fields are missing", async () => {
    const actor = await makeActor();
    const profile = await saveProfile(
      getDatabase(),
      actor,
      individualInput({ countryCode: null }),
    );
    expect(profile.completeness).toBe("in_progress");
  });

  it("refuses a confirmed field with no value", async () => {
    const actor = await makeActor();
    await expect(
      saveProfile(
        getDatabase(),
        actor,
        individualInput({ countryCode: null, fieldStates: { country: "confirmed" } }),
      ),
    ).rejects.toThrow(/confirmed but has no value/i);
  });

  it("returns null for a user with no profile", async () => {
    const actor = await makeActor();
    expect(
      await getProfile(getDatabase(), actor, { ownerType: "individual" }),
    ).toBeNull();
  });

  it("does not expose one user's profile to another", async () => {
    const owner = await makeActor("owner@example.com");
    const stranger = await makeActor("stranger@example.com");
    await saveProfile(getDatabase(), owner, individualInput());

    const seen = await getProfile(getDatabase(), stranger, { ownerType: "individual" });
    expect(seen).toBeNull();
  });

  it("refuses an organisation profile for a non-member", async () => {
    const actor = await makeActor();
    const organisation = await repo.createOrganisation(getDatabase(), SYSTEM, {
      legalName: "Acme Ventures Ltd",
      organisationTypeSlug: "startup",
      countryCode: "NG",
      sectorSlug: "agriculture",
      sizeCategory: "small",
    });

    await expect(
      saveProfile(getDatabase(), actor, {
        ...individualInput(),
        ownerType: "organisation",
        organisationId: organisation.id,
      }),
    ).rejects.toThrow(/not found/i);
  });

  it("allows an owner to write an organisation profile and refuses a viewer", async () => {
    const owner = await makeActor("org-owner@example.com");
    const viewer = await makeActor("org-viewer@example.com");
    const organisation = await repo.createOrganisation(getDatabase(), SYSTEM, {
      legalName: "Beta Farms Ltd",
      organisationTypeSlug: "startup",
      countryCode: "NG",
      sectorSlug: "agriculture",
      sizeCategory: "small",
    });
    await repo.addMembership(getDatabase(), SYSTEM, {
      organisationId: organisation.id,
      userId: owner.userId,
      role: "owner",
      status: "active",
    });
    await repo.addMembership(getDatabase(), SYSTEM, {
      organisationId: organisation.id,
      userId: viewer.userId,
      role: "viewer",
      status: "active",
    });

    const profile = await saveProfile(getDatabase(), owner, {
      ...individualInput(),
      ownerType: "organisation",
      organisationId: organisation.id,
    });
    expect(profile.ownerType).toBe("organisation");

    await expect(
      saveProfile(getDatabase(), viewer, {
        ...individualInput(),
        ownerType: "organisation",
        organisationId: organisation.id,
      }),
    ).rejects.toThrow(/permission/i);
  });
});

describe("eligibility assessment", () => {
  it("records an eligible outcome with a per-criterion explanation", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput());
    const { opportunity } = await publishedOpportunity();
    await addCriteria(opportunity.id, [
      { criterionType: "country", requirement: "required", countryCode: "NG" },
      {
        criterionType: "applicant_type",
        requirement: "required",
        applicantTypeSlug: "founders",
      },
    ]);

    const assessment = await assessOpportunity(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });

    expect(assessment.outcome).toBe("eligible");
    expect(assessment.criteria).toHaveLength(2);
    expect(assessment.criteria[0]?.explanation).toMatch(/matches/i);
    expect(assessment.counts.satisfied).toBe(2);
    expect(assessment.inputHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns ineligible when the country does not match", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput({ countryCode: "GB" }));
    const { opportunity } = await publishedOpportunity("gh-mismatch");
    await addCriteria(opportunity.id, [
      { criterionType: "country", requirement: "required", countryCode: "NG" },
    ]);

    const assessment = await assessOpportunity(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });
    expect(assessment.outcome).toBe("ineligible");
  });

  it("returns insufficient information when the profile lacks the value", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput({ countryCode: null }));
    const { opportunity } = await publishedOpportunity("missing-country");
    await addCriteria(opportunity.id, [
      { criterionType: "country", requirement: "required", countryCode: "NG" },
    ]);

    const assessment = await assessOpportunity(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });
    expect(assessment.outcome).toBe("insufficient_information");
  });

  it("returns potentially eligible for a requirement that needs manual reading", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput());
    const { opportunity } = await publishedOpportunity("manual-reading");
    await addCriteria(opportunity.id, [
      {
        criterionType: "custom",
        requirement: "required",
        label: "Women-led business",
      },
    ]);

    const assessment = await assessOpportunity(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });
    expect(assessment.outcome).toBe("potentially_eligible");
  });

  it("is reproducible: the same inputs return the same stored assessment", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput());
    const { opportunity } = await publishedOpportunity("reproducible");
    await addCriteria(opportunity.id, [
      { criterionType: "country", requirement: "required", countryCode: "NG" },
    ]);

    const first = await assessOpportunity(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });
    const second = await assessOpportunity(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });

    expect(second.id).toBe(first.id);
    expect(second.inputHash).toBe(first.inputHash);
    expect(await listAssessments(getDatabase(), actor, {})).toHaveLength(1);
  });

  it("creates a new assessment for an older profile version", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput({ countryCode: "GB" }));
    await saveProfile(getDatabase(), actor, individualInput({ countryCode: "NG" }));
    const { opportunity } = await publishedOpportunity("versioned");
    await addCriteria(opportunity.id, [
      { criterionType: "country", requirement: "required", countryCode: "NG" },
    ]);

    const oldVersion = await assessOpportunity(getDatabase(), actor, {
      opportunityId: opportunity.id,
      profileVersion: 1,
    });
    const current = await assessOpportunity(getDatabase(), actor, {
      opportunityId: opportunity.id,
    });

    expect(oldVersion.outcome).toBe("ineligible");
    expect(oldVersion.profileVersion).toBe(1);
    expect(current.outcome).toBe("eligible");
    expect(current.profileVersion).toBe(2);
    expect(current.id).not.toBe(oldVersion.id);
  });

  it("refuses an unpublished opportunity", async () => {
    const actor = await makeActor();
    await saveProfile(getDatabase(), actor, individualInput());
    const provider = await repo.createProvider(getDatabase(), SYSTEM, {
      slug: "draft-provider",
      officialName: "Draft Provider",
      providerTypeSlug: "foundation",
      officialWebsiteUrl: "https://draft.example.com",
      countryCode: "NG",
    });
    const draft = await repo.createOpportunity(getDatabase(), SYSTEM, {
      slug: "draft-assessment",
      title: "Draft assessment target",
      summary: "Draft",
      description: "Draft",
      providerId: provider.id,
      opportunityType: "grant",
    });

    await expect(
      assessOpportunity(getDatabase(), actor, { opportunityId: draft.id }),
    ).rejects.toThrow(/not found/i);
  });

  it("refuses to assess without a profile", async () => {
    const actor = await makeActor();
    const { opportunity } = await publishedOpportunity("no-profile");
    await expect(
      assessOpportunity(getDatabase(), actor, { opportunityId: opportunity.id }),
    ).rejects.toThrow(/profile/i);
  });

  it("does not expose an assessment to another user", async () => {
    const owner = await makeActor("assess-owner@example.com");
    const stranger = await makeActor("assess-stranger@example.com");
    await saveProfile(getDatabase(), owner, individualInput());
    const { opportunity } = await publishedOpportunity("private-assessment");
    await addCriteria(opportunity.id, [
      { criterionType: "country", requirement: "required", countryCode: "NG" },
    ]);

    const assessment = await assessOpportunity(getDatabase(), owner, {
      opportunityId: opportunity.id,
    });

    await expect(getAssessment(getDatabase(), stranger, assessment.id)).rejects.toThrow(
      /not found/i,
    );
    expect(await listAssessments(getDatabase(), stranger, {})).toEqual([]);
  });
});
