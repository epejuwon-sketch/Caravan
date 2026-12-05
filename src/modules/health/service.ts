import "server-only";

import { schedulerConfigured } from "@/modules/discovery/scheduling/trigger";
import { isAuthUsable } from "@/modules/auth/readiness";
import {
  databaseTransportAcknowledged,
  databaseTransportSecurity,
  getConfigReadiness,
  getEnv,
} from "@/modules/config/env";
import { getPaymentStatus } from "@/modules/config/payments";
import {
  configuredRateLimitBackend,
  rateLimitFailMode,
  type RateLimitBackend,
} from "@/lib/rate-limit";
import { isMfaConfigured } from "@/modules/security/secrets";
import { mfaEnforcement, mfaEscapeHatchOpen } from "@/modules/security/mfa";
import { describeEmailTransport } from "@/modules/email/transport";
import { emailDeliveries } from "@/modules/database/schema";
import { and, desc, eq, gte } from "drizzle-orm";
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
  | "CONFIGURED_NOT_VERIFIED"
  | "DEGRADED"
  | "NOT_CONFIGURED"
  | "INCOMPLETE"
  | "INVALID"
  | "UNAVAILABLE"
  | "MIGRATIONS_PENDING"
  | "UNKNOWN";

export type OverallStatus = "READY" | "DEGRADED" | "NOT_READY";

export interface LaunchBlocker {
  readonly check: string;
  readonly state: string;
  readonly why: string;
}

