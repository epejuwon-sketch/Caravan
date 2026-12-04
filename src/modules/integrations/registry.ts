import "server-only";

import { eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { getEnv } from "@/modules/config/env";
import { getPaymentStatus } from "@/modules/config/payments";
import type { Database } from "@/modules/database/client";
import { pingDatabase } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  integrationRecords,
  type IntegrationRecord,
  type IntegrationStatus,
} from "@/modules/database/schema";
import { getReviewerAccess, requireReviewer } from "@/modules/review/authorisation";

import {
  INTEGRATION_CATALOGUE,
  findIntegration,
  type IntegrationDefinition,
} from "./catalogue";

/**
 * Integration registry.
 *
 * The registry answers six separate questions per provider, and never collapses
 * them into one green light:
 *
 *   1. is there a catalogue entry?          (code)
 *   2. are the required variables present?  (environment)
 *   3. has an operator saved configuration? (database)
 *   4. has a connection test ever passed?   (database)
 *   5. was that test run in this build?     (code: `testable`)
 *   6. has production use been approved?    (database)
 *
 * A saved key therefore produces `CONFIGURED`, never `CONNECTED`.
 */

export type IntegrationState = IntegrationStatus | "PENDING_VERIFICATION" | "BLOCKED";

export interface IntegrationHealthEntry {
  readonly provider: string;
  readonly name: string;
  readonly category: IntegrationDefinition["category"];
  readonly purpose: string;
  readonly documentationPath: string | null;
  readonly connectMode: IntegrationDefinition["connectMode"];
  /** Effective state, derived from environment and operator records. */
  readonly status: IntegrationState;
  /** The status an operator recorded, before environment reconciliation. */
  readonly recordedStatus: IntegrationStatus | null;
  readonly requiredEnv: readonly { readonly key: string; readonly present: boolean }[];
  /** Names only. No value ever leaves the server. */
  readonly secretEnv: readonly string[];
  readonly configuration: Readonly<Record<string, unknown>>;
  readonly testable: boolean;
  readonly lastCheckedAt: string | null;
  readonly lastSuccessAt: string | null;
  readonly lastErrorCategory: string | null;
  readonly productionApprovedAt: string | null;
  readonly requiredAction: string;
  readonly notes: readonly string[];
}

function present(key: string): boolean {
  return Boolean(getEnv(key));
}

function missingEnv(definition: IntegrationDefinition): string[] {
  return definition.requiredEnv.filter((key) => !present(key));
}

/**
 * Reconciles the operator record with the current environment. Removing a
 * credential after a successful test downgrades a `CONNECTED` provider to
 * `DEGRADED` instead of leaving a stale green state.
 */
function effectiveStatus(
  definition: IntegrationDefinition,
  record: IntegrationRecord | undefined,
): { status: IntegrationState; notes: string[] } {
  const notes: string[] = [];
  const missing = missingEnv(definition);
  const recorded = record?.status ?? null;

  if (definition.provider === "source_registry") {
    return {
      status: "CONFIGURED",
      notes: [
        "Sources are governed in the source registry; activation is a separate review.",
      ],
    };
  }

  if (recorded === "DISABLED") return { status: "DISABLED", notes };
  if (recorded === "BLOCKED") return { status: "BLOCKED", notes };
  if (recorded === "DISCONNECTED") return { status: "DISCONNECTED", notes };

  if (recorded === "CONNECTED") {
    if (missing.length > 0) {
      notes.push(
        `Recorded as connected, but ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} no longer present.`,
      );
      return { status: "DEGRADED", notes };
    }
    return { status: "CONNECTED", notes };
  }

  if (recorded === "DEGRADED") {
    if (missing.length > 0) {
      notes.push(`Missing configuration: ${missing.join(", ")}.`);
    }
    return { status: "DEGRADED", notes };
  }

  if (missing.length === 0 && definition.requiredEnv.length > 0) {
    if (recorded === "PENDING_VERIFICATION") {
      notes.push("Configuration saved. No connection test has passed.");
      return { status: "PENDING_VERIFICATION", notes };
    }
    if (recorded === "CONFIGURED") return { status: "CONFIGURED", notes };
    notes.push("Environment variables are present. This is not a connection test.");
    return { status: "CONFIGURED", notes };
  }

  if (missing.length > 0) {
    notes.push(`Not configured. Missing: ${missing.join(", ")}.`);
  }
  return { status: "NOT_CONFIGURED", notes };
}

