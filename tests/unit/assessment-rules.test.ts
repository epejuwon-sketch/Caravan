import { describe, expect, it } from "vitest";

import {
  assessEligibility,
  ENGINE_VERSION,
  evaluateCriterion,
  type AssessmentInput,
  type CriterionInput,
} from "@/modules/assessment/rules";
import type { ProfileSnapshot } from "@/modules/profiles/service";

const NOW = new Date("2026-12-03T12:00:00Z");

function profile(overrides: Partial<ProfileSnapshot> = {}): ProfileSnapshot {
  return {
    applicantTypeSlug: "startups",
    countryCode: "NG",
    regionId: null,
    cityId: null,
    industrySectorSlug: "agriculture",
    businessStageSlug: "growth",
    organisationSize: "small",
    educationLevel: null,
    professionalCategory: null,
    yearEstablished: 2020,
    registrationStatus: "registered",
    fundingObjectives: [],
    sectors: [],
    fieldStates: {},
    ...overrides,
  };
}

function criterion(overrides: Partial<CriterionInput> = {}): CriterionInput {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    criterionType: "country",
    requirement: "required",
    applicantTypeSlug: null,
    countryCode: null,
    regionId: null,
    cityId: null,
    organisationTypeSlug: null,
    businessStageSlug: null,
    sectorSlug: null,
    organisationSize: null,
    minOrganisationAgeMonths: null,
    maxOrganisationAgeMonths: null,
    label: null,
    ...overrides,
  };
}

function input(overrides: Partial<AssessmentInput> = {}): AssessmentInput {
  return {
    ownerType: "organisation",
    organisationTypeSlug: "limited-company",
    profile: profile(),
    criteria: [criterion({ countryCode: "NG" })],
    opportunity: {
      status: "published",
      closesAt: new Date("2027-06-30T23:59:59Z"),
      rollingDeadline: false,
    },
    now: NOW,
    ...overrides,
  };
}

describe("eligibility rules", () => {
  it("returns eligible when every mandatory requirement is satisfied", () => {
    const result = assessEligibility(input());
    expect(result.outcome).toBe("eligible");
    expect(result.counts.failed).toBe(0);
    expect(result.counts.unknown).toBe(0);
  });

  it("returns ineligible when a mandatory country does not match", () => {
    const result = assessEligibility(input({ profile: profile({ countryCode: "GH" }) }));
    expect(result.outcome).toBe("ineligible");
    expect(result.criteria[0]?.result).toBe("not_satisfied");
  });

  it("returns ineligible when the deadline has passed", () => {
    const result = assessEligibility(
      input({
        opportunity: {
          status: "published",
          closesAt: new Date("2026-01-01T00:00:00Z"),
          rollingDeadline: false,
        },
      }),
    );
    expect(result.outcome).toBe("ineligible");
    expect(result.criteria[0]?.criterionId).toBe("deadline");
  });

  it("ignores the deadline when the call is rolling", () => {
    const result = assessEligibility(
      input({
        opportunity: {
          status: "published",
          closesAt: new Date("2026-01-01T00:00:00Z"),
          rollingDeadline: true,
        },
      }),
    );
    expect(result.outcome).toBe("eligible");
  });

  it("returns ineligible for a suspended opportunity", () => {
    const result = assessEligibility(
      input({
        opportunity: { status: "suspended", closesAt: null, rollingDeadline: true },
      }),
    );
    expect(result.outcome).toBe("ineligible");
  });

  it("returns insufficient information when the profile lacks a required value", () => {
    const result = assessEligibility(input({ profile: profile({ countryCode: null }) }));
    expect(result.outcome).toBe("insufficient_information");
    expect(result.criteria[0]?.result).toBe("unknown");
  });

  it("returns potentially eligible when the opportunity does not state the requirement", () => {
    const result = assessEligibility(
      input({ criteria: [criterion({ criterionType: "region", regionId: null })] }),
    );
    expect(result.outcome).toBe("potentially_eligible");
  });

  it("returns insufficient information when the opportunity states no criteria", () => {
    const result = assessEligibility(input({ criteria: [] }));
    expect(result.outcome).toBe("insufficient_information");
    expect(result.counts.total).toBe(0);
  });

  it("never lets a preference override a failed mandatory requirement", () => {
    const result = assessEligibility(
      input({
        profile: profile({ countryCode: "GH" }),
        criteria: [
          criterion({ countryCode: "NG" }),
          criterion({
            id: "22222222-2222-4222-8222-222222222222",
            criterionType: "sector",
            requirement: "preferred",
            sectorSlug: "agriculture",
          }),
        ],
      }),
    );
    expect(result.outcome).toBe("ineligible");
  });

  it("does not fail on an unmet preference", () => {
    const result = assessEligibility(
      input({
        criteria: [
          criterion({ countryCode: "NG" }),
          criterion({
            id: "33333333-3333-4333-8333-333333333333",
            criterionType: "sector",
            requirement: "preferred",
            sectorSlug: "health",
          }),
        ],
      }),
    );
    expect(result.outcome).toBe("eligible");
  });

  it("treats a matched exclusion as ineligible", () => {
    const result = assessEligibility(
      input({
        criteria: [
          criterion({ countryCode: "NG" }),
          criterion({
            id: "44444444-4444-4444-8444-444444444444",
            criterionType: "sector",
            requirement: "excluded",
            sectorSlug: "agriculture",
          }),
        ],
      }),
    );
    expect(result.outcome).toBe("ineligible");
  });

  it("fails an individual applying to an organisation-only opportunity", () => {
    const result = assessEligibility(
      input({
        ownerType: "individual",
        organisationTypeSlug: null,
        criteria: [
          criterion({
            criterionType: "organisation_type",
            organisationTypeSlug: "limited-company",
          }),
        ],
      }),
    );
    expect(result.outcome).toBe("ineligible");
  });

  it("marks a custom criterion as unknown and needing manual reading", () => {
    const outcome = evaluateCriterion(
      criterion({ criterionType: "custom", label: "Women-led businesses" }),
      input(),
    );
    expect(outcome.result).toBe("unknown");
    expect(outcome.gap).toBe("manual");
    expect(outcome.explanation).toContain("Women-led businesses");
  });

  it("matches a sector held in the profile sector list", () => {
    const outcome = evaluateCriterion(
      criterion({ criterionType: "sector", sectorSlug: "health" }),
      input({ profile: profile({ industrySectorSlug: null, sectors: ["health"] }) }),
    );
    expect(outcome.result).toBe("satisfied");
  });

  it("checks organisation age against the stated window", () => {
    const tooYoung = evaluateCriterion(
      criterion({
        criterionType: "organisation_age",
        minOrganisationAgeMonths: 120,
      }),
      input({ profile: profile({ yearEstablished: 2025 }) }),
    );
    expect(tooYoung.result).toBe("not_satisfied");
  });

  it("is deterministic and reproducible", () => {
    const first = assessEligibility(input());
    const second = assessEligibility(input());
    expect(second).toEqual(first);
    expect(ENGINE_VERSION).toBe("1.0.0");
  });
});
