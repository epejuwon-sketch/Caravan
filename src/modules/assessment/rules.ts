import type {
  EligibilityCriterionResult,
  EligibilityCriterionType,
  EligibilityOutcome,
  EligibilityRequirement,
} from "@/modules/database/schema";

import type { ProfileSnapshot } from "@/modules/profiles/service";

/**
 * Deterministic eligibility rules.
 *
 * This module is pure: the same inputs always produce the same output, and it
 * is the only place that decides an outcome. It never calls a model, never
 * reads the clock except through the supplied `now`, and never treats a
 * missing value as either a pass or a failure.
 *
 * Outcome precedence:
 *   1. Any mandatory requirement demonstrably unmet, or an exclusion met  -> INELIGIBLE
 *   2. The opportunity is closed or no longer open                        -> INELIGIBLE
 *   3. A mandatory requirement is unknown because the applicant's profile
 *      lacks the value                                                  -> INSUFFICIENT_INFORMATION
 *   4. A mandatory requirement is unknown because the opportunity did not
 *      state it, or needs manual reading                                -> POTENTIALLY_ELIGIBLE
 *   5. No mandatory requirement is unknown and none failed               -> ELIGIBLE
 */

export const ENGINE_VERSION = "1.0.0";

export type Gap = "profile" | "opportunity" | "manual";

export interface CriterionInput {
  readonly id: string;
  readonly criterionType: EligibilityCriterionType;
  readonly requirement: EligibilityRequirement;
  readonly applicantTypeSlug: string | null;
  readonly countryCode: string | null;
  readonly regionId: string | null;
  readonly cityId: string | null;
  readonly organisationTypeSlug: string | null;
  readonly businessStageSlug: string | null;
  readonly sectorSlug: string | null;
  readonly organisationSize: string | null;
  readonly minOrganisationAgeMonths: number | null;
  readonly maxOrganisationAgeMonths: number | null;
  readonly label: string | null;
}

export interface OpportunityContext {
  readonly status: string;
  readonly closesAt: Date | null;
  readonly rollingDeadline: boolean;
}

export interface AssessmentInput {
  readonly ownerType: "individual" | "organisation";
  readonly organisationTypeSlug: string | null;
  readonly profile: ProfileSnapshot;
  readonly criteria: readonly CriterionInput[];
  readonly opportunity: OpportunityContext;
  readonly now: Date;
}

export interface CriterionOutcome {
  readonly criterionId: string;
  readonly criterionType: EligibilityCriterionType;
  readonly requirement: EligibilityRequirement;
  readonly result: EligibilityCriterionResult;
  readonly gap: Gap | null;
  readonly explanation: string;
}

export interface AssessmentResult {
  readonly outcome: EligibilityOutcome;
  readonly criteria: readonly CriterionOutcome[];
  readonly counts: {
    readonly total: number;
    readonly satisfied: number;
    readonly failed: number;
    readonly unknown: number;
  };
  readonly summary: string;
}

function isBlank(value: string | null | undefined): boolean {
  return value === null || value === undefined || value === "";
}

function compare(
  provided: string | null,
  required: string | null,
  label: string,
): { result: EligibilityCriterionResult; gap: Gap | null; explanation: string } {
  if (isBlank(required)) {
    return {
      result: "unknown",
      gap: "opportunity",
      explanation: `${label} is not stated by the funder, so it cannot be checked.`,
    };
  }
  if (isBlank(provided)) {
    return {
      result: "unknown",
      gap: "profile",
      explanation: `Your profile does not state ${label.toLowerCase()}.`,
    };
  }
  if (provided === required) {
    return {
      result: "satisfied",
      gap: null,
      explanation: `Your ${label.toLowerCase()} matches the requirement.`,
    };
  }
  return {
    result: "not_satisfied",
    gap: null,
    explanation: `The opportunity requires ${label.toLowerCase()} "${required}"; your profile states "${provided}".`,
  };
}

function ageInMonths(yearEstablished: number, now: Date): number {
  const established = new Date(Date.UTC(yearEstablished, 0, 1));
  return Math.max(
    0,
    Math.floor((now.getTime() - established.getTime()) / (30.44 * 86_400_000)),
  );
}

/**
 * An exclusion states what disqualifies an applicant, so a match is a failure
 * and a mismatch is a pass. Applying that inversion in one place keeps every
 * criterion type consistent.
 */
