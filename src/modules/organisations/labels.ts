import type { OrganisationMemberRole, OrganisationType } from '@/server/db/schema/enums';

export const ORGANISATION_TYPE_LABELS: Record<OrganisationType, string> = {
  individual: 'Individual',
  startup: 'Startup',
  sme: 'Small or medium enterprise',
  ngo: 'NGO or nonprofit',
  hospital: 'Hospital or healthcare organisation',
  university: 'University',
  research_institute: 'Research institution',
  government: 'Government or public institution',
  foundation: 'Foundation',
  investor: 'Investor',
  cooperative: 'Cooperative',
  other: 'Other institution',
};

/** Types offered when creating an organisation, in product order. */
export const SELECTABLE_ORGANISATION_TYPES: readonly OrganisationType[] = [
  'startup',
  'sme',
  'ngo',
  'hospital',
  'university',
  'research_institute',
  'government',
  'foundation',
  'cooperative',
  'investor',
  'individual',
  'other',
];

export const ORGANISATION_ROLE_LABELS: Record<OrganisationMemberRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  reviewer: 'Reviewer',
  member: 'Member',
};

export const ORGANISATION_ROLE_DESCRIPTIONS: Record<OrganisationMemberRole, string> = {
  owner: 'Full control, including ownership transfer and billing.',
  admin: 'Manage the profile, team members and applications.',
  reviewer: 'Read applications and support review.',
  member: 'View the organisation and their own work.',
};

export function organisationTypeLabel(type: OrganisationType): string {
  return ORGANISATION_TYPE_LABELS[type];
}

export function organisationRoleLabel(role: OrganisationMemberRole): string {
  return ORGANISATION_ROLE_LABELS[role];
}
