import { ENV_SPECS, type EnvClass, type EnvSpec } from "./env-spec";

export type EnvKeyState = "SET" | "MISSING" | "INVALID";

export interface EnvKeyStatus {
  readonly key: string;
  readonly classification: EnvClass;
  readonly state: EnvKeyState;
  readonly requiredNow: boolean;
  readonly reason?: string;
}

export interface EnvReport {
  readonly values: Readonly<Record<string, string | undefined>>;
  readonly statuses: readonly EnvKeyStatus[];
  readonly missingRequired: readonly string[];
  readonly invalid: readonly string[];
}

export class EnvValidationError extends Error {
  readonly keys: readonly string[];

  constructor(keys: readonly string[]) {
    super(
      `Missing or invalid environment variables: ${keys.join(", ")}. ` +
        "See .env.example and docs/DEVELOPMENT.md.",
    );
    this.name = "EnvValidationError";
    this.keys = keys;
  }
}

function resolveNodeEnv(source: Record<string, string | undefined>): string {
  return source.NODE_ENV ?? "development";
}

function isRequiredNow(spec: EnvSpec, nodeEnv: string): boolean {
  if (spec.classification === "REQUIRED") return true;
  if (spec.classification === "PRODUCTION_REQUIRED") return nodeEnv === "production";
  return false;
}

function validateValue(spec: EnvSpec, value: string): string | null {
  switch (spec.kind) {
    case "boolean":
      return value === "true" || value === "false" ? null : "must be 'true' or 'false'";
    case "integer":
      return /^\d+$/.test(value) ? null : "must be a non-negative integer";
    case "url": {
      try {
        const parsed = new URL(value);
        return parsed.protocol === "http:" || parsed.protocol === "https:"
          ? null
          : "must use http or https";
      } catch {
        return "must be a valid absolute URL";
      }
    }
    case "enum":
      return spec.allowedValues?.includes(value)
        ? null
        : `must be one of: ${spec.allowedValues?.join(", ") ?? ""}`;
    case "secret":
    case "string":
    default: {
      if (spec.pattern && !spec.pattern.test(value)) {
        return "does not match the expected format";
      }
      if (spec.key === "AUTH_SECRET" && value.length < 32) {
        return "must be at least 32 characters";
      }
      return null;
    }
  }
}

/**
 * Reads and validates the environment without throwing, so the process can
 * start and report exactly what is missing instead of crashing opaquely.
 */
export function readEnv(
  source: Record<string, string | undefined> = process.env,
): EnvReport {
  const nodeEnv = resolveNodeEnv(source);
  const values: Record<string, string | undefined> = {};
  const statuses: EnvKeyStatus[] = [];
  const missingRequired: string[] = [];
  const invalid: string[] = [];

  for (const spec of ENV_SPECS) {
    const requiredNow = isRequiredNow(spec, nodeEnv);
    const raw = source[spec.key];
    const trimmed = raw === undefined ? "" : raw.trim();

    if (trimmed.length === 0) {
      if (spec.defaultValue !== undefined) {
        values[spec.key] = spec.defaultValue;
        statuses.push({
          key: spec.key,
          classification: spec.classification,
          state: "SET",
          requiredNow,
          reason: "default applied",
        });
        continue;
      }

      values[spec.key] = undefined;
      statuses.push({
        key: spec.key,
        classification: spec.classification,
        state: "MISSING",
        requiredNow,
      });
      if (requiredNow) missingRequired.push(spec.key);
      continue;
    }

    const problem = validateValue(spec, trimmed);
    if (problem) {
      values[spec.key] = undefined;
      statuses.push({
        key: spec.key,
        classification: spec.classification,
        state: "INVALID",
        requiredNow,
        reason: problem,
      });
      invalid.push(spec.key);
      continue;
    }

    values[spec.key] = trimmed;
    statuses.push({
      key: spec.key,
      classification: spec.classification,
      state: "SET",
      requiredNow,
    });
  }

  return { values, statuses, missingRequired, invalid };
}

let cached: EnvReport | null = null;

export function getEnvReport(): EnvReport {
  cached ??= readEnv();
  return cached;
}

/** Test-only: clears the memoised report so a test can change the environment. */
export function resetEnvCache(): void {
  cached = null;
}

export function getEnv(key: string): string | undefined {
  return getEnvReport().values[key];
}

export function getBooleanEnv(key: string, fallback = false): boolean {
  const value = getEnv(key);
  if (value === undefined) return fallback;
  return value === "true";
}

export function getIntegerEnv(key: string, fallback: number): number {
  const value = getEnv(key);
  if (value === undefined) return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function isProduction(): boolean {
  return getEnv("NODE_ENV") === "production";
}

/** Throws when any of the named keys is not usable. Never includes values. */
export function requireEnv(...keys: string[]): void {
  const report = getEnvReport();
  const unusable = keys.filter((key) => report.values[key] === undefined);
  if (unusable.length > 0) {
    throw new EnvValidationError(unusable);
  }
}

function invalidRequiredKeys(report: EnvReport): string[] {
  return report.statuses
    .filter((status) => status.requiredNow && status.state === "INVALID")
    .map((status) => status.key);
}

export function assertRequiredConfiguration(): void {
  const report = getEnvReport();
  const unusable = [...report.missingRequired, ...invalidRequiredKeys(report)];
  if (unusable.length > 0) {
    throw new EnvValidationError(unusable);
  }
}

export function getEnvStatuses(): readonly EnvKeyStatus[] {
  return getEnvReport().statuses;
}

/** Public-safe view: keys, classification and presence only. */
export function getConfigReadiness(): {
  state: "READY" | "INCOMPLETE" | "INVALID";
  missingRequired: readonly string[];
  invalidRequired: readonly string[];
} {
  const report = getEnvReport();
  const invalidRequired = invalidRequiredKeys(report);
  if (invalidRequired.length > 0) {
    return {
      state: "INVALID",
      missingRequired: report.missingRequired,
      invalidRequired,
    };
  }
  if (report.missingRequired.length > 0) {
    return {
      state: "INCOMPLETE",
      missingRequired: report.missingRequired,
      invalidRequired: [],
    };
  }
  return { state: "READY", missingRequired: [], invalidRequired: [] };
}

export type DatabaseTransportSecurity = "TLS" | "INSECURE" | "NOT_CONFIGURED";

/**
 * Whether the configured connection is encrypted.
 *
 * A hosted database reached over the public internet without TLS exposes
 * credentials and personal data to anyone on the path, so the state is derived
 * from `sslmode` rather than assumed from the host name.
 */
export function databaseTransportSecurity(): DatabaseTransportSecurity {
  const url = getEnv("DATABASE_URL");
  if (!url) return "NOT_CONFIGURED";
  let mode: string | null = null;
  try {
    mode = new URL(url).searchParams.get("sslmode");
  } catch {
    return "INSECURE";
  }
  if (mode === "require" || mode === "verify-ca" || mode === "verify-full") return "TLS";
  return "INSECURE";
}

/**
 * Whether an unencrypted connection was acknowledged for this deployment.
 * The acknowledgement never changes the reported transport: a local
 * connection is still reported as INSECURE, it only stops blocking a launch.
 */
export function databaseTransportAcknowledged(): boolean {
  return getBooleanEnv("DATABASE_ALLOW_INSECURE", false);
}
