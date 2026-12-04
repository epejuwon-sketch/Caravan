/**
 * Rate-limit policies.
 *
 * Limits are per identity per window. Sensitive buckets fail closed; public
 * reads fail open only when RATE_LIMIT_FAIL_MODE=open, and the response marks
 * itself degraded in that case.
 */

export interface RateLimitPolicy {
  readonly limit: number;
  readonly windowMs: number;
  readonly failClosed: boolean;
  readonly description: string;
}

export const RATE_LIMIT_POLICIES = {
  "auth-signin": {
    limit: 10,
    windowMs: 60_000,
    failClosed: true,
    description: "Password sign-in attempts.",
  },
  "auth-register": {
    limit: 5,
    windowMs: 600_000,
    failClosed: true,
    description: "Account registration.",
  },
  "auth-password-reset": {
    limit: 5,
    windowMs: 900_000,
    failClosed: true,
    description: "Password reset requests.",
  },
  "auth-verify-email": {
    limit: 10,
    windowMs: 600_000,
    failClosed: true,
    description: "Email verification and resend.",
  },
  "mfa-verify": {
    limit: 10,
    windowMs: 300_000,
    failClosed: true,
    description: "Second-factor and recovery-code verification.",
  },
  "mfa-enrol": {
    limit: 10,
    windowMs: 600_000,
    failClosed: true,
    description: "Second-factor enrolment.",
  },
  "invitation-create": {
    limit: 20,
    windowMs: 600_000,
    failClosed: true,
    description: "Organisation invitations sent.",
  },
  "invitation-accept": {
    limit: 10,
    windowMs: 300_000,
    failClosed: true,
    description: "Invitation acceptance attempts.",
  },
  "admin-write": {
    limit: 60,
    windowMs: 60_000,
    failClosed: true,
    description: "Administrative mutations.",
  },
  "admin-read": {
    limit: 120,
    windowMs: 60_000,
    failClosed: true,
    description: "Administrative reads and exports.",
  },
  "integration-test": {
    limit: 10,
    windowMs: 300_000,
    failClosed: true,
    description: "Provider connection tests.",
  },
  "discovery-run": {
    limit: 5,
    windowMs: 300_000,
    failClosed: true,
    description: "Discovery runs.",
  },
  "public-search": {
    limit: 120,
    windowMs: 60_000,
    failClosed: false,
    description: "Public catalogue search.",
  },
  "public-read": {
    limit: 300,
    windowMs: 60_000,
    failClosed: false,
    description: "Public page and API reads.",
  },
  webhook: {
    limit: 600,
    windowMs: 60_000,
    failClosed: true,
    description: "Provider webhooks.",
  },
} as const satisfies Record<string, RateLimitPolicy>;

export type RateLimitPolicyName = keyof typeof RATE_LIMIT_POLICIES;

export function isRateLimitPolicy(name: string): name is RateLimitPolicyName {
  return Object.hasOwn(RATE_LIMIT_POLICIES, name);
}

/**
 * Existing call sites name their own buckets. They keep their explicit limits,
 * but anything whose name starts with a sensitive prefix fails closed.
 */
const SENSITIVE_PREFIXES = [
  "auth",
  "mfa",
  "invitation",
  "admin",
  "integration",
  "billing",
  "audit",
  "readiness-review",
  "discovery",
];

export function bucketIsSensitive(bucket: string): boolean {
  return SENSITIVE_PREFIXES.some(
    (prefix) => bucket === prefix || bucket.startsWith(`${prefix}-`),
  );
}
