import "server-only";

import { schedulerConfigured } from "@/modules/discovery/scheduling/trigger";
import { isAuthUsable } from "@/modules/auth/readiness";
import { getConfigReadiness, getEnv } from "@/modules/config/env";
import { getPaymentStatus } from "@/modules/config/payments";
import {
  configuredRateLimitBackend,
  rateLimitFailMode,
  type RateLimitBackend,
} from "@/lib/rate-limit";
import { isMfaConfigured } from "@/modules/security/secrets";
import {
  getDatabase,
  isDatabaseConfigured,
  pingDatabase,
} from "@/modules/database/client";
import { getMigrationStatus, type MigrationState } from "@/modules/database/migrations";
import { APP_COMMIT, APP_NAME, APP_VERSION, runtimeEnvironment } from "@/lib/version";

/**
 * Readiness vocabulary. A check is only READY when it was actually verified;
 * absent configuration is NOT_CONFIGURED, never READY.
 */
export type CheckState =
  | "READY"
  | "DEGRADED"
  | "NOT_CONFIGURED"
  | "INCOMPLETE"
  | "INVALID"
  | "UNAVAILABLE"
  | "MIGRATIONS_PENDING"
  | "UNKNOWN";

export type OverallStatus = "READY" | "DEGRADED" | "NOT_READY";

export interface ReadinessReport {
  readonly status: OverallStatus;
  readonly checkedAt: string;
  readonly service: {
    readonly name: string;
    readonly version: string;
    readonly commit: string;
    readonly environment: string;
    readonly stage: "foundation";
  };
  readonly checks: {
    readonly config: {
      readonly state: CheckState;
      readonly missingRequired: readonly string[];
      readonly invalidRequired: readonly string[];
    };
    readonly database: {
      readonly state: CheckState;
      readonly latencyMs?: number;
      readonly code?: string;
    };
    readonly migrations: {
      readonly state: MigrationState | "UNAVAILABLE" | "NOT_CONFIGURED";
      readonly applied?: number | null;
      readonly expected?: number | null;
      readonly detail?: string;
    };
    readonly auth: { readonly state: CheckState; readonly detail: string };
    readonly payments: {
      readonly state: "NOT_CONFIGURED" | "TEST" | "LIVE" | "MIXED" | "UNKNOWN";
      readonly liveEnabled: boolean;
      readonly safe: boolean;
    };
    readonly storage: { readonly state: CheckState; readonly detail: string };
    readonly email: { readonly state: CheckState; readonly detail: string };
    readonly rateLimit: {
      readonly state: CheckState;
      readonly backend: RateLimitBackend;
      readonly shared: boolean;
      readonly failMode: "closed" | "open";
      readonly detail: string;
    };
    readonly mfa: {
      readonly state: CheckState;
      readonly configured: boolean;
      readonly enforcement: "optional" | "required";
      readonly detail: string;
    };
    readonly scheduler: { readonly state: CheckState; readonly detail: string };
  };
  /** Checks that make the build unable to serve its current capabilities. */
  readonly blocking: readonly string[];
}

function checkStorage(): { state: CheckState; detail: string } {
  const driver = getEnv("STORAGE_DRIVER") ?? "none";
  if (driver === "none") {
    return {
      state: "NOT_CONFIGURED",
      detail: "Document storage is not enabled in this stage.",
    };
  }
  const bucket = getEnv("S3_BUCKET");
  const hasCredentials =
    Boolean(getEnv("S3_ACCESS_KEY_ID")) && Boolean(getEnv("S3_SECRET_ACCESS_KEY"));
  if (driver === "s3" && (!bucket || !hasCredentials)) {
    return {
      state: "INCOMPLETE",
      detail: "STORAGE_DRIVER=s3 requires S3_BUCKET and storage credentials.",
    };
  }
  return { state: "READY", detail: `Storage driver: ${driver}.` };
}

function checkEmail(): { state: CheckState; detail: string } {
  const provider = getEnv("EMAIL_PROVIDER") ?? "none";
  if (provider === "none") {
    return {
      state: "NOT_CONFIGURED",
      detail: "Transactional email is not enabled in this stage.",
    };
  }
  if (!getEnv("EMAIL_FROM")) {
    return {
      state: "INCOMPLETE",
      detail: `EMAIL_PROVIDER=${provider} requires EMAIL_FROM.`,
    };
  }
  if (provider === "resend" && !getEnv("RESEND_API_KEY")) {
    return { state: "INCOMPLETE", detail: "resend requires RESEND_API_KEY." };
  }
  if (provider === "smtp" && !getEnv("SMTP_URL")) {
    return { state: "INCOMPLETE", detail: "smtp requires SMTP_URL." };
  }
  return { state: "READY", detail: `Email provider: ${provider}.` };
}

async function checkRateLimitBackend(): Promise<ReadinessReport["checks"]["rateLimit"]> {
  const backend = configuredRateLimitBackend();
  const failMode = rateLimitFailMode();
  if (backend === "memory") {
    return {
      state: "NOT_CONFIGURED",
      backend,
      shared: false,
      failMode,
      detail:
        "In-memory counters are per process. Set RATE_LIMIT_BACKEND=postgres before running more than one instance.",
    };
  }
  try {
    const { createPostgresRateLimitStore } =
      await import("@/modules/security/rate-limit-postgres");
    const reachable = await createPostgresRateLimitStore().ping();
    return {
      state: reachable ? "READY" : "UNAVAILABLE",
      backend,
      shared: true,
      failMode,
      detail: reachable
        ? "Counters are shared through PostgreSQL and increment atomically."
        : "The PostgreSQL rate-limit table could not be read.",
    };
  } catch {
    return {
      state: "UNAVAILABLE",
      backend,
      shared: true,
      failMode,
      detail: "The PostgreSQL rate-limit store could not be reached.",
    };
  }
}

