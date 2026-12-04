import type { BillingInterval, PlanCategory } from "@/modules/database/schema";

import type { EntitlementKey } from "../entitlements/catalog";

/**
 * The six proposed plans.
 *
 * Every figure here is a **proposal**. Seeding writes prices in `draft`, plans
 * other than Free in `draft`, and nothing is offered until a named person
 * approves a price and activates it. The numbers come from
 * `docs/product/PRICING_STRATEGY.md` and are not approved commercial policy.
 */

export interface ProposedEntitlement {
  readonly key: EntitlementKey;
  readonly enabled: boolean;
  readonly limit: number | null;
}

export interface ProposedPrice {
  readonly currencyCode: string;
  readonly interval: BillingInterval;
  readonly amountMinor: number;
  readonly marketCode: string;
  readonly notes: string;
}

export interface ProposedPlan {
  readonly slug: string;
  readonly category: PlanCategory;
  readonly tierRank: number;
  readonly name: string;
  readonly publicDescription: string;
  readonly internalDescription: string;
  readonly seatsIncluded: number;
  readonly trialDays: number | null;
  readonly planStatus: "draft" | "active";
  readonly entitlements: readonly ProposedEntitlement[];
  readonly prices: readonly ProposedPrice[];
}

function limits(
  entries: ReadonlyArray<[EntitlementKey, number | null]>,
  booleans: readonly EntitlementKey[] = [],
): ProposedEntitlement[] {
  return [
    ...entries.map(([key, limit]) => ({ key, enabled: true, limit })),
    ...booleans.map((key) => ({ key, enabled: true, limit: null })),
  ];
}

const PROPOSAL_NOTE =
  "Proposed price from docs/product/PRICING_STRATEGY.md. Not approved, not offered.";

