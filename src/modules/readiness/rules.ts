import { createHash } from "node:crypto";

import type {
  ProfileOwnerType,
  ReadinessClaimStatus,
  ReadinessOutcome,
  ReadinessRequirementStatus,
} from "@/modules/database/schema";
import type { ProfileSnapshot } from "@/modules/profiles/service";

import type { TemplateDefinition, TemplateRequirementDefinition } from "./templates";

/**
 * Readiness rules.
 *
 * Pure and deterministic: the same profile, claims and template always produce
 * the same assessment, and nothing here reads a clock or a model. A readiness
 * result describes what the applicant has ready. It never predicts whether an
 * application will succeed.
 */

export const READINESS_ENGINE_VERSION = "readiness-1";

export interface ReadinessSubject {
  readonly ownerType: ProfileOwnerType;
  readonly applicantTypeSlug: string;
  readonly profile: ProfileSnapshot;
  readonly organisationLegalName: string | null;
  readonly claims: ReadonlyMap<string, ReadinessClaimStatus>;
}

export interface ReadinessRequirementResult {
  readonly code: string;
  readonly name: string;
  readonly description: string;
  readonly mandatory: boolean;
  readonly status: ReadinessRequirementStatus;
  readonly explanation: string;
  readonly sortOrder: number;
}

export interface ReadinessEvaluation {
  readonly templateSlug: string;
  readonly templateVersion: number;
  readonly outcome: ReadinessOutcome;
  readonly requirements: readonly ReadinessRequirementResult[];
  readonly counts: {
    readonly total: number;
    readonly satisfied: number;
    readonly missing: number;
    readonly needingReview: number;
    readonly notApplicable: number;
  };
  readonly inputHash: string;
}

function isPresent(
  field: TemplateRequirementDefinition["profileField"],
  subject: ReadinessSubject,
) {
  switch (field) {
    case "organisationLegalName": {
      const name = subject.organisationLegalName?.trim() ?? "";
      return name.length > 0;
    }
    case "fundingObjectives":
      return subject.profile.fundingObjectives.length > 0;
    case "yearEstablished":
      return typeof subject.profile.yearEstablished === "number";
    case "regionId":
      return subject.profile.regionId !== null;
    case "cityId":
      return subject.profile.cityId !== null;
    case null:
      return false;
    default: {
      const value = subject.profile[field];
      return typeof value === "string" && value.trim().length > 0;
    }
  }
}

function appliesTo(
  requirement: TemplateRequirementDefinition,
  applicantTypeSlug: string,
) {
  return (
    requirement.applicantTypes.length === 0 ||
    requirement.applicantTypes.includes(applicantTypeSlug)
  );
}

function evaluateRequirement(
  requirement: TemplateRequirementDefinition,
  subject: ReadinessSubject,
  sortOrder: number,
): ReadinessRequirementResult {
  const base = {
    code: requirement.code,
    name: requirement.name,
    description: requirement.description,
    mandatory: requirement.mandatory,
    sortOrder,
  };

  if (!appliesTo(requirement, subject.applicantTypeSlug)) {
    return {
      ...base,
      status: "not_applicable",
      explanation: `This requirement only applies to ${requirement.applicantTypes.join(", ")} applicants.`,
    };
  }

  if (requirement.profileField !== null) {
    return isPresent(requirement.profileField, subject)
      ? {
          ...base,
          status: "provided",
          explanation: "Recorded on the eligibility profile.",
        }
      : {
          ...base,
          status: "missing",
          explanation: "Not recorded on the eligibility profile yet.",
        };
  }

  const claim = subject.claims.get(requirement.code);
  if (claim === undefined) {
    return {
      ...base,
      status: "missing",
      explanation: "Not marked as prepared.",
    };
  }
  if (claim === "not_applicable") {
    return {
      ...base,
      status: "not_applicable",
      explanation: "You stated this does not apply to you.",
    };
  }
  if (requirement.verificationRequired) {
    return {
      ...base,
      status: "needs_review",
      explanation:
        "Marked as prepared. A person must check the document before it counts as ready.",
    };
  }
  return {
    ...base,
    status: "provided",
    explanation:
      "Marked as prepared by you. This is your own statement, not a verification.",
  };
}

function decideOutcome(
  requirements: readonly ReadinessRequirementResult[],
): ReadinessOutcome {
  if (requirements.length === 0) return "requires_review";
  const applicable = requirements.filter((row) => row.status !== "not_applicable");
  const mandatory = applicable.filter((row) => row.mandatory);
  if (mandatory.some((row) => row.status === "needs_review")) return "requires_review";
  const prepared = applicable.filter((row) => row.status === "provided").length;
  if (prepared === 0) return "not_started";
  if (mandatory.some((row) => row.status === "missing")) return "needs_information";
  if (applicable.some((row) => row.status === "missing")) return "in_progress";
  return "ready_for_application";
}

function hashInput(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(",")}}`;
}

export function evaluateReadiness(
  subject: ReadinessSubject,
  template: TemplateDefinition,
): ReadinessEvaluation {
  const requirements = template.requirements.map((requirement, index) =>
    evaluateRequirement(requirement, subject, index),
  );

  const counts = {
    total: requirements.length,
    satisfied: requirements.filter((row) => row.status === "provided").length,
    missing: requirements.filter((row) => row.status === "missing").length,
    needingReview: requirements.filter((row) => row.status === "needs_review").length,
    notApplicable: requirements.filter((row) => row.status === "not_applicable").length,
  };

  return {
    templateSlug: template.slug,
    templateVersion: template.version,
    outcome: decideOutcome(requirements),
    requirements,
    counts,
    inputHash: hashInput({
      engineVersion: READINESS_ENGINE_VERSION,
      template: { slug: template.slug, version: template.version },
      ownerType: subject.ownerType,
      applicantTypeSlug: subject.applicantTypeSlug,
      profile: subject.profile,
      organisationLegalName: subject.organisationLegalName,
      claims: Object.fromEntries([...subject.claims.entries()].sort()),
    }),
  };
}

export function readinessSummary(outcome: ReadinessOutcome): string {
  switch (outcome) {
    case "ready_for_application":
      return "Everything on this checklist is prepared.";
    case "requires_review":
      return "Some items are prepared but need a person to check them before you rely on them.";
    case "needs_information":
      return "At least one required item is still missing.";
    case "in_progress":
      return "You have started preparing, and some optional items are still open.";
    case "not_started":
    default:
      return "Nothing on this checklist is prepared yet.";
  }
}