function checkMfa(): ReadinessReport["checks"]["mfa"] {
  const configured = isMfaConfigured();
  const enforcement =
    getEnv("MFA_ENFORCEMENT") === "required"
      ? ("required" as const)
      : ("optional" as const);
  if (!configured) {
    return {
      state: "NOT_CONFIGURED",
      configured,
      enforcement,
      detail:
        "MFA_ENCRYPTION_KEY is not set, so second-factor enrolment is refused. Administrative accounts rely on a password only.",
    };
  }
  return {
    state: "READY",
    configured,
    enforcement,
    detail:
      enforcement === "required"
        ? "Second factor is configured and required for privileged access."
        : "Second factor is configured but optional. Set MFA_ENFORCEMENT=required after operators enrol.",
  };
}

function checkScheduler(): ReadinessReport["checks"]["scheduler"] {
  if (!schedulerConfigured()) {
    return {
      state: "NOT_CONFIGURED",
      detail:
        "No scheduler credential is set, so /api/cron/discovery answers 503. Retention and discovery jobs run only when invoked manually.",
    };
  }
  // The endpoint being armed is not evidence that a schedule runs: that is
  // recorded per run, and the discovery console reads it from there.
  return {
    state: "DEGRADED",
    detail:
      "A scheduler credential is set and /api/cron/discovery is armed. Confirm a completed scheduled run in the discovery console before relying on it.",
  };
}

export async function getReadiness(): Promise<ReadinessReport> {
  const config = getConfigReadiness();
  const blocking: string[] = [];

  if (config.state !== "READY") blocking.push("config");

  const ping = await pingDatabase();
  const databaseState: CheckState = !isDatabaseConfigured()
    ? "NOT_CONFIGURED"
    : ping.ok
      ? "READY"
      : "UNAVAILABLE";

  if (databaseState !== "READY") blocking.push("database");

  let migrations: ReadinessReport["checks"]["migrations"];
  if (databaseState !== "READY") {
    migrations = { state: "UNAVAILABLE" };
  } else {
    const status = await getMigrationStatus(getDatabase());
    migrations = {
      state: status.state,
      applied: status.applied,
      expected: status.expected,
      ...(status.detail ? { detail: status.detail } : {}),
    };
    if (status.state === "PENDING") blocking.push("migrations");
    if (status.state === "FAILED") blocking.push("migrations");
  }

  const payments = getPaymentStatus();
  const authUsable = isAuthUsable();
  const rateLimit = await checkRateLimitBackend();
  const mfa = checkMfa();
  const scheduler = checkScheduler();

  if (rateLimit.backend === "postgres" && rateLimit.state !== "READY") {
    blocking.push("rateLimit");
  }
  if (mfa.enforcement === "required" && !mfa.configured) {
    blocking.push("mfa");
  }

  const report: ReadinessReport = {
    status: "READY",
    checkedAt: new Date().toISOString(),
    service: {
      name: APP_NAME,
      version: APP_VERSION,
      commit: APP_COMMIT,
      environment: runtimeEnvironment(),
      stage: "foundation",
    },
    checks: {
      config: {
        state: config.state,
        missingRequired: config.missingRequired,
        invalidRequired: config.invalidRequired,
      },
      database: {
        state: databaseState,
        ...(ping.ok ? { latencyMs: ping.latencyMs } : {}),
        ...(ping.code ? { code: ping.code } : {}),
      },
      migrations,
      auth: {
        state: authUsable ? "READY" : "NOT_CONFIGURED",
        detail: authUsable
          ? "Auth.js is configured with at least one provider."
          : "No sign-in method is configured in this build; the identity stage is pending.",
      },
      payments: {
        state: payments.mode,
        liveEnabled: payments.liveEnabled,
        safe: payments.safe,
      },
      storage: checkStorage(),
      email: checkEmail(),
      rateLimit,
      mfa,
      scheduler,
    },
    blocking,
  };

  const status: OverallStatus =
    blocking.length > 0
      ? "NOT_READY"
      : report.checks.migrations.state === "UNKNOWN" ||
          report.checks.storage.state === "INCOMPLETE" ||
          report.checks.email.state === "INCOMPLETE"
        ? "DEGRADED"
        : "READY";

  return { ...report, status };
}

export function readinessHttpStatus(status: OverallStatus): number {
  // 200 only when the build can serve its current capabilities. Anything else
  // returns 503 so an orchestrator never mistakes a partial system for healthy.
  return status === "READY" ? 200 : 503;
}

export interface LivenessReport {
  readonly status: "UP";
  readonly checkedAt: string;
  readonly service: {
    readonly name: string;
    readonly version: string;
    readonly commit: string;
    readonly environment: string;
  };
  readonly uptimeSeconds: number;
}

export function getLiveness(): LivenessReport {
  return {
    status: "UP",
    checkedAt: new Date().toISOString(),
    service: {
      name: APP_NAME,
      version: APP_VERSION,
      commit: APP_COMMIT,
      environment: runtimeEnvironment(),
    },
    uptimeSeconds: Math.round(process.uptime()),
  };
}