function requiredAction(
  definition: IntegrationDefinition,
  status: IntegrationState,
): string {
  switch (status) {
    case "NOT_CONFIGURED":
      return definition.requiredEnv.length === 0
        ? "No action required."
        : "Set the required environment variables.";
    case "CONFIGURED":
      return definition.testable
        ? "Run a connection test to verify the credentials."
        : "No connection test exists for this provider in this build.";
    case "PENDING_VERIFICATION":
      return "Run a connection test.";
    case "CONNECTED":
      return "None. Production use still needs explicit approval.";
    case "DEGRADED":
      return "Check the last error category and rerun the connection test.";
    case "DISCONNECTED":
      return "Reconnect or leave disconnected.";
    case "DISABLED":
      return "Enable when the provider is needed.";
    case "BLOCKED":
      return "Resolve the blocking issue recorded by the operator.";
    default:
      return "Review.";
  }
}

function toEntry(
  definition: IntegrationDefinition,
  record: IntegrationRecord | undefined,
): IntegrationHealthEntry {
  const { status, notes } = effectiveStatus(definition, record);
  return {
    provider: definition.provider,
    name: definition.name,
    category: definition.category,
    purpose: definition.purpose,
    documentationPath: definition.documentationPath,
    connectMode: definition.connectMode,
    status,
    recordedStatus: record?.status ?? null,
    requiredEnv: definition.requiredEnv.map((key) => ({ key, present: present(key) })),
    secretEnv: definition.secretEnv,
    configuration: record?.configuration ?? {},
    testable: definition.testable,
    lastCheckedAt: record?.lastCheckedAt?.toISOString() ?? null,
    lastSuccessAt: record?.lastSuccessAt?.toISOString() ?? null,
    lastErrorCategory: record?.lastErrorCategory ?? null,
    productionApprovedAt: record?.productionApprovedAt?.toISOString() ?? null,
    requiredAction: requiredAction(definition, status),
    notes,
  };
}

async function canViewIntegrations(db: Database, actor: Actor): Promise<void> {
  const access = await getReviewerAccess(db, actor);
  if (!access || access.status !== "active") {
    throw new AppError("Integration health requires an operator grant.", {
      code: "FORBIDDEN",
    });
  }
  const permitted =
    access.permissions.includes("security.oversight") ||
    access.permissions.includes("platform.operate");
  if (!permitted) {
    throw new AppError("This action requires security.oversight or platform.operate.", {
      code: "FORBIDDEN",
    });
  }
}

export async function listIntegrationHealth(
  db: Database,
  actor: Actor,
): Promise<IntegrationHealthEntry[]> {
  await canViewIntegrations(db, actor);
  const records = await db.select().from(integrationRecords);
  const byProvider = new Map(records.map((row) => [row.provider, row] as const));
  return INTEGRATION_CATALOGUE.map((definition) =>
    toEntry(definition, byProvider.get(definition.provider)),
  );
}

export async function getIntegrationHealth(
  db: Database,
  actor: Actor,
  provider: string,
): Promise<IntegrationHealthEntry> {
  await canViewIntegrations(db, actor);
  const definition = findIntegration(provider);
  if (!definition) throw new AppError("Unknown provider.", { code: "NOT_FOUND" });
  const [record] = await db
    .select()
    .from(integrationRecords)
    .where(eq(integrationRecords.provider, provider))
    .limit(1);
  return toEntry(definition, record);
}

