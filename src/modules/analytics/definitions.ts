/**
 * Metric definitions shown beside every report.
 *
 * A figure without a stated source is a rumour. Each metric here names the table
 * it counts and how it is derived, so a reader can check the number against the
 * records. `privacy` describes who may see it:
 *
 * - `public`: derived only from records already public.
 * - `aggregate`: counts over other people's records, subject to the cohort
 *   threshold in `privacy.ts`.
 * - `authorised`: the viewer's own records, or records of an organisation or
 *   provider account they hold a permission for.
 */
export type MetricPrivacy = 'public' | 'aggregate' | 'authorised';

export type MetricSurface =
  'catalogue' | 'applicant' | 'organisation' | 'provider' | 'platform' | 'finance' | 'dataQuality';

export type MetricDefinition = {
  key: string;
  surface: MetricSurface;
  label: string;
  description: string;
  source: string;
  privacy: MetricPrivacy;
};

export const METRIC_DEFINITIONS: readonly MetricDefinition[] = [
  {
    key: 'published_opportunities',
    surface: 'catalogue',
    label: 'Published opportunities',
    description:
      'Records that satisfy the public visibility rule: publication status published, verification status verified, not deleted.',
    source: 'opportunities',
    privacy: 'public',
  },
  {
    key: 'published_in_range',
    surface: 'catalogue',
    label: 'Published in range',
    description:
      'Of the public records, those whose publication date falls inside the selected window.',
    source: 'opportunities.published_at',
    privacy: 'public',
  },
  {
    key: 'closing_soon',
    surface: 'catalogue',
    label: 'Closing in the next 30 days',
    description: 'Public records with a closing date between now and 30 days from now.',
    source: 'opportunities.closes_at',
    privacy: 'public',
  },
  {
    key: 'expired_published',
    surface: 'catalogue',
    label: 'Past deadline, still published',
    description:
      'Public records whose closing date has passed. Shown as a catalogue-health signal, not as an available opportunity.',
    source: 'opportunities.closes_at',
    privacy: 'public',
  },
  {
    key: 'verification_freshness',
    surface: 'catalogue',
    label: 'Verification age',
    description: 'How long ago each public record was last verified, grouped into age bands.',
    source: 'opportunities.last_verified_at',
    privacy: 'public',
  },
  {
    key: 'stated_amounts',
    surface: 'catalogue',
    label: 'Records with a stated amount',
    description:
      'Counts of public records with a fixed amount, a range, or no amount. Amounts are never summed across records or currencies.',
    source: 'opportunities.amount_fixed / amount_min / amount_max',
    privacy: 'public',
  },
  {
    key: 'applicant_applications',
    surface: 'applicant',
    label: 'Your applications by status',
    description: 'Applications where you are the applicant and no organisation owns them.',
    source: 'applications',
    privacy: 'authorised',
  },
  {
    key: 'applicant_checklist',
    surface: 'applicant',
    label: 'Preparation progress',
    description:
      'Completed checklist items over all items on your applications. A preparation measure, not a funding probability.',
    source: 'application_checklist_items',
    privacy: 'authorised',
  },
  {
    key: 'applicant_eligibility',
    surface: 'applicant',
    label: 'Eligibility evaluations',
    description:
      'Recorded eligibility evaluations for your personal applicant profile, by outcome.',
    source: 'eligibility_evaluations',
    privacy: 'authorised',
  },
  {
    key: 'org_pipeline',
    surface: 'organisation',
    label: 'Organisation application pipeline',
    description:
      'Applications owned by the organisation, by status. Requires application read access.',
    source: 'applications',
    privacy: 'authorised',
  },
  {
    key: 'org_review_workload',
    surface: 'organisation',
    label: 'Reviewer workload',
    description:
      'Active reviewer assignments and how many have been submitted, per reviewer. Requires review read access.',
    source: 'application_reviewers / application_reviews',
    privacy: 'authorised',
  },
  {
    key: 'provider_applications',
    surface: 'provider',
    label: 'Applications received',
    description:
      'Applications to programmes this provider account owns. Counts only; no applicant identity is exposed.',
    source: 'applications / opportunities.owner_organisation_id',
    privacy: 'authorised',
  },
  {
    key: 'provider_decisions',
    surface: 'provider',
    label: 'Latest decision per application',
    description:
      'The most recent provider decision for each application. An award recorded here is not a disbursement.',
    source: 'provider_decisions',
    privacy: 'authorised',
  },
  {
    key: 'platform_catalogue_health',
    surface: 'platform',
    label: 'Catalogue and source health',
    description:
      'Published records, source verification states, records awaiting review and pending ingestion leads.',
    source: 'opportunities / opportunity_sources / ingestion_candidates',
    privacy: 'aggregate',
  },
  {
    key: 'platform_people',
    surface: 'platform',
    label: 'People and organisations',
    description:
      'User, organisation and active membership counts. Small organisation-type cohorts are suppressed.',
    source: 'users / organisations / organisation_members',
    privacy: 'aggregate',
  },
  {
    key: 'platform_workflows',
    surface: 'platform',
    label: 'Workflow volume',
    description:
      'Application reviews by state, provider verifications awaiting a decision, applications by status.',
    source: 'application_reviews / provider_accounts / applications',
    privacy: 'aggregate',
  },
  {
    key: 'finance_verified',
    surface: 'finance',
    label: 'Verified payments',
    description:
      'Successful payment transactions, less reversed transactions and succeeded refunds, per currency. Payment attempts are not revenue. Owner-only.',
    source: 'payment_transactions / refunds',
    privacy: 'authorised',
  },
  {
    key: 'finance_subscriptions',
    surface: 'finance',
    label: 'Subscriptions and invoices',
    description: 'Subscription and invoice counts by status. Owner-only.',
    source: 'subscriptions / invoices',
    privacy: 'authorised',
  },
  {
    key: 'data_quality',
    surface: 'dataQuality',
    label: 'Data quality findings',
    description:
      'Counts of published records that break a catalogue rule, with examples and a link to the record.',
    source: 'opportunities / opportunity_sources / ingestion_candidates',
    privacy: 'aggregate',
  },
];

export function metricDefinitionsFor(surface: MetricSurface): MetricDefinition[] {
  return METRIC_DEFINITIONS.filter((definition) => definition.surface === surface);
}

export function metricDefinition(key: string): MetricDefinition | null {
  return METRIC_DEFINITIONS.find((definition) => definition.key === key) ?? null;
}
