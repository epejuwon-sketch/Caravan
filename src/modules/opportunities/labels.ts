import type {
  ApplicantType,
  BusinessStage,
  DataConfidence,
  EligibilityKind,
  FundingCertainty,
  FundingModel,
  FundingType,
  GeographicScope,
  PublicationStatus,
  VerificationStatus,
} from '@/server/db/schema/enums';

/**
 * Display vocabulary for every closed enum. The database remains the source of
 * truth; this module only maps codes to the words people read.
 */

export const FUNDING_TYPE_LABELS: Record<FundingType, string> = {
  grant: 'Grant',
  loan: 'Loan',
  equity: 'Equity investment',
  venture_capital: 'Venture capital',
  angel_investment: 'Angel investment',
  prize: 'Prize or competition',
  procurement: 'Procurement (general)',
  government_procurement: 'Government procurement',
  corporate_procurement: 'Corporate procurement',
  scholarship: 'Scholarship',
  fellowship: 'Fellowship',
  accelerator: 'Accelerator or incubator',
  research: 'Research funding',
  guarantee: 'Guarantee',
  subsidy: 'Subsidy',
  technical_assistance: 'Technical assistance',
  other: 'Other funding',
};

export const FUNDING_TYPE_DESCRIPTIONS: Record<FundingType, string> = {
  grant: 'Non-repayable funding for a defined project or purpose.',
  loan: 'Repayable funding with agreed interest and repayment terms.',
  equity: 'Investment in exchange for an ownership stake.',
  venture_capital: 'Professional equity investment in high-growth companies.',
  angel_investment: 'Equity investment by individual or syndicate investors.',
  prize: 'Award or competition with a cash or in-kind prize.',
  procurement: 'A procurement opportunity with no specific sector stated.',
  government_procurement: 'Public-sector contract or tender opportunity.',
  corporate_procurement: 'Private-sector contract or supplier opportunity.',
  scholarship: 'Funding for study, tuition or living costs.',
  fellowship: 'Stipend and support for a defined period of work or study.',
  accelerator: 'Structured programme with funding, mentorship and support.',
  research: 'Funding for research activity, usually tied to a call.',
  guarantee: 'A guarantee that shares or covers lending risk.',
  subsidy: 'Cost reduction or reimbursement for a defined activity.',
  technical_assistance: 'Advisory, capacity or in-kind support.',
  other: 'A funding programme that does not fit the other categories.',
};

/** Types that new records should use; the legacy general code is retained. */
export const SELECTABLE_FUNDING_TYPES: readonly FundingType[] = (
  Object.keys(FUNDING_TYPE_LABELS) as FundingType[]
).filter((type) => type !== 'procurement');

export const FUNDING_MODEL_LABELS: Record<FundingModel, string> = {
  non_repayable_grant: 'Non-repayable grant',
  repayable_loan: 'Repayable loan',
  equity_investment: 'Equity investment',
  guarantee: 'Guarantee',
  prize_award: 'Prize award',
  subsidy_reimbursement: 'Subsidy or reimbursement',
  in_kind_support: 'In-kind support',
  mixed: 'Mixed',
  other: 'Other',
};

export const FUNDING_CERTAINTY_LABELS: Record<FundingCertainty, string> = {
  unknown: 'Not stated',
  estimated: 'Estimated',
  confirmed: 'Confirmed',
};

export const DATA_CONFIDENCE_LABELS: Record<DataConfidence, string> = {
  unknown: 'Not assessed',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

export const APPLICANT_TYPE_LABELS: Record<ApplicantType, string> = {
  individual: 'Individuals',
  student: 'Students',
  researcher: 'Researchers',
  entrepreneur: 'Entrepreneurs',
  startup: 'Startups',
  sme: 'SMEs',
  large_business: 'Large businesses',
  ngo: 'NGOs',
  nonprofit: 'Nonprofits',
  hospital: 'Hospitals and healthcare',
  university: 'Universities',
  research_institute: 'Research institutions',
  government: 'Government and public institutions',
  cooperative: 'Cooperatives',
  other: 'Other applicants',
};

export const BUSINESS_STAGE_LABELS: Record<BusinessStage, string> = {
  idea: 'Idea stage',
  pre_seed: 'Pre-seed',
  seed: 'Seed',
  early_growth: 'Early growth',
  growth: 'Growth',
  established: 'Established',
};

export const GEOGRAPHIC_SCOPE_LABELS: Record<GeographicScope, string> = {
  global: 'Global',
  regional: 'Regional',
  national: 'National',
  subnational: 'Subnational',
};

export const ELIGIBILITY_KIND_LABELS: Record<EligibilityKind, string> = {
  applicant_type: 'Applicant type',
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
  project_requirement: 'Project requirement',
  required_document: 'Required document',
  certification: 'Certification',
  exclusion: 'Exclusion',
  other: 'Other requirement',
};

export const PUBLICATION_STATUS_LABELS: Record<PublicationStatus, string> = {
  draft: 'Draft',
  in_review: 'In review',
  published: 'Published',
  rejected: 'Rejected',
  expired: 'Expired',
  withdrawn: 'Withdrawn',
  archived: 'Archived',
};

export const VERIFICATION_STATUS_LABELS: Record<VerificationStatus, string> = {
  unverified: 'Unverified',
  pending_review: 'Verification pending',
  verified: 'Verified',
  stale: 'Needs re-verification',
  rejected: 'Rejected',
};

export function fundingTypeLabel(type: FundingType): string {
  return FUNDING_TYPE_LABELS[type];
}

export function applicantTypeLabel(type: ApplicantType): string {
  return APPLICANT_TYPE_LABELS[type];
}

export function publicationStatusLabel(status: PublicationStatus): string {
  return PUBLICATION_STATUS_LABELS[status];
}

export function eligibilityKindLabel(kind: EligibilityKind): string {
  return ELIGIBILITY_KIND_LABELS[kind];
}
