import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import {
  decideEntitlement,
  getEffectiveEntitlements,
  type EffectiveEntitlements,
} from './entitlements';
import { PLAN_CATALOGUE } from './plans';

/**
 * Capability coverage.
 *
 * The pricing page advertises capabilities; this table states, for each one,
 * where the server enforces it and whether the surface behind it actually
 * exists. It is the single place to answer "is this gated?" and "is this real?",
 * so a reviewer can compare the marketing table with the code without reading
 * every module.
 *
 * `enforcedAt` names the module or route that makes the decision. `operational`
 * is false when the capability is sold but has no working surface yet — such a
 * row must be treated as a promise, not a feature, and must not be described as
 * available.
 */
export type CapabilityCoverage = {
  entitlement: string;
  label: string;
  /** Lowest catalogue plan that grants it; null when no plan does. */
  requiredPlan: string | null;
  /** Where the server enforces it. Empty means no gate exists yet. */
  enforcedAt: readonly string[];
  /** True only when a real, working surface honours the capability. */
  operational: boolean;
  notes: string;
};

/** The lowest plan (by commercial order) that grants an entitlement. */
export function lowestPlanGranting(entitlement: string): string | null {
  const granting = PLAN_CATALOGUE.filter((plan) => plan.entitlements.includes(entitlement)).sort(
    (a, b) => a.sortOrder - b.sortOrder,
  );
  return granting[0]?.code ?? null;
}

export const CAPABILITY_COVERAGE: readonly CapabilityCoverage[] = [
  {
    entitlement: 'opportunity.discovery',
    label: 'Public opportunity catalogue',
    requiredPlan: 'free',
    enforcedAt: ['src/modules/opportunities (public visibility rule)'],
    operational: true,
    notes: 'Free for everyone, including signed-out visitors. Never paywalled.',
  },
  {
    entitlement: 'opportunity.search.basic',
    label: 'Search and filters',
    requiredPlan: 'free',
    enforcedAt: ['src/app/opportunities (query building)'],
    operational: true,
    notes: 'Free. The entitlement records that every plan includes it.',
  },
  {
    entitlement: 'workspace.personal',
    label: 'Personal workspace',
    requiredPlan: 'free',
    enforcedAt: ['src/modules/workspace'],
    operational: true,
    notes: 'Free. Volume is bounded by the saved-opportunity and application allowances.',
  },
  {
    entitlement: 'auriela.assistant',
    label: 'AURIELA assistant',
    requiredPlan: 'free',
    enforcedAt: ['src/modules/auriela/chat.ts (allowance, not entitlement)'],
    operational: true,
    notes:
      'Turns are metered against aurielaTurnsPerMonth. No provider is configured in this build, so the assistant reports that rather than answering.',
  },
  {
    entitlement: 'reminders.basic',
    label: 'Deadline reminders',
    requiredPlan: 'starter',
    enforcedAt: ['src/modules/workspace/reminders.ts'],
    operational: true,
    notes: 'In-app only. There is no email or push sender.',
  },
  {
    entitlement: 'reminders.advanced',
    label: 'Advanced reminders',
    requiredPlan: 'pro',
    enforcedAt: [],
    operational: false,
    notes:
      'Advertised on Pro and above but there is no advanced reminder surface: every plan gets the same in-app reminder. Not gated because there is nothing extra to gate.',
  },
  {
    entitlement: 'eligibility.explanations',
    label: 'Eligibility explanations',
    requiredPlan: 'pro',
    enforcedAt: [],
    operational: true,
    notes:
      'The explainable match result is computed for every signed-in user by src/modules/eligibility. Not gated, because withholding the explanation would make the free experience misleading rather than limited.',
  },
  {
    entitlement: 'matching.advanced',
    label: 'Advanced matching and filters',
    requiredPlan: 'pro',
    enforcedAt: [],
    operational: false,
    notes:
      'No separate advanced matcher exists; /matches returns the same ranked result on every plan. Advertised on Pro and above only.',
  },
  {
    entitlement: 'applications.insights',
    label: 'Application organisation and insights',
    requiredPlan: 'pro',
    enforcedAt: [],
    operational: true,
    notes:
      'Application checklists, outcomes and the personal pipeline are available to every plan, bounded by the active-application allowance. Not gated.',
  },
  {
    entitlement: 'organisation.seats',
    label: 'Organisation seats',
    requiredPlan: 'business',
    enforcedAt: ['src/modules/organisations/service.ts (inviteMember, under a row lock)'],
    operational: true,
    notes: 'Enforced as the organisationSeats allowance, not as a boolean.',
  },
  {
    entitlement: 'organisation.shared_workspace',
    label: 'Shared workspace',
    requiredPlan: 'business',
    enforcedAt: [],
    operational: true,
    notes:
      'An organisation workspace exists for every organisation; the paid differentiator is seats. Not gated as a boolean.',
  },
  {
    entitlement: 'organisation.roles',
    label: 'Team roles',
    requiredPlan: 'business',
    enforcedAt: [],
    operational: true,
    notes: 'Roles exist on every organisation. Seat count is the paid limit.',
  },
  {
    entitlement: 'organisation.pipeline',
    label: 'Organisation application pipeline',
    requiredPlan: 'business',
    enforcedAt: [],
    operational: true,
    notes:
      'Available to organisation members with application read access; bounded by the shared allowance.',
  },
  {
    entitlement: 'organisation.applications',
    label: 'Organisation applications',
    requiredPlan: 'business',
    enforcedAt: [],
    operational: true,
    notes:
      'Same surface as the pipeline; the paid limit is the shared active-application allowance.',
  },
  {
    entitlement: 'organisation.reporting',
    label: 'Organisation reporting',
    requiredPlan: 'business',
    enforcedAt: ['src/app/analytics/export/[report]/route.ts (organisation scope)'],
    operational: true,
    notes:
      'Reading the analytics page is free to members; the bulk CSV export requires this capability on Business and above.',
  },
  {
    entitlement: 'organisation.reporting.advanced',
    label: 'Advanced organisation reporting',
    requiredPlan: 'enterprise',
    enforcedAt: [],
    operational: false,
    notes: 'No advanced reporting surface exists beyond the standard organisation report.',
  },
  {
    entitlement: 'organisation.review_workflow',
    label: 'Review workflow',
    requiredPlan: 'enterprise',
    enforcedAt: [],
    operational: true,
    notes: 'Internal reviews run on every organisation; they are bounded by seats.',
  },
  {
    entitlement: 'organisation.administration.advanced',
    label: 'Advanced administration',
    requiredPlan: 'enterprise',
    enforcedAt: [],
    operational: false,
    notes: 'No administration surface is withheld from smaller plans today.',
  },
  {
    entitlement: 'audit.export',
    label: 'Audit and security report export',
    requiredPlan: 'enterprise',
    enforcedAt: ['src/app/organisations/[slug]/security/export/route.ts'],
    operational: true,
    notes:
      'Viewing the organisation security console stays free to members; the downloadable report requires this capability.',
  },
  {
    entitlement: 'institution.configuration',
    label: 'Institutional configuration',
    requiredPlan: 'institutional',
    enforcedAt: [],
    operational: false,
    notes:
      'Advertised on Institutional. There is no institutional configuration surface; the /institutions page explains the offering and nothing is gated by this key.',
  },
  {
    entitlement: 'integration.api',
    label: 'API integration',
    requiredPlan: 'institutional',
    enforcedAt: [],
    operational: true,
    notes:
      'The scoped integration API exists (/api/v1) and is governed by integration clients and scopes, not by plan. Gating it by plan would require a product decision this milestone does not make.',
  },
  {
    entitlement: 'provider.portal',
    label: 'Funding provider portal',
    requiredPlan: 'custom',
    enforcedAt: [],
    operational: true,
    notes:
      'The provider portal is governed by provider verification, not by a plan. Only Custom lists this key, and it is not enforced: a verified provider on any plan keeps access.',
  },
  {
    entitlement: 'support.dedicated',
    label: 'Dedicated support',
    requiredPlan: 'custom',
    enforcedAt: [],
    operational: false,
    notes:
      'A commercial commitment recorded in the agreement. There is no support system in the product.',
  },
];

