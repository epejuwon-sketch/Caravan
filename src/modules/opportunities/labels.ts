import type { ApplicantType, FundingType, GeographicScope } from '@/server/db/schema/enums';

export const FUNDING_TYPE_LABELS: Record<FundingType, string> = {
  grant: 'Grant',
  loan: 'Loan',
  equity: 'Equity funding',
  prize: 'Prize or competition',
  procurement: 'Procurement',
  scholarship: 'Scholarship',
  fellowship: 'Fellowship',
  accelerator: 'Accelerator or incubator',
  research: 'Research funding',
  guarantee: 'Guarantee',
  subsidy: 'Subsidy',
  other: 'Other funding',
};

export const APPLICANT_TYPE_LABELS: Record<ApplicantType, string> = {
  individual: 'Individuals',
  startup: 'Startups',
  sme: 'SMEs',
  ngo: 'NGOs and nonprofits',
  hospital: 'Hospitals and healthcare',
  university: 'Universities',
  research_institute: 'Research institutions',
  government: 'Government and public institutions',
  cooperative: 'Cooperatives',
  other: 'Other applicants',
};

export const GEOGRAPHIC_SCOPE_LABELS: Record<GeographicScope, string> = {
  global: 'Global',
  regional: 'Regional',
  national: 'National',
  subnational: 'Subnational',
};

export function fundingTypeLabel(type: FundingType): string {
  return FUNDING_TYPE_LABELS[type];
}

export function applicantTypeLabel(type: ApplicantType): string {
  return APPLICANT_TYPE_LABELS[type];
}
