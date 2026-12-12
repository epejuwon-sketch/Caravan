import type { EligibilityKind } from '@/server/db/schema/enums';
import type { EvaluationOutcome, VerdictStatus } from './evaluate';

export const OUTCOME_LABELS: Record<EvaluationOutcome, string> = {
  meets: 'Meets every stated requirement',
  unknown: 'More information needed',
  needs_review: 'Some requirements need a person to check',
  conflicts: 'Does not meet a stated requirement',
};

export const OUTCOME_SHORT_LABELS: Record<EvaluationOutcome, string> = {
  meets: 'Meets requirements',
  unknown: 'Information needed',
  needs_review: 'Needs review',
  conflicts: 'Not a match',
};

export const OUTCOME_VARIANTS: Record<
  EvaluationOutcome,
  'positive' | 'warning' | 'muted' | 'danger'
> = {
  meets: 'positive',
  unknown: 'warning',
  needs_review: 'warning',
  conflicts: 'danger',
};

export const VERDICT_LABELS: Record<VerdictStatus, string> = {
  met: 'Met',
  not_met: 'Not met',
  unknown: 'Unknown',
  needs_review: 'Needs review',
};

export const VERDICT_VARIANTS: Record<VerdictStatus, 'positive' | 'warning' | 'muted' | 'danger'> =
  {
    met: 'positive',
    not_met: 'danger',
    unknown: 'warning',
    needs_review: 'muted',
  };

export const ELIGIBILITY_KIND_LABELS: Record<EligibilityKind | 'applicant_types', string> = {
  applicant_type: 'Applicant type',
  applicant_types: 'Applicant type',
  geography: 'Geography',
  business_stage: 'Business stage',
  sector: 'Sector',
  applicant_age: 'Applicant age',
  education: 'Education',
  registration: 'Registration',
  organisation_age: 'Organisation age',
  operating_history: 'Operating history',
  revenue: 'Revenue',
  co_funding: 'Co-funding',
  matching_funds: 'Matching funds',
  project_requirement: 'Project requirements',
  required_document: 'Required documents',
  certification: 'Certifications',
  exclusion: 'Exclusion',
  other: 'Other requirement',
};

export const PROFILE_REGISTRATION_STATUS_LABELS = {
  registered: 'Registered',
  in_progress: 'Registration in progress',
  unregistered: 'Not registered',
  unknown: 'Not stated',
} as const;

export const PROFILE_FIELD_LABELS: Record<string, string> = {
  applicantType: 'Applicant type',
  countryCode: 'Country',
  regionCode: 'Region',
  legalStructure: 'Legal structure',
  registrationStatus: 'Registration status',
  registrationTypes: 'Registration types',
  foundedYear: 'Founding year',
  businessStage: 'Business stage',
  sectors: 'Sectors',
  teamSize: 'Team size',
  annualRevenueAmount: 'Annual revenue',
  annualRevenueCurrencyCode: 'Revenue currency',
  coFundingCapacityPercent: 'Co-funding capacity',
  educationLevel: 'Education level',
  certifications: 'Certifications',
  projectThemes: 'Project themes',
  fundingPurpose: 'Funding purpose',
  ageYears: 'Age',
};

export function profileFieldLabel(field: string): string {
  return PROFILE_FIELD_LABELS[field] ?? field;
}
