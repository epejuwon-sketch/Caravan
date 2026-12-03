import { describe, expect, it } from "vitest";

import {
  AppError,
  ConfigurationError,
  DatabaseUnavailableError,
  toAppError,
} from "@/lib/errors";
import {
  classifyDatabaseError,
  postgresErrorCode,
  toAppErrorFromDatabase,
} from "@/modules/database/errors";

describe("AppError", () => {
  it("derives a status from the code", () => {
    expect(new AppError("x", { code: "NOT_FOUND" }).status).toBe(404);
    expect(new AppError("x", { code: "CONFLICT" }).status).toBe(409);
    expect(new AppError("x", { code: "NOT_CONFIGURED" }).status).toBe(503);
  });

  it("hides internal errors by default", () => {
    const error = new AppError("boom");
    expect(error.code).toBe("INTERNAL");
    expect(error.status).toBe(500);
    expect(error.expose).toBe(false);
  });

  it("exposes configuration and availability errors", () => {
    expect(new ConfigurationError("missing").expose).toBe(true);
    expect(new DatabaseUnavailableError().expose).toBe(true);
  });
});

describe("toAppError", () => {
  it("passes through AppError instances", () => {
    const original = new AppError("conflict", { code: "CONFLICT" });
    expect(toAppError(original)).toBe(original);
  });

  it("wraps unknown errors without exposing the message", () => {
    const wrapped = toAppError(new Error("database password rejected"));
    expect(wrapped.expose).toBe(false);
    expect(wrapped.message).not.toContain("password");
  });
});

describe("classifyDatabaseError", () => {
  it("maps unique violations to a conflict", () => {
    const classified = classifyDatabaseError({ code: "23505" });
    expect(classified.code).toBe("UNIQUE_VIOLATION");
    expect(classified.retryable).toBe(false);
    expect(toAppErrorFromDatabase({ code: "23505" }).status).toBe(409);
  });

  it("maps foreign key and check violations to bad requests", () => {
    expect(toAppErrorFromDatabase({ code: "23503" }).status).toBe(400);
    expect(toAppErrorFromDatabase({ code: "23514" }).status).toBe(400);
  });

  it("marks serialization failures as retryable", () => {
    expect(classifyDatabaseError({ code: "40001" }).retryable).toBe(true);
  });

  it("maps an unknown table to database unavailability", () => {
    expect(toAppErrorFromDatabase({ code: "42P01" }).code).toBe("DATABASE_UNAVAILABLE");
  });

  it("falls back safely for unknown errors", () => {
    const classified = classifyDatabaseError(new Error("socket hang up"));
    expect(classified.code).toBe("DATABASE_ERROR");
    expect(classified.retryable).toBe(false);
  });

  it("extracts a PostgreSQL error code", () => {
    expect(postgresErrorCode({ code: "23505" })).toBe("23505");
    expect(postgresErrorCode(new Error("x"))).toBeUndefined();
  });
});