function applyRequirement(
  requirement: EligibilityRequirement,
  check: { result: EligibilityCriterionResult; gap: Gap | null; explanation: string },
): { result: EligibilityCriterionResult; gap: Gap | null; explanation: string } {
  if (requirement !== "excluded") return check;
  if (check.result === "satisfied") {
    return {
      result: "not_satisfied",
      gap: null,
      explanation: `This opportunity excludes applicants who meet this condition. ${check.explanation}`,
    };
  }
  if (check.result === "not_satisfied") {
    return {
      result: "satisfied",
      gap: null,
      explanation: `You do not fall within the excluded group. ${check.explanation}`,
    };
  }
  return check;
}

export function evaluateCriterion(
  criterion: CriterionInput,
  input: AssessmentInput,
): CriterionOutcome {
  const evaluated = evaluateCriterionRaw(criterion, input);
  return { ...evaluated, ...applyRequirement(criterion.requirement, evaluated) };
}

function evaluateCriterionRaw(
  criterion: CriterionInput,
  input: AssessmentInput,
): CriterionOutcome {
  const base = {
    criterionId: criterion.id,
    criterionType: criterion.criterionType,
    requirement: criterion.requirement,
  };
  const profile = input.profile;

  switch (criterion.criterionType) {
    case "applicant_type": {
      const check = compare(
        profile.applicantTypeSlug,
        criterion.applicantTypeSlug,
        "applicant type",
      );
      return { ...base, ...check };
    }
    case "country": {
      const check = compare(profile.countryCode, criterion.countryCode, "country");
      return { ...base, ...check };
    }
    case "region": {
      if (!criterion.regionId) {
        return {
          ...base,
          result: "unknown",
          gap: "opportunity",
          explanation: "The region is not stated.",
        };
      }
      if (!profile.regionId) {
        return {
          ...base,
          result: "unknown",
          gap: "profile",
          explanation: "Your profile does not state a state or region.",
        };
      }
      return profile.regionId === criterion.regionId
        ? {
            ...base,
            result: "satisfied",
            gap: null,
            explanation: "Your region matches the requirement.",
          }
        : {
            ...base,
            result: "not_satisfied",
            gap: null,
            explanation: "The opportunity is limited to another region.",
          };
    }
    case "city": {
      if (!criterion.cityId) {
        return {
          ...base,
          result: "unknown",
          gap: "opportunity",
          explanation: "The city is not stated.",
        };
      }
      if (!profile.cityId) {
        return {
          ...base,
          result: "unknown",
          gap: "profile",
          explanation: "Your profile does not state a city.",
        };
      }
      return profile.cityId === criterion.cityId
        ? {
            ...base,
            result: "satisfied",
            gap: null,
            explanation: "Your city matches the requirement.",
          }
        : {
            ...base,
            result: "not_satisfied",
            gap: null,
            explanation: "The opportunity is limited to another city.",
          };
    }
    case "organisation_type": {
      if (input.ownerType === "individual") {
        return {
          ...base,
          result: "not_satisfied",
          gap: null,
          explanation: "The opportunity is limited to registered organisations.",
        };
      }
      return {
        ...base,
        ...compare(
          input.organisationTypeSlug,
          criterion.organisationTypeSlug,
          "organisation type",
        ),
      };
    }
    case "business_stage": {
      const check = compare(
        profile.businessStageSlug,
        criterion.businessStageSlug,
        "business stage",
      );
      return { ...base, ...check };
    }
    case "sector": {
      if (!criterion.sectorSlug) {
        return {
          ...base,
          result: "unknown",
          gap: "opportunity",
          explanation: "The sector is not stated.",
        };
      }
      const candidates = [profile.industrySectorSlug, ...profile.sectors].filter(
        (value): value is string => !isBlank(value),
      );
      if (candidates.length === 0) {
        return {
          ...base,
          result: "unknown",
          gap: "profile",
          explanation: "Your profile does not state a sector.",
        };
      }
      return candidates.includes(criterion.sectorSlug)
        ? {
            ...base,
            result: "satisfied",
            gap: null,
            explanation: "Your sector matches the requirement.",
          }
        : {
            ...base,
            result: "not_satisfied",
            gap: null,
            explanation: `The opportunity is limited to the "${criterion.sectorSlug}" sector.`,
          };
    }
    case "organisation_size": {
      const check = compare(
        profile.organisationSize,
        criterion.organisationSize,
        "organisation size",
      );
      return { ...base, ...check };
    }
    case "organisation_age": {
      if (profile.yearEstablished === null) {
        return {
          ...base,
          result: "unknown",
          gap: "profile",
          explanation:
            "Your profile does not state the year the organisation was established.",
        };
      }
      const months = ageInMonths(profile.yearEstablished, input.now);
      const belowMin =
        criterion.minOrganisationAgeMonths !== null &&
        months < criterion.minOrganisationAgeMonths;
      const aboveMax =
        criterion.maxOrganisationAgeMonths !== null &&
        months > criterion.maxOrganisationAgeMonths;
      if (belowMin || aboveMax) {
        return {
          ...base,
          result: "not_satisfied",
          gap: null,
          explanation: `Your organisation is ${months} months old; the requirement is ${
            criterion.minOrganisationAgeMonths ?? 0
          }–${criterion.maxOrganisationAgeMonths ?? "no maximum"} months.`,
        };
      }
      return {
        ...base,
        result: "satisfied",
        gap: null,
        explanation: `Your organisation is ${months} months old, within the requirement.`,
      };
    }
    case "custom":
    default:
      return {
        ...base,
        result: "unknown",
        gap: "manual",
        explanation: criterion.label
          ? `"${criterion.label}" needs to be read against the funder's wording; it is not machine-checkable.`
          : "This requirement is not machine-checkable and needs manual reading.",
      };
  }
}

