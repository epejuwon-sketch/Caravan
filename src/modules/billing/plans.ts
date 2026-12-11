import { asc, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { subscriptionPlans } from '@/server/db/schema';
import type { BillingInterval, SubscriptionTier } from '@/server/db/schema/enums';

/**
 * Usage ceilings a plan carries. `null` means unlimited; a key that is absent
 * from a plan's `limits` is treated as not granted (zero), never as unlimited.
 */
export type PlanLimitKey =
  'savedOpportunities' | 'activeApplications' | 'aurielaTurnsPerMonth' | 'organisationSeats';

export type PlanLimitSet = Partial<Record<PlanLimitKey, number | null>>;

export type PlanDefinition = {
  code: string;
  tier: SubscriptionTier;
  name: string;
  description: string;
  /** Marketing bullets. Never used to decide access. */
  features: readonly string[];
  /** Entitlement keys granted while a subscription to this plan is in force. */
  entitlements: readonly string[];
  /** `null` means unlimited; a missing key means "not granted". */
  limits: PlanLimitSet;
  monthlyPriceMinor: number | null;
  yearlyPriceMinor: number | null;
  currencyCode: string | null;
  requiresOrganisation: boolean;
  isPublic: boolean;
  isActive: boolean;
  sortOrder: number;
};

/**
 * The commercial catalogue. `seedReferenceData` writes these rows; the database
 * is what the application reads, so an operator can adjust a price without a
 * code change. Prices are integer minor units (kobo) — never floats.
 *
 * This is the only place a price is written. The pricing page, the billing
 * pages, checkout and the entitlement resolver all read the same rows.
 */
export const PLAN_CATALOGUE: readonly PlanDefinition[] = [
  {
    code: 'free',
    tier: 'free',
    name: 'Free',
    description: 'Start exploring.',
    features: [
      'Search every verified opportunity',
      'Save a shortlist',
      'Track a few applications',
      'AURIELA starter questions',
    ],
    entitlements: [
      'opportunity.discovery',
      'opportunity.search.basic',
      'workspace.personal',
      'auriela.assistant',
    ],
    limits: {
      savedOpportunities: 10,
      activeApplications: 3,
      aurielaTurnsPerMonth: 20,
      organisationSeats: 1,
    },
    monthlyPriceMinor: 0,
    yearlyPriceMinor: 0,
    currencyCode: 'NGN',
    requiresOrganisation: false,
    isPublic: true,
    isActive: true,
    sortOrder: 1,
  },
  {
    code: 'starter',
    tier: 'starter',
    name: 'Starter',
    description: 'For individuals.',
    features: [
      'Everything in Free',
      'More saved opportunities and applications',
      'Deadline reminders',
      'Document library',
    ],
    entitlements: [
      'opportunity.discovery',
      'opportunity.search.basic',
      'workspace.personal',
      'auriela.assistant',
      'reminders.basic',
    ],
    limits: {
      savedOpportunities: 25,
      activeApplications: 10,
      aurielaTurnsPerMonth: 50,
      organisationSeats: 1,
    },
    monthlyPriceMinor: 350_000,
    yearlyPriceMinor: 3_500_000,
    currencyCode: 'NGN',
    requiresOrganisation: false,
    isPublic: true,
    isActive: true,
    sortOrder: 2,
  },
  {
    code: 'pro',
    tier: 'pro',
    name: 'Pro',
    description: 'Most popular.',
    features: [
      'Everything in Starter',
      'Advanced matching and filters',
      'Eligibility explanations',
      'Application organisation and insights',
    ],
    entitlements: [
      'opportunity.discovery',
      'opportunity.search.basic',
      'workspace.personal',
      'auriela.assistant',
      'reminders.advanced',
      'eligibility.explanations',
      'matching.advanced',
      'applications.insights',
    ],
    limits: {
      savedOpportunities: 100,
      activeApplications: 50,
      aurielaTurnsPerMonth: 200,
      organisationSeats: 1,
    },
    monthlyPriceMinor: 950_000,
    yearlyPriceMinor: 9_500_000,
    currencyCode: 'NGN',
    requiresOrganisation: false,
    isPublic: true,
    isActive: true,
    sortOrder: 3,
  },
  {
    code: 'business',
    tier: 'business',
    name: 'Business',
    description: 'For growing teams.',
    features: [
      'Everything in Pro',
      'Shared workspace and team seats',
      'Team roles and organisation pipeline',
      'Shared AURIELA allowance',
    ],
    entitlements: [
      'opportunity.discovery',
      'opportunity.search.basic',
      'workspace.personal',
      'auriela.assistant',
      'reminders.advanced',
      'eligibility.explanations',
      'matching.advanced',
      'applications.insights',
      'organisation.seats',
      'organisation.shared_workspace',
      'organisation.roles',
      'organisation.pipeline',
      'organisation.applications',
      'organisation.reporting',
    ],
    limits: {
      savedOpportunities: 250,
      activeApplications: 100,
      aurielaTurnsPerMonth: 500,
      organisationSeats: 5,
    },
    monthlyPriceMinor: 2_500_000,
    yearlyPriceMinor: 25_000_000,
    currencyCode: 'NGN',
    requiresOrganisation: true,
    isPublic: true,
    isActive: true,
    sortOrder: 4,
  },
  {
    code: 'enterprise',
    tier: 'enterprise',
    name: 'Enterprise',
    description: 'For established organisations.',
    features: [
      'Everything in Business',
      'Review workflow',
      'Advanced administration and reporting',
      'Audit export',
    ],
    entitlements: [
      'opportunity.discovery',
      'opportunity.search.basic',
      'workspace.personal',
      'auriela.assistant',
      'reminders.advanced',
      'eligibility.explanations',
      'matching.advanced',
      'applications.insights',
      'organisation.seats',
      'organisation.shared_workspace',
      'organisation.roles',
      'organisation.pipeline',
      'organisation.applications',
      'organisation.reporting',
      'organisation.review_workflow',
      'organisation.administration.advanced',
      'organisation.reporting.advanced',
      'audit.export',
    ],
    limits: {
      savedOpportunities: 1_000,
      activeApplications: 500,
      aurielaTurnsPerMonth: 2_000,
      organisationSeats: 20,
    },
    monthlyPriceMinor: 7_500_000,
    yearlyPriceMinor: 75_000_000,
    currencyCode: 'NGN',
    requiresOrganisation: true,
    isPublic: true,
    isActive: true,
    sortOrder: 5,
  },
  {
    code: 'institutional',
    tier: 'institutional',
    name: 'Institutional',
    description: 'For institutions.',
    features: [
      'Everything in Enterprise',
      'Institutional configuration',
      'API integration',
      'Institutional support',
    ],
    entitlements: [
      'opportunity.discovery',
      'opportunity.search.basic',
      'workspace.personal',
      'auriela.assistant',
      'reminders.advanced',
      'eligibility.explanations',
      'matching.advanced',
      'applications.insights',
      'organisation.seats',
      'organisation.shared_workspace',
      'organisation.roles',
      'organisation.pipeline',
      'organisation.applications',
      'organisation.reporting',
      'organisation.review_workflow',
      'organisation.administration.advanced',
      'organisation.reporting.advanced',
      'audit.export',
      'institution.configuration',
      'integration.api',
    ],
    limits: {
      savedOpportunities: 1_000,
      activeApplications: 1_000,
      aurielaTurnsPerMonth: 5_000,
      organisationSeats: 25,
    },
    monthlyPriceMinor: 15_000_000,
    yearlyPriceMinor: 150_000_000,
    currencyCode: 'NGN',
    requiresOrganisation: true,
    isPublic: true,
    isActive: true,
    sortOrder: 6,
  },
  {
    code: 'custom',
    tier: 'custom',
    name: 'Custom',
    description: 'Tailored agreement.',
    features: [
      'Provider portal',
      'Bespoke integration',
      'Dedicated support',
      'Negotiated allowances',
    ],
    entitlements: [
      'opportunity.discovery',
      'opportunity.search.basic',
      'workspace.personal',
      'auriela.assistant',
      'provider.portal',
      'integration.api',
      'support.dedicated',
    ],
    // Negotiated with the organisation. `null` here is "no published ceiling",
    // not "unlimited": the agreed figure is written into the subscription.
    limits: {
      savedOpportunities: null,
      activeApplications: null,
      aurielaTurnsPerMonth: null,
      organisationSeats: null,
    },
    // Quoted by staff. An unpriced plan cannot be checked out from the catalogue.
    monthlyPriceMinor: null,
    yearlyPriceMinor: null,
    currencyCode: 'NGN',
    requiresOrganisation: true,
    isPublic: true,
    isActive: true,
    sortOrder: 7,
  },
];

/** Commercial order, used to compare two plans. Higher wins. */
export function planRank(code: string): number {
  const plan = PLAN_CATALOGUE.find((entry) => entry.code === code);
  return plan ? plan.sortOrder : 0;
}

/**
 * What a year on this plan saves against twelve monthly payments, in minor
 * units. Null when either price is unpublished (Custom is quoted).
 */
export function annualSavingMinor(plan: {
  monthlyPriceMinor: number | null;
  yearlyPriceMinor: number | null;
}): number | null {
  if (plan.monthlyPriceMinor === null || plan.yearlyPriceMinor === null) return null;
  return plan.monthlyPriceMinor * 12 - plan.yearlyPriceMinor;
}

export type PlanRow = typeof subscriptionPlans.$inferSelect;

export type PlanPrice = { amountMinor: number; currencyCode: string };

/** The price for one interval, or null when the plan does not publish one. */
export function priceForInterval(plan: PlanRow, interval: BillingInterval): PlanPrice | null {
  const amountMinor = interval === 'year' ? plan.yearlyPriceMinor : plan.monthlyPriceMinor;
  if (amountMinor === null || !plan.currencyCode) return null;
  return { amountMinor, currencyCode: plan.currencyCode };
}

export async function listPublicPlans(db: AppDatabase): Promise<PlanRow[]> {
  return db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.isPublic, true))
    .orderBy(asc(subscriptionPlans.sortOrder));
}

export async function getPlanByCode(db: AppDatabase, code: string): Promise<PlanRow | null> {
  const [row] = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, code))
    .limit(1);
  return row ?? null;
}

export async function getPlanById(db: AppDatabase, id: string): Promise<PlanRow | null> {
  const [row] = await db
    .select()
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.id, id))
    .limit(1);
  return row ?? null;
}

/** Entitlements a plan grants. The catalogue row is a promise, not a purchase. */
export function planEntitlements(plan: PlanRow): string[] {
  return Array.isArray(plan.entitlements) ? plan.entitlements : [];
}