export interface ReadinessReport {
  readonly status: OverallStatus;
  /** Traffic readiness is not launch readiness; the two are reported apart. */
  readonly launch: {
    readonly decision: "GO" | "NO_GO";
    readonly blockers: readonly LaunchBlocker[];
  };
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
      readonly transport: "TLS" | "INSECURE" | "NOT_CONFIGURED";
      readonly insecureAcknowledged: boolean;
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
    readonly email: {
      readonly state: CheckState;
      readonly provider: string;
      readonly detail: string;
      readonly verifiedAt?: string;
    };
    readonly rateLimit: {
      readonly state: CheckState;
      readonly backend: RateLimitBackend;
      readonly shared: boolean;
      readonly failMode: "closed" | "open";
      readonly detail: string;
    };
    readonly mfa: {
      readonly state: CheckState;
      readonly escapeHatch: boolean;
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

const EMAIL_VERIFICATION_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Email readiness reads the same resolver the sender uses, then asks the
 * delivery table whether a message has actually left the building. Configured
 * credentials alone are CONFIGURED_NOT_VERIFIED, never READY.
 */
async function checkEmail(
  databaseReady: boolean,
): Promise<ReadinessReport["checks"]["email"]> {
  const transport = describeEmailTransport();
  if (transport.state === "not_configured") {
    return {
      state: "NOT_CONFIGURED",
      provider: transport.provider,
      detail: transport.detail,
    };
  }
  if (transport.state === "incomplete") {
    return {
      state: "INCOMPLETE",
      provider: transport.provider,
      detail: transport.detail,
    };
  }
  if (transport.state === "outbox") {
    return { state: "READY", provider: transport.provider, detail: transport.detail };
  }
  if (!databaseReady) {
    return {
      state: "CONFIGURED_NOT_VERIFIED",
      provider: transport.provider,
      detail: `${transport.detail} Delivery history is unavailable while the database is down.`,
    };
  }
  try {
    const [last] = await getDatabase()
      .select({ createdAt: emailDeliveries.createdAt })
      .from(emailDeliveries)
      .where(
        and(
          eq(emailDeliveries.status, "sent"),
          gte(
            emailDeliveries.createdAt,
            new Date(Date.now() - EMAIL_VERIFICATION_WINDOW_MS),
          ),
        ),
      )
      .orderBy(desc(emailDeliveries.createdAt))
      .limit(1);
    if (!last) {
      return {
        state: "CONFIGURED_NOT_VERIFIED",
        provider: transport.provider,
        detail:
          "The provider is configured but no successful delivery is on record. Send one verification message and confirm it arrives before relying on registration.",
      };
    }
    return {
      state: "READY",
      provider: transport.provider,
      detail: `${transport.detail} Last successful delivery: ${last.createdAt.toISOString()}.`,
      verifiedAt: last.createdAt.toISOString(),
    };
  } catch {
    return {
      state: "CONFIGURED_NOT_VERIFIED",
      provider: transport.provider,
      detail:
        "The provider is configured but the delivery table could not be read, so delivery is unproven.",
    };
  }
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
  const enforcement = mfaEnforcement();
  const escapeHatch = mfaEscapeHatchOpen();

  if (!configured) {
    return {
      state: "NOT_CONFIGURED",
      configured,
      enforcement,
      escapeHatch,
      detail:
        "MFA_ENCRYPTION_KEY is not set, so second-factor enrolment is refused. Administrative accounts rely on a password only.",
    };
  }
  if (enforcement !== "required") {
    return {
      state: "DEGRADED",
      configured,
      enforcement,
      escapeHatch,
      detail:
        "Second factor is configured but not required for privileged access. Set MFA_ENFORCEMENT=required once every operator has enrolled.",
    };
  }
  if (escapeHatch) {
    return {
      state: "DEGRADED",
      configured,
      enforcement,
      escapeHatch,
      detail:
        "MFA_ALLOW_UNENROLLED_PRIVILEGED is set, so privileged access without a second factor is allowed. Enrol every operator and remove the flag.",
    };
  }
  return {
    state: "READY",
    configured,
    enforcement,
    escapeHatch,
    detail: "Second factor is configured and required for privileged access.",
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
  const email = await checkEmail(databaseState === "READY");

  if (rateLimit.backend === "postgres" && rateLimit.state !== "READY") {
    blocking.push("rateLimit");
  }
  if (mfa.enforcement === "required" && !mfa.configured) {
    blocking.push("mfa");
  }

  const launchBlockers: LaunchBlocker[] = [];
  if (config.state !== "READY")
    launchBlockers.push({
      check: "config",
      state: config.state,
      why: "Required configuration is missing or invalid.",
    });
  if (databaseState !== "READY")
    launchBlockers.push({
      check: "database",
      state: databaseState,
      why: "The database does not answer.",
    });
  else if (databaseTransportSecurity() !== "TLS" && !databaseTransportAcknowledged())
    launchBlockers.push({
      check: "database",
      state: "INSECURE",
      why: "The connection to PostgreSQL is not encrypted. Add sslmode=require to DATABASE_URL.",
    });
  if (migrations.state !== "UP_TO_DATE")
    launchBlockers.push({
      check: "migrations",
      state: migrations.state,
      why: "The schema is not current.",
    });
  if (!authUsable)
    launchBlockers.push({
      check: "auth",
      state: "NOT_CONFIGURED",
      why: "No sign-in method is configured.",
    });
  if (email.state !== "READY")
    launchBlockers.push({
      check: "email",
      state: email.state,
      why: "Nobody can complete registration or a password reset without a working transport.",
    });
  if (rateLimit.state !== "READY")
    launchBlockers.push({
      check: "rateLimit",
      state: rateLimit.state,
      why: "Limits must be shared and reachable before more than one instance runs.",
    });
  if (mfa.state !== "READY" || mfa.enforcement !== "required")
    launchBlockers.push({
      check: "mfa",
      state: mfa.state,
      why: "Privileged accounts must have a verified second factor.",
    });
  if (scheduler.state === "NOT_CONFIGURED")
    launchBlockers.push({
      check: "scheduler",
      state: scheduler.state,
      why: "Scheduled discovery is not armed, so source freshness depends on manual runs.",
    });

  const report: ReadinessReport = {
    status: "READY",
    launch: {
      decision: launchBlockers.length === 0 ? "GO" : "NO_GO",
      blockers: launchBlockers,
    },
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
        transport: databaseTransportSecurity(),
        insecureAcknowledged: databaseTransportAcknowledged(),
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
      email,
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