export const PROPOSED_PLANS: readonly ProposedPlan[] = [
  {
    slug: "free",
    category: "individual",
    tierRank: 0,
    name: "Free",
    publicDescription:
      "The verified funding catalogue, a basic applicant profile and one application workspace. Free for as long as CARAVAN exists.",
    internalDescription:
      "Baseline plan. No price row and no subscription required; every signed-in account is evaluated against it when nothing else is live.",
    seatsIncluded: 1,
    trialDays: null,
    planStatus: "active",
    entitlements: limits(
      [
        ["applications.active", 1],
        ["readiness.assessments", 3],
        ["organisations.active", 0],
        ["organisation.seats", 1],
      ],
      ["catalogue.access"],
    ),
    prices: [],
  },
  {
    slug: "starter",
    category: "individual",
    tierRank: 1,
    name: "Starter",
    publicDescription:
      "More application workspaces, more readiness assessments and award tracking for an individual applicant.",
    internalDescription:
      "Entry paid tier for individuals and micro-businesses. Proposal: NGN 7,500 / USD 6 per month.",
    seatsIncluded: 1,
    trialDays: null,
    planStatus: "draft",
    entitlements: limits(
      [
        ["applications.active", 3],
        ["readiness.assessments", 15],
        ["organisations.active", 0],
        ["organisation.seats", 1],
      ],
      ["catalogue.access", "applications.funding_tracking"],
    ),
    prices: [
      {
        currencyCode: "NGN",
        interval: "monthly",
        amountMinor: 750_000,
        marketCode: "NG",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "NGN",
        interval: "annual",
        amountMinor: 7_500_000,
        marketCode: "NG",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "USD",
        interval: "monthly",
        amountMinor: 600,
        marketCode: "INT",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "USD",
        interval: "annual",
        amountMinor: 6_000,
        marketCode: "INT",
        notes: PROPOSAL_NOTE,
      },
    ],
  },
  {
    slug: "pro",
    category: "individual",
    tierRank: 2,
    name: "Pro",
    publicDescription:
      "Advanced preparation for active applicants: more workspaces, more assessments, award tracking and one organisation.",
    internalDescription:
      "Proposal: NGN 15,000 / USD 19 per month. Adds one organisation and two seats.",
    seatsIncluded: 2,
    trialDays: null,
    planStatus: "draft",
    entitlements: limits(
      [
        ["applications.active", 10],
        ["readiness.assessments", 50],
        ["organisations.active", 1],
        ["organisation.seats", 2],
      ],
      ["catalogue.access", "applications.funding_tracking"],
    ),
    prices: [
      {
        currencyCode: "NGN",
        interval: "monthly",
        amountMinor: 1_500_000,
        marketCode: "NG",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "NGN",
        interval: "annual",
        amountMinor: 15_000_000,
        marketCode: "NG",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "USD",
        interval: "monthly",
        amountMinor: 1_900,
        marketCode: "INT",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "USD",
        interval: "annual",
        amountMinor: 19_000,
        marketCode: "INT",
        notes: PROPOSAL_NOTE,
      },
    ],
  },
  {
    slug: "business",
    category: "business",
    tierRank: 3,
    name: "Business",
    publicDescription:
      "For SMEs and NGOs: team collaboration, organisation-owned applications, more seats and organisation administration.",
    internalDescription:
      "Proposal: NGN 39,000 / USD 49 per month. Five seats, three organisations, team workflows.",
    seatsIncluded: 5,
    trialDays: null,
    planStatus: "draft",
    entitlements: limits(
      [
        ["applications.active", null],
        ["readiness.assessments", null],
        ["organisations.active", 3],
        ["organisation.seats", 5],
      ],
      [
        "catalogue.access",
        "applications.funding_tracking",
        "applications.team_collaboration",
        "organisation.administration",
      ],
    ),
    prices: [
      {
        currencyCode: "NGN",
        interval: "monthly",
        amountMinor: 3_900_000,
        marketCode: "NG",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "NGN",
        interval: "annual",
        amountMinor: 39_000_000,
        marketCode: "NG",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "USD",
        interval: "monthly",
        amountMinor: 4_900,
        marketCode: "INT",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "USD",
        interval: "annual",
        amountMinor: 49_000,
        marketCode: "INT",
        notes: PROPOSAL_NOTE,
      },
    ],
  },
  {
    slug: "enterprise",
    category: "business",
    tierRank: 4,
    name: "Enterprise",
    publicDescription:
      "Larger teams with more seats, more organisations and organisation administration. Reporting and exports are positioned here but are not built.",
    internalDescription:
      "Proposal: NGN 79,000 / USD 99 per month. Twenty seats, ten organisations.",
    seatsIncluded: 20,
    trialDays: null,
    planStatus: "draft",
    entitlements: limits(
      [
        ["applications.active", null],
        ["readiness.assessments", null],
        ["organisations.active", 10],
        ["organisation.seats", 20],
      ],
      [
        "catalogue.access",
        "applications.funding_tracking",
        "applications.team_collaboration",
        "organisation.administration",
      ],
    ),
    prices: [
      {
        currencyCode: "NGN",
        interval: "monthly",
        amountMinor: 7_900_000,
        marketCode: "NG",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "NGN",
        interval: "annual",
        amountMinor: 79_000_000,
        marketCode: "NG",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "USD",
        interval: "monthly",
        amountMinor: 9_900,
        marketCode: "INT",
        notes: PROPOSAL_NOTE,
      },
      {
        currencyCode: "USD",
        interval: "annual",
        amountMinor: 99_000,
        marketCode: "INT",
        notes: PROPOSAL_NOTE,
      },
    ],
  },
  {
    slug: "institutional",
    category: "institution",
    tierRank: 5,
    name: "Institutional",
    publicDescription:
      "Universities, hospitals, agencies and research institutions. Priced by contract above a published floor; annual invoicing by agreement.",
    internalDescription:
      "Proposal: from NGN 199,000 / USD 249 per month, contracted annually. The seeded figure is a floor for negotiation, not a published offer.",
    seatsIncluded: 25,
    trialDays: null,
    planStatus: "draft",
    entitlements: limits(
      [
        ["applications.active", null],
        ["readiness.assessments", null],
        ["organisations.active", null],
        ["organisation.seats", null],
      ],
      [
        "catalogue.access",
        "applications.funding_tracking",
        "applications.team_collaboration",
        "organisation.administration",
      ],
    ),
    prices: [
      {
        currencyCode: "NGN",
        interval: "monthly",
        amountMinor: 19_900_000,
        marketCode: "NG",
        notes: "Proposed floor for a negotiated annual contract. Not a published offer.",
      },
      {
        currencyCode: "USD",
        interval: "monthly",
        amountMinor: 24_900,
        marketCode: "INT",
        notes: "Proposed floor for a negotiated annual contract. Not a published offer.",
      },
    ],
  },
];
