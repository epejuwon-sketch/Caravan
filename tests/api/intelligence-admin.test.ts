import { describe, expect, it } from "vitest";

import { createAdminIntelligenceRoute } from "@/app/api/v1/admin/intelligence/route";
import { createAdminIntelligenceTestRoute } from "@/app/api/v1/admin/intelligence/test/route";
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

function request(url: string, method = "GET"): Request {
  return new Request(url, { method, headers: { host: "localhost" } });
}

describe("admin intelligence API boundary", () => {
  it("refuses the provider status without a session", async () => {
    const route = createAdminIntelligenceRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(
      request("http://localhost/api/v1/admin/intelligence"),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("refuses a provider test without a session", async () => {
    const route = createAdminIntelligenceTestRoute({
      actor: NO_ACTOR,
      db: UNREACHABLE_DB,
    });
    const response = await route.POST(
      request("http://localhost/api/v1/admin/intelligence/test", "POST"),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("refuses a provider test from a cross-origin caller", async () => {
    const route = createAdminIntelligenceTestRoute({
      actor: ACTOR,
      db: UNREACHABLE_DB,
    });
    const response = await route.POST(
      new Request("http://localhost/api/v1/admin/intelligence/test", {
        method: "POST",
        headers: { host: "localhost", origin: "https://attacker.test" },
      }),
    );
    expect(response.status).toBe(403);
  });
});
