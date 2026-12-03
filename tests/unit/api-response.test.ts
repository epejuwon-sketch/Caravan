import { describe, expect, it } from "vitest";

import { jsonError, jsonOk } from "@/lib/api-response";
import { AppError } from "@/lib/errors";

describe("jsonOk", () => {
  it("wraps data in the success envelope", async () => {
    const response = jsonOk({ status: "UP" }, "req-1");
    const body = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(body).toEqual({
      ok: true,
      data: { status: "UP" },
      requestId: "req-1",
    });
  });
});

describe("jsonError", () => {
  it("exposes the message of an explicit AppError", async () => {
    const response = jsonError(
      new AppError("Authentication is not configured.", {
        code: "NOT_CONFIGURED",
        expose: true,
      }),
      "req-2",
    );
    const body = (await response.json()) as {
      ok: boolean;
      error: { code: string; message: string; requestId: string };
    };

    expect(response.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("NOT_CONFIGURED");
    expect(body.error.message).toContain("not configured");
    expect(body.error.requestId).toBe("req-2");
  });

  it("never leaks the message of an unexpected error", async () => {
    const response = jsonError(new Error("postgres://user:pw@host/db failed"), "req-3");
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(text).not.toContain("pw@");
    expect(text).toContain("An unexpected error occurred.");
  });

  it("marks error responses as non-cacheable", async () => {
    const response = jsonError(new AppError("bad", { code: "BAD_REQUEST" }), "req-4");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });
});