/** Keys that must never be accepted into stored configuration. */
const FORBIDDEN_CONFIG_KEYS = [
  "secret",
  "token",
  "password",
  "key",
  "apikey",
  "authorization",
  "cookie",
  "session",
  "webhooksecret",
];

function assertNonSecretConfiguration(
  definition: IntegrationDefinition,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const allowed = new Map(definition.configFields.map((field) => [field.key, field]));
  const output: Record<string, unknown> = {};

  for (const [key, raw] of Object.entries(input)) {
    const normalised = key.toLowerCase().replace(/[_-]/g, "");
    if (FORBIDDEN_CONFIG_KEYS.some((forbidden) => normalised.includes(forbidden))) {
      throw new AppError(
        "Credentials are never stored here. Configure secrets in the environment.",
        { code: "BAD_REQUEST", details: { field: key } },
      );
    }
    const field = allowed.get(key);
    if (!field) {
      throw new AppError(`"${key}" is not a configuration field for this provider.`, {
        code: "BAD_REQUEST",
        details: { field: key },
      });
    }
    if (typeof raw !== "string" || raw.trim().length === 0) {
      throw new AppError(`"${field.label}" must be text.`, {
        code: "BAD_REQUEST",
        details: { field: key },
      });
    }
    const value = raw.trim();
    if (value.length > 200) {
      throw new AppError(`"${field.label}" is too long.`, {
        code: "BAD_REQUEST",
        details: { field: key },
      });
    }
    if (field.kind === "select" && field.options && !field.options.includes(value)) {
      throw new AppError(`Choose a valid ${field.label.toLowerCase()}.`, {
        code: "BAD_REQUEST",
        details: { field: key },
      });
    }
    if (/(sk_|pk_|flw|bearer|eyj)/i.test(value)) {
      throw new AppError(
        "That looks like a credential. Secrets belong in the environment.",
        { code: "BAD_REQUEST", details: { field: key } },
      );
    }
    output[key] = value;
  }
  return output;
}

export interface ConfigureIntegrationInput {
  readonly provider: string;
  readonly configuration: Record<string, unknown>;
}

/**
 * Saves non-secret configuration. Saving never marks a provider connected:
 * the row moves to `PENDING_VERIFICATION`, and only a passed test can promote
 * it.
 */
export async function configureIntegration(
  db: Database,
  actor: Actor,
  input: ConfigureIntegrationInput,
): Promise<IntegrationHealthEntry> {
  await requireReviewer(db, actor, "platform.operate");
  const definition = findIntegration(input.provider);
  if (!definition) throw new AppError("Unknown provider.", { code: "NOT_FOUND" });
  if (definition.configFields.length === 0) {
    throw new AppError("This provider has no configurable fields.", {
      code: "BAD_REQUEST",
    });
  }
  if (definition.provider === "paystack" || definition.provider === "flutterwave") {
    const requestedMode = input.configuration.mode;
    const payments = getPaymentStatus();
    if (requestedMode === "live" && !payments.liveEnabled) {
      throw new AppError("Live mode is disabled until billing is approved.", {
        code: "FORBIDDEN",
      });
    }
  }

  const configuration = assertNonSecretConfiguration(definition, input.configuration);
  const now = new Date();

  const row = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(integrationRecords)
      .where(eq(integrationRecords.provider, definition.provider))
      .limit(1);

    const status: IntegrationStatus = "PENDING_VERIFICATION";
    if (existing) {
      const [updated] = await tx
        .update(integrationRecords)
        .set({ configuration, status, configuredAt: now, updatedAt: now })
        .where(eq(integrationRecords.provider, definition.provider))
        .returning();
      if (!updated)
        throw new AppError("Integration update failed.", { code: "INTERNAL" });
      return updated;
    }
    const [inserted] = await tx
      .insert(integrationRecords)
      .values({
        provider: definition.provider,
        category: definition.category,
        status,
        configuration,
        configuredAt: now,
      })
      .returning();
    if (!inserted) throw new AppError("Integration insert failed.", { code: "INTERNAL" });
    return inserted;
  });

  await recordAuditEvent(db, {
    eventType: "integration.configuration_saved",
    entityType: "integration",
    entityRef: definition.provider,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: {
      provider: definition.provider,
      fields: Object.keys(configuration).sort(),
    },
  });

  return toEntry(definition, row);
}

