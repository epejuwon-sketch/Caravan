import { describe, expect, it } from "vitest";

import { createMfaRoute } from "@/app/api/v1/account/mfa/route";
import { createMfaActionRoute } from "@/app/api/v1/account/mfa/handlers";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";

type FailureBody = { ok: boolean; error: { code: string; message: string } };

const UNREACHABLE_DB = (() => {
  throw new Error("The database must not be reached before authorisation.");
}) as unknown as () => Database;

const NO_ACTOR = async () => null;
const ACTOR: () => Promise<Actor> = async () => ({
  userId: "11111111-1111-4111-8111-111111111111",
  email: "operator@example.com",
  displayName: null,
  status: "active",
  emailVerified: true,
  sessionId: "22222222-2222-4222-8222-222222222222",
  sessionExpiresAt: new Date(Date.now() + 60_000),
});

function request(
  url: string,
  options: { method?: string; body?: unknown; origin?: string } = {},
): Request {
  const headers: Record<string, string> = { host: "localhost" };
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.origin !== undefined) headers.origin = options.origin;
  return new Request(url, {
    method: options.method ?? "GET",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

describe("MFA API boundary", () => {
  it("refuses status and enrolment without a session", async () => {
    const route = createMfaRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const status = await route.GET(request("http://localhost/api/v1/account/mfa"));
    expect(status.status).toBe(401);
    const enrol = await route.POST(
      request("http://localhost/api/v1/account/mfa", { method: "POST", body: {} }),
    );
    expect(enrol.status).toBe(401);
  });

  it("refuses a cross-site enrolment", async () => {
    const route = createMfaRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/account/mfa", {
        method: "POST",
        body: {},
        origin: "https://evil.example",
      }),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(403);
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("refuses a malformed verification body before touching the database", async () => {
    const route = createMfaActionRoute(
      { actor: ACTOR, db: UNREACHABLE_DB },
      async () => ({ ok: true }),
    );
    const response = await route.POST(
      request("http://localhost/api/v1/account/mfa/verify", {
        method: "POST",
        body: { code: "1" },
      }),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("BAD_REQUEST");
  });

  it("requires a session for every action route", async () => {
    const route = createMfaActionRoute(
      { actor: NO_ACTOR, db: UNREACHABLE_DB },
      async () => ({ ok: true }),
    );
    const response = await route.POST(
      request("http://localhost/api/v1/account/mfa/confirm", {
        method: "POST",
        body: { code: "123456" },
      }),
    );
    expect(response.status).toBe(401);
  });
});
