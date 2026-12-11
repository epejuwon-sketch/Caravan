import type { ApplicantProfile } from '@/server/db/schema';
import type { ApplicantType, EligibilityKind } from '@/server/db/schema/enums';

/** The engine's verdict on a single requirement. */
export type VerdictStatus = 'met' | 'not_met' | 'unknown' | 'needs_review';

export type RequirementVerdict = {
  /** Null for rules derived from opportunity columns rather than a requirement row. */
  requirementId: string | null;
  kind: EligibilityKind | 'applicant_types';
  label: string;
  isMandatory: boolean;
  isExclusion: boolean;
  status: VerdictStatus;
  /** Plain-language reason, always written for the applicant. */
  reason: string;
  /** Profile fields the applicant could add to resolve an unknown verdict. */
  profileFields: string[];
};

export type EvaluationOutcome = 'meets' | 'unknown' | 'needs_review' | 'conflicts';

export type EvaluationCounts = {
  mandatoryMet: number;
  mandatoryFailed: number;
  mandatoryUnknown: number;
  mandatoryReview: number;
  preferredMet: number;
  preferredFailed: number;
  preferredUnknown: number;
};

export type OpportunityEvaluation = {
  opportunityId: string;
  outcome: EvaluationOutcome;
  /**
   * Percentage of the requirements that could be evaluated that are met.
   * Null when a mandatory requirement failed, or when nothing could be checked.
   * This is coverage of stated criteria — never a probability of funding.
   */
  score: number | null;
  counts: EvaluationCounts;
  verdicts: RequirementVerdict[];
  /** Distinct profile fields whose absence left a requirement unresolved. */
  suggestedProfileFields: string[];
  evaluatedAt: Date;
};

export type EvaluationRequirement = {
  id: string;
  kind: EligibilityKind;
  label: string;
  description: string | null;
  isMandatory: boolean;
  isExclusion: boolean;
  structured: Record<string, unknown> | null;
};

export type EvaluationOpportunity = {
  id: string;
  applicantTypes: readonly ApplicantType[];
  countryCode: string | null;
  geographicScope: string;
  closesAt: Date | null;
};

export const RULE_VERSION = 'eligibility-1';

const norm = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, ' ');

function normalisedList(values: readonly string[] | undefined | null): string[] {
  return (values ?? []).map(norm).filter((value) => value.length > 0);
}