export function coverageFor(entitlement: string): CapabilityCoverage | undefined {
  return CAPABILITY_COVERAGE.find((row) => row.entitlement === entitlement);
}

/** Capabilities that are advertised but have no working surface. */
export function advertisedButNotOperational(): CapabilityCoverage[] {
  return CAPABILITY_COVERAGE.filter((row) => !row.operational);
}

/**
 * The labels of a plan's entitlements that are advertised but not yet
 * available, for the customer-facing catalogues. Derived from the coverage map
 * so a price list cannot quietly promise something nobody has built.
 */
export function plannedCapabilityLabels(entitlements: readonly string[]): string[] {
  return entitlements
    .map((entitlement) => coverageFor(entitlement))
    .filter((row): row is CapabilityCoverage => row !== undefined && !row.operational)
    .map((row) => row.label);
}

export class EntitlementRequiredError extends Error {
  constructor(
    readonly entitlement: string,
    readonly planCode: string,
    readonly upgradeTo: string | null,
  ) {
    super(`This feature requires the ${entitlement} capability.`);
    this.name = 'EntitlementRequiredError';
  }
}

/**
 * Server-side gate for one organisation capability.
 *
 * Call this inside the route or service that performs the action, before any
 * work and before any response body is produced. Throws rather than returning a
 * boolean so a caller cannot forget to handle the refusal.
 */
export async function requireOrganisationEntitlement(
  db: AppDatabase,
  input: {
    actor: Actor;
    organisationId: string;
    entitlement: string;
    now?: Date;
  },
): Promise<EffectiveEntitlements> {
  const effective = await getEffectiveEntitlements(db, {
    organisationId: input.organisationId,
    now: input.now,
  });
  const decision = decideEntitlement(effective, input.entitlement);
  if (!decision.allowed) {
    throw new EntitlementRequiredError(input.entitlement, decision.planCode, decision.upgradeTo);
  }
  return effective;
}
