import { describe, expect, it } from "vitest";

import type { ProfileSnapshot } from "@/modules/profiles/service";
import {
  READINESS_ENGINE_VERSION,
  evaluateReadiness,
  readinessSummary,
  type ReadinessSubject,
} from "@/modules/readiness/rules";
import { READINESS_TEMPLATES, templateFor } from "@/modules/readiness/templates";

function snapshot(overrides: Partial<ProfileSnapshot> = {}): ProfileSnapshot {
  return {
    applicantTypeSlug: "founders",
    countryCode: "NG",
    regionId: null,
    cityId: null,
    industrySectorSlug: null,
    businessStageSlug: null,
    organisationSize: null,
    educationLevel: null,
    professionalCategory: null,
    yearEstablished: null,
    registrationStatus: null,
    fundingObjectives: [],
    sectors: [],
    fieldStates: {},
    ...overrides,
  };
}

function subject(overrides: Partial<ReadinessSubject> = {}): ReadinessSubject {
  return {
    ownerType: "individual",
    applicantTypeSlug: "founders",
    profile: snapshot(),
    organisationLegalName: null,
    claims: new Map(),
    ...overrides,
  };
}

const INDIVIDUAL = templateFor("individual", "founders");
const STARTUP = templateFor("organisation", "startups");

describe("readiness templates", () => {
  it("publishes one template per applicant kind and version 1", () => {
    expect(READINESS_TEMPLATES).toHaveLength(5);
    for (const template of READINESS_TEMPLATES) {
      expect(template.version).toBe(1);
      expect(template.requirements.length).toBeGreaterThan(0);
      const codes = template.requirements.map((row) => row.code);
      expect(new Set(codes).size).toBe(codes.length);
    }
  });

  it("selects the startup checklist for a startup, not the general list", () => {
    expect(STARTUP.slug).toBe("startup-early-stage");
    expect(templateFor("organisation", "businesses").slug).toBe("sme-finance");
    expect(templateFor("organisation", "ngos").slug).toBe("nonprofit-programme");
    expect(templateFor("organisation", "healthcare").slug).toBe("institution-programme");
    expect(templateFor("individual", "students").slug).toBe("individual-general");
  });

  it("falls back to the owner-type default for an unmapped applicant type", () => {
    expect(templateFor("organisation", "unmapped-type").ownerType).toBe("organisation");
    expect(templateFor("individual", "unmapped-type").slug).toBe("individual-general");
  });
});

describe("readiness evaluation", () => {
  it("reports not_started when nothing is prepared", () => {
    const result = evaluateReadiness(
      subject({ profile: snapshot({ countryCode: null, fundingObjectives: [] }) }),
      INDIVIDUAL,
    );
    expect(result.outcome).toBe("not_started");
    expect(result.counts.satisfied).toBe(0);
    expect(result.counts.total).toBe(INDIVIDUAL.requirements.length);
  });

  it("reads values from the profile rather than a claim", () => {
    const result = evaluateReadiness(
      subject({ profile: snapshot({ countryCode: "NG", fundingObjectives: ["Study"] }) }),
      INDIVIDUAL,
    );
    const country = result.requirements.find((row) => row.code === "identity.country");
    expect(country?.status).toBe("provided");
    expect(result.outcome).toBe("in_progress");
  });

  it("treats a claim on a document requirement as needing review", () => {
    const result = evaluateReadiness(
      subject({
        ownerType: "organisation",
        applicantTypeSlug: "startups",
        profile: snapshot({
          applicantTypeSlug: "startups",
          industrySectorSlug: "technology",
          registrationStatus: "registered",
        }),
        organisationLegalName: "Caravan Test Ltd",
        claims: new Map([["documents.registration_certificate", "provided"]]),
      }),
      STARTUP,
    );
    const certificate = result.requirements.find(
      (row) => row.code === "documents.registration_certificate",
    );
    expect(certificate?.status).toBe("needs_review");
    expect(result.outcome).toBe("requires_review");
  });

  it("counts a non-verifiable claim as prepared", () => {
    const result = evaluateReadiness(
      subject({
        claims: new Map([
          ["preparation.proposal", "provided"],
          ["preparation.budget", "provided"],
        ]),
        profile: snapshot({
          countryCode: "NG",
          regionId: "0f8f7d2e-3a5b-4c6d-8e9f-0a1b2c3d4e5f",
          professionalCategory: "Researcher",
          fundingObjectives: ["Research"],
        }),
      }),
      INDIVIDUAL,
    );
    expect(result.outcome).toBe("ready_for_application");
    expect(result.counts.satisfied).toBe(
      result.counts.total - result.counts.notApplicable,
    );
  });

  it("marks a requirement not_applicable only for the applicant types it names", () => {
    const result = evaluateReadiness(
      subject({
        applicantTypeSlug: "founders",
        profile: snapshot({ applicantTypeSlug: "founders" }),
      }),
      INDIVIDUAL,
    );
    const education = result.requirements.find(
      (row) => row.code === "background.education",
    );
    expect(education?.status).toBe("not_applicable");
  });

  it("reports needs_information while a mandatory item is missing", () => {
    const result = evaluateReadiness(
      subject({ profile: snapshot({ countryCode: "NG", fundingObjectives: [] }) }),
      INDIVIDUAL,
    );
    expect(result.outcome).toBe("needs_information");
  });

  it("is deterministic and versioned", () => {
    const first = evaluateReadiness(subject(), INDIVIDUAL);
    const second = evaluateReadiness(subject(), INDIVIDUAL);
    expect(first.inputHash).toBe(second.inputHash);
    expect(first.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(READINESS_ENGINE_VERSION).toBe("readiness-1");
  });

  it("changes the hash when the claims change", () => {
    const a = evaluateReadiness(subject(), INDIVIDUAL);
    const b = evaluateReadiness(
      subject({ claims: new Map([["preparation.budget", "provided"]]) }),
      INDIVIDUAL,
    );
    expect(a.inputHash).not.toBe(b.inputHash);
  });

  it("never claims readiness in words", () => {
    for (const outcome of [
      "not_started",
      "in_progress",
      "needs_information",
      "ready_for_application",
      "requires_review",
    ] as const) {
      expect(readinessSummary(outcome).toLowerCase()).not.toContain("approv");
      expect(readinessSummary(outcome).toLowerCase()).not.toContain("success");
    }
  });
});
