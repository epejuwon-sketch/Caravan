import "server-only";

import type { IntegrationCategory } from "@/modules/database/schema";

/**
 * Integration catalogue.
 *
 * A provider exists here only when CARAVAN actually depends on it or has a
 * concrete, documented plan to. The catalogue is code, not data, so no one can
 * add a provider to the admin screen without a reviewable change and a reason.
 *
 * `secretEnv` names are never read into a response: the registry reports only
 * whether a variable is present.
 */

export type IntegrationConnectMode = "env" | "api_key" | "oauth" | "none";

export interface IntegrationConfigField {
  readonly key: string;
  readonly label: string;
  readonly kind: "text" | "select";
  readonly options?: readonly string[];
  readonly help: string;
}

export interface IntegrationDefinition {
  readonly provider: string;
  readonly name: string;
  readonly category: IntegrationCategory;
  /** Why this provider is in the product at all. */
  readonly purpose: string;
  readonly connectMode: IntegrationConnectMode;
  /** Environment variables that must all be present to call it configured. */
  readonly requiredEnv: readonly string[];
  /** Names only. Values are never returned to a client. */
  readonly secretEnv: readonly string[];
  /** Non-secret operator notes stored in the database. */
  readonly configFields: readonly IntegrationConfigField[];
  /** Whether a real connection test exists in this build. */
  readonly testable: boolean;
  readonly documentationPath: string | null;
}

const PAYSTACK: IntegrationDefinition = {
  provider: "paystack",
  name: "Paystack",
  category: "payments",
  purpose:
    "Nigerian card and transfer payments. Used only in test mode until live billing is approved.",
  connectMode: "api_key",
  requiredEnv: ["PAYSTACK_SECRET_KEY"],
  secretEnv: ["PAYSTACK_SECRET_KEY", "PAYSTACK_WEBHOOK_SECRET"],
  configFields: [
    {
      key: "mode",
      label: "Mode",
      kind: "select",
      options: ["test", "live"],
      help: "Live mode is refused while BILLING_LIVE_ENABLED is off.",
    },
    {
      key: "settlementCurrency",
      label: "Settlement currency",
      kind: "select",
      options: ["NGN"],
      help: "The currency the provider settles in.",
    },
  ],
  testable: true,
  documentationPath: "docs/COMMERCIAL.md",
};

const FLUTTERWAVE: IntegrationDefinition = {
  provider: "flutterwave",
  name: "Flutterwave",
  category: "payments",
  purpose:
    "Alternative Nigerian and international payment provider, behind the same adapter boundary as Paystack.",
  connectMode: "api_key",
  requiredEnv: ["FLUTTERWAVE_SECRET_KEY"],
  secretEnv: ["FLUTTERWAVE_SECRET_KEY", "FLUTTERWAVE_WEBHOOK_SECRET_HASH"],
  configFields: [
    {
      key: "mode",
      label: "Mode",
      kind: "select",
      options: ["test", "live"],
      help: "Live mode is refused while BILLING_LIVE_ENABLED is off.",
    },
  ],
  testable: true,
  documentationPath: "docs/COMMERCIAL.md",
};

const EMAIL: IntegrationDefinition = {
  provider: "email",
  name: "Transactional email",
  category: "communications",
  purpose:
    "Invitations, verification and application notices. No transport is implemented yet, so invitations are delivered by copyable link.",
  connectMode: "api_key",
  requiredEnv: ["EMAIL_PROVIDER", "EMAIL_FROM"],
  secretEnv: ["RESEND_API_KEY", "SMTP_URL"],
  configFields: [
    {
      key: "fromName",
      label: "Sender name",
      kind: "text",
      help: "Display name shown to recipients. Not a credential.",
    },
  ],
  testable: false,
  documentationPath: "docs/ORGANISATIONS.md",
};

const DATABASE: IntegrationDefinition = {
  provider: "postgres",
  name: "PostgreSQL",
  category: "infrastructure",
  purpose: "Primary data store for every domain record.",
  connectMode: "env",
  requiredEnv: ["DATABASE_URL"],
  secretEnv: ["DATABASE_URL"],
  configFields: [],
  testable: true,
  documentationPath: "docs/DEVELOPMENT.md",
};

const OBJECT_STORAGE: IntegrationDefinition = {
  provider: "object_storage",
  name: "Private object storage",
  category: "infrastructure",
  purpose:
    "Private storage for applicant documents. Uploads stay disabled until storage and malware scanning are both available.",
  connectMode: "env",
  requiredEnv: [
    "STORAGE_DRIVER",
    "S3_BUCKET",
    "S3_ACCESS_KEY_ID",
    "S3_SECRET_ACCESS_KEY",
  ],
  secretEnv: ["S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"],
  configFields: [],
  testable: false,
  documentationPath: "docs/DOCUMENT_STORAGE_DECISION.md",
};

const AUTH: IntegrationDefinition = {
  provider: "auth",
  name: "Auth.js identity",
  category: "identity",
  purpose: "Session, credential and verification handling for every account.",
  connectMode: "env",
  requiredEnv: ["AUTH_SECRET"],
  secretEnv: ["AUTH_SECRET"],
  configFields: [],
  testable: false,
  documentationPath: "docs/AUTHENTICATION.md",
};

const SOURCE_REGISTRY: IntegrationDefinition = {
  provider: "source_registry",
  name: "In-platform source registry",
  category: "funding_source",
  purpose:
    "Governed registry of official funding sources. External feeds are added only after source review, not through this screen.",
  connectMode: "none",
  requiredEnv: [],
  secretEnv: [],
  configFields: [],
  testable: false,
  documentationPath: "docs/DISCOVERY_SOURCE_POLICY.md",
};

const MONITORING: IntegrationDefinition = {
  provider: "monitoring",
  name: "Error monitoring",
  category: "infrastructure",
  purpose: "Optional error reporting. A DSN alone is not proof that events arrive.",
  connectMode: "env",
  requiredEnv: ["SENTRY_DSN"],
  secretEnv: ["SENTRY_DSN"],
  configFields: [],
  testable: false,
  documentationPath: "docs/SECURITY.md",
};

export const INTEGRATION_CATALOGUE: readonly IntegrationDefinition[] = [
  AUTH,
  DATABASE,
  OBJECT_STORAGE,
  EMAIL,
  PAYSTACK,
  FLUTTERWAVE,
  SOURCE_REGISTRY,
  MONITORING,
];

export function findIntegration(provider: string): IntegrationDefinition | undefined {
  return INTEGRATION_CATALOGUE.find((entry) => entry.provider === provider);
}
