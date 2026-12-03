import { AppError } from "@/lib/errors";

export interface ClassifiedDatabaseError {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
}

const PG_ERROR_MESSAGES: Record<string, ClassifiedDatabaseError> = {
  "23505": {
    code: "UNIQUE_VIOLATION",
    message: "A record with that value already exists.",
    retryable: false,
  },
  "23503": {
    code: "FOREIGN_KEY_VIOLATION",
    message: "The referenced record does not exist.",
    retryable: false,
  },
  "23514": {
    code: "CHECK_VIOLATION",
    message: "The value violates a database constraint.",
    retryable: false,
  },
  "23502": {
    code: "NOT_NULL_VIOLATION",
    message: "A required value is missing.",
    retryable: false,
  },
  "40001": {
    code: "SERIALIZATION_FAILURE",
    message: "The transaction could not be completed. Retry.",
    retryable: true,
  },
  "40P01": {
    code: "DEADLOCK_DETECTED",
    message: "The transaction deadlocked. Retry.",
    retryable: true,
  },
  "42P01": {
    code: "UNDEFINED_TABLE",
    message: "A required database table is missing. Run migrations.",
    retryable: false,
  },
  "53300": {
    code: "TOO_MANY_CONNECTIONS",
    message: "The database is at its connection limit.",
    retryable: true,
  },
  "57P01": {
    code: "ADMIN_SHUTDOWN",
    message: "The database is shutting down.",
    retryable: true,
  },
  ECONNREFUSED: {
    code: "CONNECTION_REFUSED",
    message: "The database refused the connection.",
    retryable: true,
  },
  ETIMEDOUT: {
    code: "CONNECTION_TIMEOUT",
    message: "The database connection timed out.",
    retryable: true,
  },
};

export function postgresErrorCode(error: unknown): string | undefined {
  // Drizzle wraps driver errors, so the PostgreSQL code can be on the cause
  // chain rather than the error itself.
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (typeof current === "object" && current !== null && "code" in current) {
      const code = (current as { code?: unknown }).code;
      if (typeof code === "string") return code;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}

export function classifyDatabaseError(error: unknown): ClassifiedDatabaseError {
  const code = postgresErrorCode(error);
  if (code && PG_ERROR_MESSAGES[code]) return PG_ERROR_MESSAGES[code];
  if (error instanceof Error && error.message.includes("timeout")) {
    return {
      code: "CONNECTION_TIMEOUT",
      message: "The database connection timed out.",
      retryable: true,
    };
  }
  return {
    code: "DATABASE_ERROR",
    message: "The database operation failed.",
    retryable: false,
  };
}

/**
 * Maps database failures onto safe application errors. Constraint violations
 * become 409/400 so callers can react; everything else stays generic so a
 * driver message never reaches a client.
 */
export function toAppErrorFromDatabase(error: unknown): AppError {
  const classified = classifyDatabaseError(error);
  switch (classified.code) {
    case "UNIQUE_VIOLATION":
      return new AppError(classified.message, {
        code: "CONFLICT",
        cause: error,
      });
    case "FOREIGN_KEY_VIOLATION":
    case "CHECK_VIOLATION":
    case "NOT_NULL_VIOLATION":
      return new AppError(classified.message, {
        code: "BAD_REQUEST",
        cause: error,
      });
    case "UNDEFINED_TABLE":
      return new AppError(classified.message, {
        code: "DATABASE_UNAVAILABLE",
        cause: error,
      });
    default:
      return new AppError(classified.message, {
        code: "DATABASE_UNAVAILABLE",
        expose: classified.retryable,
        cause: error,
      });
  }
}
