import type { UsageFeatureKey } from "@/modules/database/schema";

/**
 * The single catalogue of things a plan can include.
 *
 * A feature key is only listed here if the platform can say honestly what it
 * means. `capability` separates features that exist and are enforced from
 * features that are positioned on the pricing page but not built yet; a
 * `planned` feature can be attached to a plan version, but evaluation always
 * reports it as unavailable, so it can never be sold as working.
 *
 * `usageFeature` links a limit to the records that count against it. A limit
 * without a counting rule would be a number nobody can check.
 */
export type EntitlementKey =
  | "catalogue.access"
  | "applications.active"
  | "readiness.assessments"
  | "organisations.active"
  | "organisation.seats"
  | "applications.team_collaboration"
  | "applications.funding_tracking"
  | "organisation.administration"
  | "opportunities.saved"
  | "reporting.standard"
  | "reporting.advanced"
  | "export.data"
  | "documents.storage"
  | "support.priority";

export type EntitlementCapability = "available" | "planned";

export interface EntitlementDefinition {
  readonly key: EntitlementKey;
  readonly label: string;
  readonly description: string;
  readonly kind: "boolean" | "limit";
  readonly unit: string | null;
  readonly capability: EntitlementCapability;
  /** Which usage counter this limit reads, when the limit is a count. */
  readonly usageFeature: UsageFeatureKey | null;
  /** A free-tier limit that applies when no paid subscription is live. */
  readonly freeLimit: number | null;
}

export const ENTITLEMENT_CATALOGUE: readonly EntitlementDefinition[] = [
  {
    key: "catalogue.access",
    label: "Browse the verified catalogue",
    description:
      "Every published funding opportunity. Never gated by a paid plan, because the catalogue is the public good the platform exists to provide.",
    kind: "boolean",
    unit: null,
    capability: "available",
    usageFeature: null,
    freeLimit: null,
  },
  {
    key: "applications.active",
    label: "Active application workspaces",
    description:
      "Applications you are preparing or have submitted and not yet closed. Existing records stay readable when a limit is reached.",
    kind: "limit",
    unit: "applications",
    capability: "available",
    usageFeature: "application",
    freeLimit: 1,
  },
  {
    key: "readiness.assessments",
    label: "Readiness assessments",
    description:
      "Funding-readiness assessments recorded against an opportunity and a profile.",
    kind: "limit",
    unit: "assessments",
    capability: "available",
    usageFeature: "readiness_assessment",
    freeLimit: 3,
  },
  {
    key: "organisations.active",
    label: "Active organisations",
    description:
      "Organisations you own or administer, each with its own applications and team.",
    kind: "limit",
    unit: "organisations",
    capability: "available",
    usageFeature: null,
    freeLimit: 0,
  },
  {
    key: "organisation.seats",
    label: "Team seats",
    description: "People with an active membership in an organisation you pay for.",
    kind: "limit",
    unit: "seats",
    capability: "available",
    usageFeature: null,
    freeLimit: 1,
  },
  {
    key: "applications.team_collaboration",
    label: "Team collaboration on applications",
    description:
      "Preparing and tracking an application that belongs to an organisation rather than one person.",
    kind: "boolean",
    unit: null,
    capability: "available",
    usageFeature: null,
    freeLimit: null,
  },
  {
    key: "applications.funding_tracking",
    label: "Award and disbursement tracking",
    description:
      "Recording an offer, its conditions and the instalments a funder says it will pay.",
    kind: "boolean",
    unit: null,
    capability: "available",
    usageFeature: null,
    freeLimit: null,
  },
  {
    key: "organisation.administration",
    label: "Organisation administration",
    description: "Managing members, roles and organisation settings with an audit trail.",
    kind: "boolean",
    unit: null,
    capability: "available",
    usageFeature: null,
    freeLimit: null,
  },
  {
    key: "opportunities.saved",
    label: "Saved opportunities",
    description:
      "Keeping an opportunity on a personal shortlist. The shortlist is not built yet, so this is positioned but not sold as working.",
    kind: "limit",
    unit: "opportunities",
    capability: "planned",
    usageFeature: "saved_opportunity",
    freeLimit: 5,
  },
  {
    key: "reporting.standard",
    label: "Standard reporting",
    description:
      "Portfolio reporting over applications and outcomes. Reporting is not built yet.",
    kind: "boolean",
    unit: null,
    capability: "planned",
    usageFeature: null,
    freeLimit: null,
  },
  {
    key: "reporting.advanced",
    label: "Advanced reporting",
    description:
      "Cross-team and cross-organisation reporting with filters. Not built yet.",
    kind: "boolean",
    unit: null,
    capability: "planned",
    usageFeature: null,
    freeLimit: null,
  },
  {
    key: "export.data",
    label: "Data export",
    description:
      "Exporting records to a file. Not built yet, and no export endpoint exists.",
    kind: "boolean",
    unit: null,
    capability: "planned",
    usageFeature: "report_export",
    freeLimit: null,
  },
  {
    key: "documents.storage",
    label: "Document storage",
    description:
      "Uploading and storing application documents. Storage, virus scanning and signed retrieval do not exist yet.",
    kind: "limit",
    unit: "GB",
    capability: "planned",
    usageFeature: null,
    freeLimit: null,
  },
  {
    key: "support.priority",
    label: "Priority support",
    description: "A named response-time commitment. No support contract exists yet.",
    kind: "boolean",
    unit: null,
    capability: "planned",
    usageFeature: null,
    freeLimit: null,
  },
];

const BY_KEY = new Map<string, EntitlementDefinition>(
  ENTITLEMENT_CATALOGUE.map((definition) => [definition.key, definition]),
);

export function entitlementDefinition(key: string): EntitlementDefinition | undefined {
  return BY_KEY.get(key);
}

export function isEntitlementKey(value: string): value is EntitlementKey {
  return BY_KEY.has(value);
}

/** Features that exist and can therefore be enforced today. */
export const AVAILABLE_ENTITLEMENTS: readonly EntitlementDefinition[] =
  ENTITLEMENT_CATALOGUE.filter((definition) => definition.capability === "available");

/** Features that are positioned but not implemented, listed so copy stays honest. */
export const PLANNED_ENTITLEMENTS: readonly EntitlementDefinition[] =
  ENTITLEMENT_CATALOGUE.filter((definition) => definition.capability === "planned");

/** Limits that are counted from real records rather than from usage events. */
export const RECORD_COUNTED_LIMITS: readonly EntitlementKey[] = [
  "applications.active",
  "readiness.assessments",
  "organisations.active",
  "organisation.seats",
];
