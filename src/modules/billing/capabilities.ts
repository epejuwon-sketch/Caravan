import type { PlanLimitKey, PlanLimitSet } from './plans';

/**
 * The comparison table on the pricing page, derived from the catalogue rather
 * than written out by hand. A row is either a capability (granted by an
 * entitlement key) or an allowance (a numeric ceiling), so the table cannot
 * drift from what the server enforces.
 */
export type ComparisonRow =
  | { kind: 'capability'; label: string; entitlement: string }
  | { kind: 'allowance'; label: string; limit: PlanLimitKey; unit?: string };

export const COMPARISON_ROWS: readonly ComparisonRow[] = [
  {
    kind: 'capability',
    label: 'Public opportunity catalogue',
    entitlement: 'opportunity.discovery',
  },
  { kind: 'capability', label: 'Search and filters', entitlement: 'opportunity.search.basic' },
  { kind: 'capability', label: 'Personal workspace', entitlement: 'workspace.personal' },
  { kind: 'allowance', label: 'Saved opportunities', limit: 'savedOpportunities' },
  { kind: 'allowance', label: 'Active applications', limit: 'activeApplications' },
  { kind: 'allowance', label: 'AURIELA turns per month', limit: 'aurielaTurnsPerMonth' },
  { kind: 'allowance', label: 'Team seats', limit: 'organisationSeats' },
  { kind: 'capability', label: 'Advanced matching and filters', entitlement: 'matching.advanced' },
  {
    kind: 'capability',
    label: 'Application organisation and insights',
    entitlement: 'applications.insights',
  },
  { kind: 'capability', label: 'Shared workspace', entitlement: 'organisation.shared_workspace' },
  {
    kind: 'capability',
    label: 'Team roles and organisation pipeline',
    entitlement: 'organisation.roles',
  },
  { kind: 'capability', label: 'Review workflow', entitlement: 'organisation.review_workflow' },
  {
    kind: 'capability',
    label: 'Advanced administration and reporting',
    entitlement: 'organisation.administration.advanced',
  },
  { kind: 'capability', label: 'Audit export', entitlement: 'audit.export' },
  {
    kind: 'capability',
    label: 'Institutional configuration',
    entitlement: 'institution.configuration',
  },
  { kind: 'capability', label: 'API integration', entitlement: 'integration.api' },
];

export type ComparablePlan = {
  code: string;
  name: string;
  entitlements: readonly string[];
  limits: PlanLimitSet;
};

/** What one plan shows in one comparison row: a tick, a dash, or a figure. */
export function comparisonValue(
  plan: ComparablePlan,
  row: ComparisonRow,
): { kind: 'yes' } | { kind: 'no' } | { kind: 'amount'; value: number | null } {
  if (row.kind === 'capability') {
    return plan.entitlements.includes(row.entitlement) ? { kind: 'yes' } : { kind: 'no' };
  }
  const value = plan.limits[row.limit];
  if (value === undefined) return { kind: 'no' };
  return { kind: 'amount', value };
}
