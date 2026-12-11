import { asc, eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { subscriptionPlans } from '@/server/db/schema';
import type { BillingInterval, SubscriptionTier } from '@/server/db/schema/enums';

export type PlanLimitKey = 'savedOpportunities' | 'organisationMembers' | 'aurielaMessagesPerMonth';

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
 */
export const PLAN_CATALOGUE: readonly PlanDefinition[] = [
  {
    code: 'free',
    tier: 'free',
    name: 'Free',
    description: 'Public opportunity discovery and a personal workspace.',
    features: ['Search every verified opportunity', 'Save a shortlist', 'Application workspace'],
    entitlements: ['opportunity.discovery', 'workspace.applications'],
    limits: { savedOpportunities: 10, organisationMembers: 0, aurielaMessagesPerMonth: 5 },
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
    description: 'For individuals actively preparing applications.',
    features: ['Unlimited saved opportunities', 'Deadline reminders', 'Document library'],
    entitlements: [
      'opportunity.discovery',
      'workspace.applications',
      'saved_opportunities.unlimited',
      'reminders.basic',
    ],
    limits: { savedOpportunities: null, organisationMembers: 1, aurielaMessagesPerMonth: 25 },
    monthlyPriceMinor: 250_000,
    yearlyPriceMinor: 2_500_000,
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
    description: 'For frequent applicants who need richer tracking and reminders.',
    features: [
      'Everything in Starter',
      'Advanced reminders',
      'AURIELA funding assistant',
      'Eligibility explanations',
    ],
    entitlements: [
      'opportunity.discovery',
      'workspace.applications',
      'saved_opportunities.unlimited',
      'reminders.advanced',
      'auriela.assistant',
      'eligibility.explanations',
    ],
    limits: { savedOpportunities: null, organisationMembers: 1, aurielaMessagesPerMonth: 150 },
    monthlyPriceMinor: 750_000,
    yearlyPriceMinor: 7_500_000,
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
    description: 'For SMEs and startups coordinating applications as a team.',
    features: ['Team seats', 'Shared applications', 'Organisation reporting'],
    entitlements: [
      'opportunity.discovery',
      'workspace.applications',
      'saved_opportunities.unlimited',
      'auriela.assistant',
      'organisation.seats',
      'organisation.applications',
      'organisation.reporting',
    ],
    limits: { savedOpportunities: null, organisationMembers: 10, aurielaMessagesPerMonth: 500 },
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
    description: 'For large organisations with review workflows and reporting needs.',
    features: ['Everything in Business', 'Review workflow', 'Advanced reporting', 'Audit export'],
    entitlements: [
      'opportunity.discovery',
      'workspace.applications',
      'saved_opportunities.unlimited',
      'auriela.assistant',
      'organisation.seats',
      'organisation.applications',
      'organisation.review_workflow',
      'organisation.reporting.advanced',
      'audit.export',
    ],
    limits: { savedOpportunities: null, organisationMembers: 50, aurielaMessagesPerMonth: 2_000 },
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
    description: 'For universities, hospitals and public institutions.',
    features: ['Everything in Enterprise', 'API integration', 'Institutional support'],
    entitlements: [
      'opportunity.discovery',
      'workspace.applications',
      'saved_opportunities.unlimited',
      'auriela.assistant',
      'organisation.seats',
      'organisation.applications',
      'organisation.review_workflow',
      'organisation.reporting.advanced',
      'audit.export',
      'integration.api',
    ],
    limits: { savedOpportunities: null, organisationMembers: 200, aurielaMessagesPerMonth: 10_000 },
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
    description: 'For funding providers and partners with bespoke requirements.',
    features: ['Provider portal', 'Bespoke integration', 'Dedicated support'],
    entitlements: [
      'opportunity.discovery',
      'provider.portal',
      'integration.api',
      'support.dedicated',
    ],
    limits: { savedOpportunities: null, organisationMembers: null, aurielaMessagesPerMonth: null },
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