function overlaps(left: readonly string[], right: readonly string[]): boolean {
  const rightSet = new Set(right.map(norm));
  return left.some((value) => rightSet.has(norm(value)));
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function numberValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function verdict(
  requirement: Pick<EvaluationRequirement, 'id' | 'kind' | 'label' | 'isMandatory' | 'isExclusion'>,
  status: VerdictStatus,
  reason: string,
  profileFields: string[] = [],
): RequirementVerdict {
  return {
    requirementId: requirement.id,
    kind: requirement.kind,
    label: requirement.label,
    isMandatory: requirement.isMandatory,
    isExclusion: requirement.isExclusion,
    status,
    reason,
    profileFields,
  };
}

const MISSING: Record<string, string> = {
  foundedYear: 'Add your founding year',
  registrationTypes: 'Add your registration type',
  registrationStatus: 'Set your registration status',
  sectors: 'Add your sectors',
  projectThemes: 'Add your project themes',
  certifications: 'Add your certifications',
  businessStage: 'Add your business stage',
  ageYears: 'Add your age',
  educationLevel: 'Add your education level',
  coFundingCapacityPercent: 'Add how much co-funding you can provide',
  annualRevenueAmount: 'Add your annual revenue',
  regionCode: 'Add your region',
};

function labelFor(field: string): string {
  return MISSING[field] ?? `Add ${field}`;
}

/** Age of the organisation in whole years, or null when the year is unknown. */
export function organisationAgeYears(foundedYear: number | null, now: Date): number | null {
  if (foundedYear === null) return null;
  return Math.max(0, now.getUTCFullYear() - foundedYear);
}

function evaluateGeography(
  requirement: EvaluationRequirement,
  profile: ApplicantProfile,
): RequirementVerdict {
  const countryCodes = normalisedList(stringList(requirement.structured?.countryCodes));
  const regionCodes = normalisedList(stringList(requirement.structured?.regionCodes));

  if (countryCodes.length === 0 && regionCodes.length === 0) {
    return verdict(
      requirement,
      'needs_review',
      'This record does not list the eligible countries in a form CARAVAN can compare. Check the official source.',
    );
  }

  if (countryCodes.includes(norm(profile.countryCode)))
    return verdict(requirement, 'met', `Open to applicants in ${profile.countryCode}.`);

  if (profile.regionCode && regionCodes.includes(norm(profile.regionCode))) {
    return verdict(requirement, 'met', `Open to applicants in your region.`);
  }

  if (regionCodes.length > 0 && !profile.regionCode) {
    return verdict(
      requirement,
      'unknown',
      'This requirement is limited to particular regions and your profile does not state one.',
      ['regionCode'],
    );
  }

  const eligible = [...countryCodes, ...regionCodes].join(', ').toUpperCase();
  return verdict(
    requirement,
    'not_met',
    `Restricted to ${eligible || 'other locations'}; your profile states ${profile.countryCode}.`,
  );
}

function evaluateRegistration(
  requirement: EvaluationRequirement,
  profile: ApplicantProfile,
): RequirementVerdict {
  const required = stringList(requirement.structured?.registrationTypes);

  if (profile.registrationStatus === 'unregistered') {
    return verdict(requirement, 'not_met', 'Your profile says the applicant is not registered.');
  }

  if (profile.registrationStatus === 'in_progress') {
    return verdict(
      requirement,
      'unknown',
      'Registration is in progress, so this requirement cannot be confirmed yet.',
      ['registrationStatus'],
    );
  }

  if (required.length === 0) {
    if (profile.registrationStatus === 'registered') {
      return verdict(requirement, 'met', 'Your profile states that the applicant is registered.');
    }
    return verdict(
      requirement,
      'unknown',
      'This record asks for registration but does not name the register.',
      ['registrationStatus'],
    );
  }

  if (profile.registrationTypes.length === 0) {
    if (profile.registrationStatus === 'unknown') {
      return verdict(
        requirement,
        'unknown',
        'Your profile does not state which register you are on.',
        ['registrationTypes'],
      );
    }
    return verdict(
      requirement,
      'unknown',
      'Your profile says you are registered but not on which register.',
      ['registrationTypes'],
    );
  }

  if (overlaps(profile.registrationTypes, required)) {
    return verdict(requirement, 'met', 'Your registration matches what the record asks for.');
  }

  return verdict(
    requirement,
    'not_met',
    `This record asks for ${required.join(', ')}, which your profile does not list.`,
  );
}

function evaluateYears(
  requirement: EvaluationRequirement,
  profile: ApplicantProfile,
  now: Date,
  mode: 'age' | 'history',
): RequirementVerdict {
  const minYears = numberValue(requirement.structured?.minYears);
  const maxYears = numberValue(requirement.structured?.maxYears);
  const age = organisationAgeYears(profile.foundedYear, now);

  if (age === null) {
    return verdict(
      requirement,
      'unknown',
      mode === 'history'
        ? 'Your profile does not state how long the applicant has been operating.'
        : 'Your profile does not state the founding year.',
      ['foundedYear'],
    );
  }

  if (minYears !== null && age < minYears) {
    return verdict(
      requirement,
      'not_met',
      `The applicant is ${age} years old; this record asks for at least ${minYears}.`,
    );
  }
  if (maxYears !== null && age > maxYears) {
    return verdict(
      requirement,
      'not_met',
      `The applicant is ${age} years old; this record asks for at most ${maxYears}.`,
    );
  }

  const bounds = [
    minYears !== null ? `at least ${minYears}` : null,
    maxYears !== null ? `at most ${maxYears}` : null,
  ]
    .filter(Boolean)
    .join(' and ');

  return verdict(
    requirement,
    'met',
    bounds
      ? `The applicant is ${age} years old, within the stated ${bounds}.`
      : `The applicant is ${age} years old.`,
  );
}

function evaluateRevenue(
  requirement: EvaluationRequirement,
  profile: ApplicantProfile,
): RequirementVerdict {
  const minAmount = numberValue(requirement.structured?.minAmount);
  const maxAmount = numberValue(requirement.structured?.maxAmount);
  const currency = requirement.structured?.currencyCode;

  if (!profile.useFinancialsForMatching) {
    return verdict(
      requirement,
      'unknown',
      'Financial matching is switched off in your profile, so revenue was not compared.',
      ['annualRevenueAmount'],
    );
  }

  if (profile.annualRevenueAmount === null) {
    return verdict(requirement, 'unknown', 'Your profile does not state annual revenue.', [
      'annualRevenueAmount',
    ]);
  }

  if (
    typeof currency === 'string' &&
    currency.toUpperCase() !== (profile.annualRevenueCurrencyCode ?? '')
  ) {
    return verdict(
      requirement,
      'needs_review',
      `This record states revenue in ${currency.toUpperCase()} and your profile is in ${profile.annualRevenueCurrencyCode ?? 'no currency'}. CARAVAN does not convert currencies.`,
    );
  }

  const revenue = Number(profile.annualRevenueAmount);
  if (minAmount !== null && revenue < minAmount) {
    return verdict(
      requirement,
      'not_met',
      `Stated annual revenue is below the minimum of ${minAmount}.`,
    );
  }
  if (maxAmount !== null && revenue > maxAmount) {
    return verdict(
      requirement,
      'not_met',
      `Stated annual revenue is above the maximum of ${maxAmount}.`,
    );
  }

  return verdict(requirement, 'met', 'Stated annual revenue falls inside the range.');
}

function evaluateListRequirement(
  requirement: EvaluationRequirement,
  profile: ApplicantProfile,
  options: {
    key: 'sectors' | 'themes' | 'certifications' | 'stages' | 'documents';
    profileValues: readonly string[];
    profileField: string;
    noun: string;
  },
): RequirementVerdict {
  const required = stringList(requirement.structured?.[options.key]);

  if (required.length === 0) {
    return verdict(
      requirement,
      'needs_review',
      `This record does not state ${options.noun} in a form CARAVAN can compare. Check the official source.`,
    );
  }

  if (options.profileValues.length === 0) {
    return verdict(requirement, 'unknown', `Your profile does not list any ${options.noun}.`, [
      options.profileField,
    ]);
  }

  if (overlaps(options.profileValues, required)) {
    return verdict(requirement, 'met', `Your profile matches one of: ${required.join(', ')}.`);
  }

  return verdict(
    requirement,
    'not_met',
    `This record asks for ${required.join(', ')}; your profile lists ${options.profileValues.join(', ')}.`,
  );
}

function evaluateExclusion(
  requirement: EvaluationRequirement,
  profile: ApplicantProfile,
): RequirementVerdict {
  const structured = requirement.structured ?? {};
  const countryCodes = normalisedList(stringList(structured.countryCodes));
  const regionCodes = normalisedList(stringList(structured.regionCodes));
  const sectors = normalisedList(stringList(structured.sectors));
  const applicantTypes = normalisedList(stringList(structured.applicantTypes));

  if (
    countryCodes.length === 0 &&
    regionCodes.length === 0 &&
    sectors.length === 0 &&
    applicantTypes.length === 0
  ) {
    return verdict(
      requirement,
      'needs_review',
      'This exclusion is not expressed in a form CARAVAN can evaluate. Read the official guidance.',
    );
  }

  const matches: string[] = [];
  if (countryCodes.includes(norm(profile.countryCode))) matches.push('country');
  if (profile.regionCode && regionCodes.includes(norm(profile.regionCode))) matches.push('region');
  if (sectors.length > 0 && overlaps(profile.sectors, sectors)) matches.push('sector');
  if (applicantTypes.length > 0 && applicantTypes.includes(norm(profile.applicantType))) {
    matches.push('applicant type');
  }

  if (matches.length > 0) {
    return verdict(
      requirement,
      'not_met',
      `Your profile matches this exclusion (${matches.join(', ')}), so you cannot apply under this record.`,
    );
  }

  return verdict(requirement, 'met', 'Your profile does not match this exclusion.');
}

/** Evaluates one requirement. Pure: the same inputs always produce the same verdict. */
export function evaluateRequirement(
  requirement: EvaluationRequirement,
  profile: ApplicantProfile,
  now: Date,
): RequirementVerdict {
  if (requirement.isExclusion || requirement.kind === 'exclusion') {
    return evaluateExclusion(requirement, profile);
  }

  switch (requirement.kind) {
    case 'geography':
      return evaluateGeography(requirement, profile);

    case 'applicant_type':
      // The applicant types live on the opportunity, not in a structured row.
      return verdict(
        requirement,
        'needs_review',
        'This requirement is not expressed in a form CARAVAN can evaluate. Read the official guidance.',
      );

    case 'registration':
      return evaluateRegistration(requirement, profile);

    case 'organisation_age':
      return evaluateYears(requirement, profile, now, 'age');

    case 'operating_history':
      return evaluateYears(requirement, profile, now, 'history');

    case 'revenue':
      return evaluateRevenue(requirement, profile);

    case 'sector':
      return evaluateListRequirement(requirement, profile, {
        key: 'sectors',
        profileValues: profile.sectors,
        profileField: 'sectors',
        noun: 'sectors',
      });

    case 'project_requirement':
      return evaluateListRequirement(requirement, profile, {
        key: 'themes',
        profileValues: profile.projectThemes,
        profileField: 'projectThemes',
        noun: 'project themes',
      });

    case 'certification':
      return evaluateListRequirement(requirement, profile, {
        key: 'certifications',
        profileValues: profile.certifications,
        profileField: 'certifications',
        noun: 'certifications',
      });

    case 'business_stage': {
      const stages = stringList(requirement.structured?.stages);
      if (stages.length === 0) {
        return verdict(
          requirement,
          'needs_review',
          'This record does not state comparable stages.',
        );
      }
      if (!profile.businessStage) {
        return verdict(requirement, 'unknown', 'Your profile does not state a business stage.', [
          'businessStage',
        ]);
      }
      if (stages.map(norm).includes(norm(profile.businessStage))) {
        return verdict(requirement, 'met', 'Your business stage matches this record.');
      }
      return verdict(
        requirement,
        'not_met',
        `This record is for ${stages.join(', ')}; your profile states ${profile.businessStage}.`,
      );
    }

    case 'applicant_age': {
      const minAge = numberValue(requirement.structured?.minAge);
      const maxAge = numberValue(requirement.structured?.maxAge);
      if (minAge === null && maxAge === null) {
        return verdict(requirement, 'needs_review', 'This record does not state comparable ages.');
      }
      if (profile.ageYears === null) {
        return verdict(requirement, 'unknown', 'Your profile does not state your age.', [
          'ageYears',
        ]);
      }
      if (
        (minAge !== null && profile.ageYears < minAge) ||
        (maxAge !== null && profile.ageYears > maxAge)
      ) {
        return verdict(
          requirement,
          'not_met',
          `Your profile states ${profile.ageYears} years; this record is limited to ${minAge ?? 'any'}–${maxAge ?? 'any'}.`,
        );
      }
      return verdict(requirement, 'met', 'Your age falls inside the stated range.');
    }

    case 'education': {
      const minimumLevel = requirement.structured?.minimumLevel;
      if (typeof minimumLevel !== 'string' || minimumLevel.trim().length === 0) {
        return verdict(
          requirement,
          'needs_review',
          'This record does not state a comparable level.',
        );
      }
      if (!profile.educationLevel) {
        return verdict(requirement, 'unknown', 'Your profile does not state an education level.', [
          'educationLevel',
        ]);
      }
      if (norm(profile.educationLevel) === norm(minimumLevel)) {
        return verdict(requirement, 'met', 'Your stated education level matches this record.');
      }
      // Education levels are free text in both places; ranking them would invent an ordering.
      return verdict(
        requirement,
        'needs_review',
        `This record asks for "${minimumLevel}" and your profile states "${profile.educationLevel}". CARAVAN cannot rank qualification levels, so a person should check this.`,
      );
    }

    case 'co_funding':
    case 'matching_funds': {
      const percentage = numberValue(requirement.structured?.percentage);
      if (percentage === null) {
        return verdict(
          requirement,
          'needs_review',
          'This record does not state a comparable co-funding percentage.',
        );
      }
      if (profile.coFundingCapacityPercent === null) {
        return verdict(
          requirement,
          'unknown',
          'Your profile does not state how much co-funding you can provide.',
          ['coFundingCapacityPercent'],
        );
      }
      if (profile.coFundingCapacityPercent >= percentage) {
        return verdict(
          requirement,
          'met',
          `You state ${profile.coFundingCapacityPercent}% co-funding capacity against ${percentage}% required.`,
        );
      }
      return verdict(
        requirement,
        'not_met',
        `This record requires ${percentage}% co-funding; your profile states ${profile.coFundingCapacityPercent}%.`,
      );
    }

    case 'required_document': {
      const documents = stringList(requirement.structured?.documents);
      return verdict(
        requirement,
        'unknown',
        documents.length > 0
          ? `This record asks for ${documents.join(', ')}. CARAVAN cannot see whether you hold them.`
          : 'This record asks for documents CARAVAN cannot verify.',
        [],
      );
    }

    default:
      return verdict(
        requirement,
        'needs_review',
        'This requirement is not expressed in a form CARAVAN can evaluate. Read the official guidance.',
      );
  }
}

/**
 * Rules the opportunity record states directly, rather than in a requirement row.
 * Only unambiguous columns are used: an empty applicant-types list is silence,
 * not "anyone".
 */
function derivedVerdicts(
  opportunity: EvaluationOpportunity,
  profile: ApplicantProfile,
  requirements: readonly EvaluationRequirement[],
): RequirementVerdict[] {
  const verdicts: RequirementVerdict[] = [];

  if (opportunity.applicantTypes.length > 0) {
    const listed = opportunity.applicantTypes.map(norm);
    const matches = listed.includes(norm(profile.applicantType));
    verdicts.push({
      requirementId: null,
      kind: 'applicant_types',
      label: 'Applicant type',
      isMandatory: true,
      isExclusion: false,
      status: matches ? 'met' : 'not_met',
      reason: matches
        ? `This record is open to ${opportunity.applicantTypes.join(', ')}.`
        : `This record is limited to ${opportunity.applicantTypes.join(', ')}; your profile states ${profile.applicantType}.`,
      profileFields: [],
    });
  }

  const hasGeographyRequirement = requirements.some(
    (requirement) => requirement.kind === 'geography',
  );
  if (
    !hasGeographyRequirement &&
    opportunity.countryCode &&
    (opportunity.geographicScope === 'national' || opportunity.geographicScope === 'local')
  ) {
    const matches = norm(opportunity.countryCode) === norm(profile.countryCode);
    verdicts.push({
      requirementId: null,
      kind: 'geography',
      label: 'Country',
      isMandatory: true,
      isExclusion: false,
      status: matches ? 'met' : 'not_met',
      reason: matches
        ? `This programme is for applicants in ${opportunity.countryCode}.`
        : `This programme is for applicants in ${opportunity.countryCode}; your profile states ${profile.countryCode}.`,
      profileFields: [],
    });
  }

  return verdicts;
}

/**
 * Evaluates every stated requirement and derives the outcome.
 *
 * Outcome rules, in order: any failed mandatory (or exclusion) requirement →
 * `conflicts`; any ambiguous mandatory requirement → `needs_review`; any
 * mandatory requirement the profile cannot answer → `unknown`; otherwise
 * `meets`. A missing profile field never counts against the applicant.
 */
export function evaluateOpportunity(
  opportunity: EvaluationOpportunity,
  requirements: readonly EvaluationRequirement[],
  profile: ApplicantProfile,
  options: { now?: Date } = {},
): OpportunityEvaluation {
  const now = options.now ?? new Date();

  const verdicts = [
    ...derivedVerdicts(opportunity, profile, requirements),
    ...requirements.map((requirement) => evaluateRequirement(requirement, profile, now)),
  ];

  const counts: EvaluationCounts = {
    mandatoryMet: 0,
    mandatoryFailed: 0,
    mandatoryUnknown: 0,
    mandatoryReview: 0,
    preferredMet: 0,
    preferredFailed: 0,
    preferredUnknown: 0,
  };

  for (const verdict of verdicts) {
    const mandatory = verdict.isMandatory || verdict.isExclusion;
    if (mandatory) {
      if (verdict.status === 'met') counts.mandatoryMet += 1;
      else if (verdict.status === 'not_met') counts.mandatoryFailed += 1;
      else if (verdict.status === 'unknown') counts.mandatoryUnknown += 1;
      else counts.mandatoryReview += 1;
    } else {
      if (verdict.status === 'met') counts.preferredMet += 1;
      else if (verdict.status === 'not_met') counts.preferredFailed += 1;
      else if (verdict.status === 'unknown') counts.preferredUnknown += 1;
    }
  }

  let outcome: EvaluationOutcome = 'meets';
  if (counts.mandatoryFailed > 0) outcome = 'conflicts';
  else if (counts.mandatoryReview > 0) outcome = 'needs_review';
  else if (counts.mandatoryUnknown > 0) outcome = 'unknown';

  const evaluable = verdicts.filter(
    (verdict) => verdict.status === 'met' || verdict.status === 'not_met',
  );
  const met = evaluable.filter((verdict) => verdict.status === 'met').length;

  // A failed mandatory requirement removes the score entirely, so no number can
  // ever sit next to a conflict and imply the applicant is close to qualifying.
  const score =
    outcome === 'conflicts' || evaluable.length === 0
      ? null
      : Math.round((met / evaluable.length) * 100);

  const suggested = new Set<string>();
  for (const verdict of verdicts) {
    if (verdict.status === 'unknown' || verdict.status === 'needs_review') {
      for (const field of verdict.profileFields) suggested.add(field);
    }
  }

  return {
    opportunityId: opportunity.id,
    outcome,
    score,
    counts,
    verdicts,
    suggestedProfileFields: [...suggested].map(labelFor),
    evaluatedAt: now,
  };
}

export function isExpired(closesAt: Date | null, now: Date): boolean {
  return closesAt !== null && closesAt.getTime() <= now.getTime();
}