/** A closed or suspended opportunity cannot be applied to, whatever the profile says. */
function availabilityOutcome(input: AssessmentInput): CriterionOutcome | null {
  const { opportunity, now } = input;
  const unavailable = ["suspended", "withdrawn", "expired", "archived", "rejected"];
  if (unavailable.includes(opportunity.status)) {
    return {
      criterionId: "availability",
      criterionType: "custom",
      requirement: "required",
      result: "not_satisfied",
      gap: null,
      explanation: `The opportunity is currently ${opportunity.status.replace("_", " ")}.`,
    };
  }
  if (
    opportunity.closesAt &&
    !opportunity.rollingDeadline &&
    opportunity.closesAt < now
  ) {
    return {
      criterionId: "deadline",
      criterionType: "custom",
      requirement: "required",
      result: "not_satisfied",
      gap: null,
      explanation: `The deadline passed on ${opportunity.closesAt.toISOString().slice(0, 10)}.`,
    };
  }
  return null;
}

export function assessEligibility(input: AssessmentInput): AssessmentResult {
  const availability = availabilityOutcome(input);
  const criteria = input.criteria.map((criterion) => evaluateCriterion(criterion, input));
  const all = availability ? [availability, ...criteria] : criteria;

  const counts = {
    total: all.length,
    satisfied: all.filter((row) => row.result === "satisfied").length,
    failed: all.filter((row) => row.result === "not_satisfied").length,
    unknown: all.filter((row) => row.result === "unknown").length,
  };

  const blockingFailure = all.some(
    (row) =>
      row.result === "not_satisfied" &&
      (row.requirement === "required" || row.requirement === "excluded"),
  );

  if (blockingFailure) {
    return {
      outcome: "ineligible",
      criteria: all,
      counts,
      summary: "At least one mandatory requirement is not met.",
    };
  }

  if (all.length === 0) {
    return {
      outcome: "insufficient_information",
      criteria: all,
      counts,
      summary:
        "This opportunity states no structured eligibility requirements, so eligibility cannot be assessed from the record. Check the official source.",
    };
  }

  const blockingUnknowns = all.filter(
    (row) =>
      row.result === "unknown" &&
      (row.requirement === "required" || row.requirement === "excluded"),
  );

  if (blockingUnknowns.length > 0) {
    const profileGap = blockingUnknowns.some((row) => row.gap === "profile");
    return {
      outcome: profileGap ? "insufficient_information" : "potentially_eligible",
      criteria: all,
      counts,
      summary: profileGap
        ? "Your profile is missing information needed to decide. Complete the missing fields and assess again."
        : "You appear compatible, but some requirements need clarification from the funder.",
    };
  }

  return {
    outcome: "eligible",
    criteria: all,
    counts,
    summary: "Every stated mandatory requirement is satisfied by your profile.",
  };
}
