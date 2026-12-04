export type AppErrorCode =
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "CONFIGURATION_ERROR"
  | "DATABASE_UNAVAILABLE"
  | "NOT_CONFIGURED"
  | "INTERNAL";

const DEFAULT_STATUS: Record<AppErrorCode, number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  CONFIGURATION_ERROR: 500,
  DATABASE_UNAVAILABLE: 503,
  NOT_CONFIGURED: 503,
  INTERNAL: 500,
};

export interface AppErrorOptions {
  readonly code?: AppErrorCode;
  readonly status?: number;
  readonly expose?: boolean;
  readonly details?: Record<string, unknown>;
  readonly cause?: unknown;
}

/**
 * Errors safe to serialise to a client. Anything not raised as an AppError is
 * treated as internal and replaced with a generic message.
 */
export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  readonly expose: boolean;
  readonly details?: Record<string, unknown>;

  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "AppError";
    this.code = options.code ?? "INTERNAL";
    this.status = options.status ?? DEFAULT_STATUS[this.code];
    this.expose = options.expose ?? this.code !== "INTERNAL";
    if (options.details !== undefined) this.details = options.details;
  }
}

export class ConfigurationError extends AppError {
  constructor(message: string, cause?: unknown) {
    super(message, { code: "CONFIGURATION_ERROR", expose: true, cause });
    this.name = "ConfigurationError";
  }
}

export class DatabaseUnavailableError extends AppError {
  constructor(message = "Database is unavailable.", cause?: unknown) {
    super(message, { code: "DATABASE_UNAVAILABLE", expose: true, cause });
    this.name = "DatabaseUnavailableError";
  }
}

export function isAppError(value: unknown): value is AppError {
  return value instanceof AppError;
}

export function toAppError(value: unknown): AppError {
  if (isAppError(value)) return value;
  if (value instanceof Error && value.name === "RateLimitStoreUnavailableError") {
    return new AppError(
      "Request protection is unavailable, so the request was refused.",
      { code: "DATABASE_UNAVAILABLE", details: { retryAfterSeconds: 30 }, cause: value },
    );
  }
  return new AppError("An unexpected error occurred.", {
    code: "INTERNAL",
    expose: false,
    cause: value,
  });
}
