import type { SubscriptionTier } from '@/server/db/schema/enums';

export type PlanDefinition = {
  code: string;
  tier: SubscriptionTier;
  name: string;
  description: string;
  /** Entitlement keys the plan is intended to grant once billing is built. */
  entitlements: readonly string[];
  /** No plan is purchasable in this milestone. */
  purchasable: false;
};

/**
 * Commercial architecture only. Billing providers, prices and entitlement
 * enforcement arrive in milestone 11; nothing here charges or grants anything.
 */
export const PLAN_CATALOGUE: readonly PlanDefinition[] = [
  {
    code: 'free',
    tier: 'free',
    name: 'Free',
    description: 'Public opportunity discovery and a personal workspace.',
    entitlements: ['opportunity.discovery', 'saved_opportunities.limited'],
    purchasable: false,
  },
  {
    code: 'starter',
    tier: 'starter',
    name: 'Starter',
    description: 'For individuals actively preparing applications.',
    entitlements: ['opportunity.discovery', 'saved_opportunities.unlimited', 'reminders.basic'],
    purchasable: false,
  },
  {
    code: 'pro',
    tier: 'pro',
    name: 'Pro',
    description: 'For frequent applicants who need richer tracking and reminders.',
    entitlements: [
      'opportunity.discovery',
      'saved_opportunities.unlimited',
      'reminders.advanced',
      'auriela.assistant',
    ],
    purchasable: false,
  },
  {
    code: 'business',
    tier: 'business',
    name: 'Business',
    description: 'For SMEs and startups coordinating applications as a team.',
    entitlements: [
      'organisation.seats',
      'organisation.applications',
      'organisation.reporting',
      'auriela.assistant',
    ],
    purchasable: false,
  },
  {
    code: 'enterprise',
    tier: 'enterprise',
    name: 'Enterprise',
    description: 'For large organisations with review workflows and reporting needs.',
    entitlements: [
      'organisation.seats',
      'organisation.review_workflow',
      'organisation.reporting.advanced',
      'audit.export',
    ],
    purchasable: false,
  },
  {
    code: 'institutional',
    tier: 'institutional',
    name: 'Institutional',
    description: 'For universities, hospitals and public institutions.',
    entitlements: ['organisation.seats', 'organisation.review_workflow', 'integration.api'],
    purchasable: false,
  },
  {
    code: 'custom',
    tier: 'custom',
    name: 'Custom',
    description: 'For funding providers and partners with bespoke requirements.',
    entitlements: ['provider.portal', 'integration.api', 'support.dedicated'],
    purchasable: false,
  },
];
