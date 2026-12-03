import { getEnv } from "@/modules/config/env";

type LogLevel = "debug" | "info" | "warn" | "error" | "silent";

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

const SECRET_PATTERNS: readonly [RegExp, string][] = [
  // postgres://user:password@host/db -> postgres://***@host/db
  [/(postgres(?:ql)?:\/\/)[^@\s]+@/gi, "$1***@"],
  // Paystack and Flutterwave key material
  [/\b(sk|pk)_(test|live)_[A-Za-z0-9]+/g, "$1_$2_***"],
  [/\bFLW[A-Z]+(?:[_-][A-Z]+)*-[A-Za-z0-9]+/g, "FLW_***"],
  // Bearer tokens and basic auth
  [/(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1***"],
  // Long opaque hex/base64 values often used as secrets
  [/\b[A-Fa-f0-9]{40,}\b/g, "***"],
  // key=value pairs for known secret names
  [
    /\b([A-Z_]*(?:SECRET|PASSWORD|TOKEN|API_KEY|ACCESS_KEY)[A-Z_]*)=("[^"]*"|\S+)/g,
    "$1=***",
  ],
];

export function redactString(input: string): string {
  return SECRET_PATTERNS.reduce(
    (text, [pattern, replacement]) => text.replace(pattern, replacement),
    input,
  );
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[truncated]";
  if (typeof value === "string") return redactString(value);
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
      // Stacks are developer-facing; keep the top frames only.
      stack: value.stack
        ? redactString(value.stack.split("\n").slice(0, 5).join("\n"))
        : undefined,
    };
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = redactValue(item, depth + 1);
    }
    return out;
  }
  return value;
}

function currentLevel(): LogLevel {
  const raw = getEnv("LOG_LEVEL");
  if (
    raw === "debug" ||
    raw === "info" ||
    raw === "warn" ||
    raw === "error" ||
    raw === "silent"
  ) {
    return raw;
  }
  return getEnv("NODE_ENV") === "production" ? "info" : "debug";
}

export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

export function createLogger(baseContext: Record<string, unknown> = {}): Logger {
  const emit = (
    level: LogLevel,
    message: string,
    context: Record<string, unknown> = {},
  ): void => {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[currentLevel()]) return;
    const entry = {
      level,
      time: new Date().toISOString(),
      message: redactString(message),
      ...(redactValue({ ...baseContext, ...context }) as Record<string, unknown>),
    };
    const line = JSON.stringify(entry);
    if (level === "error") process.stderr.write(`${line}\n`);
    else process.stdout.write(`${line}\n`);
  };

  return {
    debug: (message, context) => emit("debug", message, context),
    info: (message, context) => emit("info", message, context),
    warn: (message, context) => emit("warn", message, context),
    error: (message, context) => emit("error", message, context),
  };
}

export const logger: Logger = createLogger({ service: "caravan" });
