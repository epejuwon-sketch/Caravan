/**
 * Environment specification.
 *
 * One list drives validation, readiness reporting and documentation, so a key
 * cannot be required by the validator but invisible to the status endpoint.
 * This module returns metadata only. Values never leave the env module.
 */

export type EnvClass =
  "REQUIRED" | "OPTIONAL" | "DEVELOPMENT_ONLY" | "TEST_ONLY" | "PRODUCTION_REQUIRED";

export type EnvValueKind = "string" | "url" | "integer" | "boolean" | "enum" | "secret";

export interface EnvSpec {
  readonly key: string;
  readonly classification: EnvClass;
  readonly kind: EnvValueKind;
  readonly description: string;
  readonly allowedValues?: readonly string[];
  readonly pattern?: RegExp;
  readonly defaultValue?: string;
}

export const ENV_SPECS: readonly EnvSpec[] = [
  {
    key: "NODE_ENV",
    classification: "REQUIRED",
    kind: "enum",
    allowedValues: ["development", "test", "production"],
    defaultValue: "development",
    description: "Runtime environment.",
  },
  {
    key: "APP_URL",
    classification: "REQUIRED",
    kind: "url",
    defaultValue: "http://localhost:3000",
    description: "Public base URL of the application.",
  },
  {
    key: "APP_COMMIT_SHA",
    classification: "OPTIONAL",
    kind: "string",
    description: "Commit SHA of the running build, injected by CI or the host.",
  },
  {
    key: "DATABASE_URL",
    classification: "REQUIRED",
    kind: "secret",
    pattern: /^postgres(ql)?:\/\/.+/,
    description: "PostgreSQL connection string. Server-side only.",
  },
  {
    key: "DATABASE_ALLOW_INSECURE",
    classification: "OPTIONAL",
    kind: "boolean",
    defaultValue: "false",
    description:
      "Local development only. Allows a production DATABASE_URL without sslmode=require; readiness reports the connection as insecure.",
  },
  {
    key: "DATABASE_POOL_MAX",
    classification: "OPTIONAL",
    kind: "integer",
    defaultValue: "10",
    description: "Maximum database pool connections.",
  },
  {
    key: "AUTH_SECRET",
    classification: "PRODUCTION_REQUIRED",
    kind: "secret",
    description: "Auth.js signing secret. At least 32 characters.",
  },
  {
    key: "AUTH_URL",
    classification: "OPTIONAL",
    kind: "url",
    description: "Canonical Auth.js base URL when it differs from APP_URL.",
  },
  {
    key: "AUTH_TRUST_HOST",
    classification: "OPTIONAL",
    kind: "boolean",
    defaultValue: "false",
    description: "Trust the incoming host header for Auth.js callbacks.",
  },
  {
    key: "AUTH_EMAIL_TRANSPORT",
    classification: "OPTIONAL",
    kind: "enum",
    allowedValues: ["none", "outbox"],
    defaultValue: "none",
    description:
      "Development alias for the local mail outbox, refused in production. EMAIL_PROVIDER is the switch that selects a real provider.",
  },
  {
    key: "AUTH_MAIL_OUTBOX_DIR",
    classification: "DEVELOPMENT_ONLY",
    kind: "string",
    defaultValue: ".dev-mail",
    description: "Directory for the development mail outbox. Never enable in production.",
  },
  {
    key: "TRUST_PROXY_HEADERS",
    classification: "OPTIONAL",
    kind: "boolean",
    defaultValue: "false",
    description:
      "Trust X-Forwarded-For and X-Real-IP from a fronting proxy when deriving client addresses.",
  },
  {
    key: "STORAGE_DRIVER",
    classification: "OPTIONAL",
    kind: "enum",
    allowedValues: ["none", "local", "s3"],
    defaultValue: "none",
    description: "Document storage backend. Documents arrive in a later stage.",
  },
  {
    key: "S3_ENDPOINT",
    classification: "OPTIONAL",
    kind: "url",
    description: "S3-compatible endpoint for private document storage.",
  },
  {
    key: "S3_BUCKET",
    classification: "OPTIONAL",
    kind: "string",
    description: "Private bucket name for user documents.",
  },
  {
    key: "S3_REGION",
    classification: "OPTIONAL",
    kind: "string",
    description: "Bucket region.",
  },
  {
    key: "S3_ACCESS_KEY_ID",
    classification: "OPTIONAL",
    kind: "secret",
    description: "Storage access key. Server-side only.",
  },
  {
    key: "S3_SECRET_ACCESS_KEY",
    classification: "OPTIONAL",
    kind: "secret",
    description: "Storage secret key. Server-side only.",
  },
  {
    key: "EMAIL_PROVIDER",
    classification: "OPTIONAL",
    kind: "enum",
    allowedValues: ["none", "console", "smtp", "resend"],
    defaultValue: "none",
    description: "Transactional email transport.",
  },
  {
    key: "EMAIL_FROM",
    classification: "OPTIONAL",
    kind: "string",
    description: "Verified sender address for transactional email.",
  },
  {
    key: "RESEND_API_KEY",
    classification: "OPTIONAL",
    kind: "secret",
    description: "Email provider API key. Server-side only.",
  },
  {
    key: "EMAIL_TIMEOUT_MS",
    classification: "OPTIONAL",
    kind: "integer",
    defaultValue: "10000",
    description:
      "Per-attempt timeout for a provider send. A timeout is retried, never reported as delivered.",
  },
  {
    key: "EMAIL_MAX_ATTEMPTS",
    classification: "OPTIONAL",
    kind: "integer",
    defaultValue: "3",
    description:
      "Total attempts for a transient provider failure. Bounded so a retry storm cannot form.",
  },
  {
    key: "EMAIL_RETRY_BASE_MS",
    classification: "OPTIONAL",
    kind: "integer",
    defaultValue: "250",
    description: "Base delay for exponential backoff between email attempts.",
  },
  {
    key: "SMTP_URL",
    classification: "OPTIONAL",
    kind: "secret",
    description: "SMTP connection string for email delivery.",
  },
  {
    key: "PAYSTACK_SECRET_KEY",
    classification: "OPTIONAL",
    kind: "secret",
    description: "Paystack secret key. Test keys only until launch approval.",
  },
  {
    key: "PAYSTACK_PUBLIC_KEY",
    classification: "OPTIONAL",
    kind: "string",
    description: "Paystack public key. Test keys only until launch approval.",
  },
  {
    key: "PAYSTACK_WEBHOOK_SECRET",
    classification: "OPTIONAL",
    kind: "secret",
    description: "Paystack webhook signing secret.",
  },
  {
    key: "FLUTTERWAVE_SECRET_KEY",
    classification: "OPTIONAL",
    kind: "secret",
    description: "Flutterwave secret key. Test keys only until launch approval.",
  },
  {
    key: "FLUTTERWAVE_PUBLIC_KEY",
    classification: "OPTIONAL",
    kind: "string",
    description: "Flutterwave public key. Test keys only until launch approval.",
  },
  {
    key: "FLUTTERWAVE_WEBHOOK_SECRET_HASH",
    classification: "OPTIONAL",
    kind: "secret",
    description: "Flutterwave webhook verification hash.",
  },
  {
    key: "RATE_LIMIT_BACKEND",
    classification: "OPTIONAL",
    kind: "enum",
    allowedValues: ["memory", "postgres"],
    defaultValue: "memory",
    description:
      "Rate-limit store. `postgres` shares counters across instances; `memory` is single-instance only.",
  },
  {
    key: "RATE_LIMIT_FAIL_MODE",
    classification: "OPTIONAL",
    kind: "enum",
    allowedValues: ["closed", "open"],
    defaultValue: "closed",
    description:
      "Behaviour when the rate-limit store is unreachable. Sensitive buckets always fail closed.",
  },
  {
    key: "MFA_ENCRYPTION_KEY",
    classification: "OPTIONAL",
    kind: "secret",
    pattern: /^[A-Za-z0-9+/=]{43,44}$/,
    description:
      "Base64 32-byte key used to encrypt TOTP secrets at rest. Required to enrol MFA.",
  },
  {
    key: "MFA_ALLOW_UNENROLLED_PRIVILEGED",
    classification: "OPTIONAL",
    kind: "boolean",
    defaultValue: "false",
    description:
      "Migration escape hatch. When 'true' in production, privileged access without a second factor is allowed and readiness reports DEGRADED. Remove it once every operator has enrolled.",
  },
  {
    key: "MFA_STEP_UP_MAX_AGE_SECONDS",
    classification: "OPTIONAL",
    kind: "integer",
    defaultValue: "600",
    description:
      "How long a verified second factor counts for a step-up action such as publishing or withdrawing an opportunity.",
  },
  {
    key: "MFA_ENFORCEMENT",
    classification: "OPTIONAL",
    kind: "enum",
    allowedValues: ["optional", "required"],
    description:
      "`required` refuses privileged access to accounts without a verified second factor. Unset means required in production and optional elsewhere.",
  },
  {
    key: "BILLING_LIVE_ENABLED",
    classification: "PRODUCTION_REQUIRED",
    kind: "boolean",
    defaultValue: "false",
    description: "Explicit approval flag. Live payment keys are rejected unless true.",
  },
  {
    key: "SENTRY_DSN",
    classification: "OPTIONAL",
    kind: "url",
    description: "Error monitoring DSN.",
  },
  {
    key: "LOG_LEVEL",
    classification: "OPTIONAL",
    kind: "enum",
    allowedValues: ["debug", "info", "warn", "error", "silent"],
    defaultValue: "info",
    description: "Minimum log level.",
  },
  {
    key: "TEST_DATABASE_URL",
    classification: "TEST_ONLY",
    kind: "secret",
    pattern: /^postgres(ql)?:\/\/.+/,
    description: "Database used by integration tests. Never used at runtime.",
  },
  {
    key: "ALLOW_PROD_MIGRATION",
    classification: "PRODUCTION_REQUIRED",
    kind: "boolean",
    defaultValue: "false",
    description: "Second confirmation before applying migrations in production.",
  },
  {
    key: "CONFIRM_DB_RESET",
    classification: "DEVELOPMENT_ONLY",
    kind: "string",
    description: "Must equal 'reset' for the local reset script to run.",
  },
  {
    key: "DISCOVERY_ENABLED",
    classification: "OPTIONAL",
    kind: "boolean",
    defaultValue: "false",
    description: "Allows discovery runs to start. Off by default.",
  },
  {
    key: "DISCOVERY_ALLOW_NETWORK",
    classification: "OPTIONAL",
    kind: "boolean",
    defaultValue: "false",
    description:
      "Allows outbound retrieval from registered sources. Off by default so a local run never crawls.",
  },
  {
    key: "DISCOVERY_USER_AGENT",
    classification: "OPTIONAL",
    kind: "string",
    defaultValue: "CaravanDiscovery/0.1",
    description: "User-Agent sent with discovery requests.",
  },
  {
    key: "DISCOVERY_CONTACT_URL",
    classification: "OPTIONAL",
    kind: "url",
    description: "Where a source operator can complain about discovery requests.",
  },
  {
    key: "DISCOVERY_MAX_BYTES",
    classification: "OPTIONAL",
    kind: "integer",
    defaultValue: "2000000",
    description: "Maximum response body size in bytes.",
  },
  {
    key: "DISCOVERY_TIMEOUT_MS",
    classification: "OPTIONAL",
    kind: "integer",
    defaultValue: "10000",
    description: "Per-request timeout in milliseconds.",
  },
  {
    key: "DISCOVERY_MAX_REDIRECTS",
    classification: "OPTIONAL",
    kind: "integer",
    defaultValue: "3",
    description: "Maximum redirect hops for one retrieval.",
  },
];

export const ENV_KEYS: readonly string[] = ENV_SPECS.map((spec) => spec.key);

export const SECRET_ENV_KEYS: ReadonlySet<string> = new Set(
  ENV_SPECS.filter((spec) => spec.kind === "secret").map((spec) => spec.key),
);