export type ConnectionTestOutcome =
  | { readonly ok: true; readonly detail: string }
  | {
      readonly ok: false;
      readonly errorCategory:
        | "not_configured"
        | "unsupported"
        | "unauthorized"
        | "network_error"
        | "unexpected_response";
      readonly detail: string;
    };

/** Injected only by tests; production uses the platform fetch. */
export type FetchLike = (
  input: string,
  init?: { method?: string; headers?: Record<string, string>; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number }>;

const TEST_TIMEOUT_MS = 8_000;

async function probe(
  url: string,
  secretKey: string | undefined,
  fetchImpl: FetchLike,
): Promise<ConnectionTestOutcome> {
  if (!secretKey) {
    return {
      ok: false,
      errorCategory: "not_configured",
      detail: "The secret key is not present in the environment.",
    };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${secretKey}` },
      signal: controller.signal,
    });
    if (response.ok)
      return { ok: true, detail: "The provider accepted the credentials." };
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        errorCategory: "unauthorized",
        detail: `The provider rejected the credentials (${response.status}).`,
      };
    }
    return {
      ok: false,
      errorCategory: "unexpected_response",
      detail: `The provider returned ${response.status}.`,
    };
  } catch {
    return {
      ok: false,
      errorCategory: "network_error",
      detail: "The provider could not be reached from this environment.",
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface ConnectionTestDeps {
  readonly fetchImpl?: FetchLike | undefined;
}

/**
 * Runs a real connection test where one exists.
 *
 * Only a passed test sets `CONNECTED` and `lastSuccessAt`. A failed test records
 * `DEGRADED` with an error category and leaves the previous success timestamp
 * alone, so history is not rewritten.
 */
export async function runConnectionTest(
  db: Database,
  actor: Actor,
  provider: string,
  deps: ConnectionTestDeps = {},
): Promise<{
  readonly entry: IntegrationHealthEntry;
  readonly outcome: ConnectionTestOutcome;
}> {
  await requireReviewer(db, actor, "platform.operate");
  const definition = findIntegration(provider);
  if (!definition) throw new AppError("Unknown provider.", { code: "NOT_FOUND" });
  if (!definition.testable) {
    throw new AppError("No connection test exists for this provider in this build.", {
      code: "BAD_REQUEST",
    });
  }

  const fetchImpl: FetchLike = deps.fetchImpl ?? ((input, init) => fetch(input, init));
  let outcome: ConnectionTestOutcome;

  if (definition.provider === "postgres") {
    const ping = await pingDatabase();
    outcome = ping.ok
      ? { ok: true, detail: "Database query succeeded." }
      : { ok: false, errorCategory: "network_error", detail: "Database ping failed." };
  } else if (definition.provider === "paystack") {
    outcome = await probe(
      "https://api.paystack.co/balance",
      getEnv("PAYSTACK_SECRET_KEY"),
      fetchImpl,
    );
  } else if (definition.provider === "flutterwave") {
    outcome = await probe(
      "https://api.flutterwave.com/v3/balances",
      getEnv("FLUTTERWAVE_SECRET_KEY"),
      fetchImpl,
    );
  } else {
    outcome = {
      ok: false,
      errorCategory: "unsupported",
      detail: "No connection test exists for this provider.",
    };
  }

  const now = new Date();
  const row = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(integrationRecords)
      .where(eq(integrationRecords.provider, provider))
      .limit(1);

    const base = {
      lastCheckedAt: now,
      verifiedByUserId: actor.userId,
      updatedAt: now,
    };
    const values = outcome.ok
      ? {
          ...base,
          status: "CONNECTED" as const,
          lastSuccessAt: now,
          lastErrorCategory: null,
        }
      : {
          ...base,
          status: "DEGRADED" as const,
          lastErrorCategory: outcome.errorCategory,
        };

    if (existing) {
      const [updated] = await tx
        .update(integrationRecords)
        .set(values)
        .where(eq(integrationRecords.provider, provider))
        .returning();
      if (!updated)
        throw new AppError("Integration update failed.", { code: "INTERNAL" });
      return updated;
    }
    const [inserted] = await tx
      .insert(integrationRecords)
      .values({
        provider,
        category: definition.category,
        ...values,
      })
      .returning();
    if (!inserted) throw new AppError("Integration insert failed.", { code: "INTERNAL" });
    return inserted;
  });

  await recordAuditEvent(db, {
    eventType: outcome.ok ? "integration.test_passed" : "integration.test_failed",
    entityType: "integration",
    entityRef: provider,
    actorType: "user",
    actorUserId: actor.userId,
    result: outcome.ok ? "success" : "failure",
    metadata: outcome.ok
      ? { provider }
      : { provider, errorCategory: outcome.errorCategory },
  });

  return { entry: toEntry(definition, row), outcome };
}

export async function disconnectIntegration(
  db: Database,
  actor: Actor,
  provider: string,
): Promise<IntegrationHealthEntry> {
  await requireReviewer(db, actor, "platform.operate");
  const definition = findIntegration(provider);
  if (!definition) throw new AppError("Unknown provider.", { code: "NOT_FOUND" });

  const now = new Date();
  const [row] = await db
    .update(integrationRecords)
    .set({ status: "DISCONNECTED", updatedAt: now })
    .where(eq(integrationRecords.provider, provider))
    .returning();
  if (!row)
    throw new AppError("This provider has no saved configuration.", {
      code: "NOT_FOUND",
    });

  await recordAuditEvent(db, {
    eventType: "integration.disconnected",
    entityType: "integration",
    entityRef: provider,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { provider },
  });
  return toEntry(definition, row);
}

/**
 * Approves production use. Refused unless a connection test has passed and the
 * provider is currently connected; an approval cannot be granted on a hunch.
 */
export async function approveProductionUse(
  db: Database,
  actor: Actor,
  provider: string,
): Promise<IntegrationHealthEntry> {
  await requireReviewer(db, actor, "platform.operate");
  await requireReviewer(db, actor, "security.oversight");
  const definition = findIntegration(provider);
  if (!definition) throw new AppError("Unknown provider.", { code: "NOT_FOUND" });

  const [record] = await db
    .select()
    .from(integrationRecords)
    .where(eq(integrationRecords.provider, provider))
    .limit(1);
  if (!record)
    throw new AppError("No connection test has been recorded.", {
      code: "CONFLICT",
    });
  const entry = toEntry(definition, record);
  if (entry.status !== "CONNECTED" || !record.lastSuccessAt) {
    throw new AppError("A passed connection test is required first.", {
      code: "CONFLICT",
    });
  }

  const now = new Date();
  const [row] = await db
    .update(integrationRecords)
    .set({
      productionApprovedAt: now,
      productionApprovedByUserId: actor.userId,
      updatedAt: now,
    })
    .where(eq(integrationRecords.provider, provider))
    .returning();
  if (!row) throw new AppError("Integration update failed.", { code: "INTERNAL" });

  await recordAuditEvent(db, {
    eventType: "integration.production_approved",
    entityType: "integration",
    entityRef: provider,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { provider },
  });
  return toEntry(definition, row);
}

/** Payment safety summary for the security page. Never claims live readiness. */
export function paymentSafetySummary() {
  const payments = getPaymentStatus();
  return {
    mode: payments.mode,
    liveEnabled: payments.liveEnabled,
    safe: payments.safe,
    paystackConfigured: payments.paystack.configured,
    flutterwaveConfigured: payments.flutterwave.configured,
  };
}
