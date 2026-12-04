import { describe, expect, it } from "vitest";

import { createPlatformAuditRoute } from "@/app/api/v1/admin/audit/route";
import { createIntegrationTestRoute } from "@/app/api/v1/admin/integrations/[provider]/test/route";
import { createReadinessDecisionRoute } from "@/app/api/v1/admin/readiness/[claimId]/decision/route";
import { createOrganisationsRoute } from "@/app/api/v1/organisations/route";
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

const PROVIDER_PARAMS = { params: Promise.resolve({ provider: "paystack" }) };
const CLAIM_PARAMS = {
  params: Promise.resolve({ claimId: "33333333-3333-4333-8333-333333333333" }),
};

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

describe("administration API authorisation boundary", () => {
  it("refuses the platform audit without a session", async () => {
    const route = createPlatformAuditRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(request("http://localhost/api/v1/admin/audit"));
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("refuses an integration test without a session", async () => {
    const route = createIntegrationTestRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/admin/integrations/paystack/test", {
        method: "POST",
      }),
      PROVIDER_PARAMS,
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("refuses a readiness decision without a session", async () => {
    const route = createReadinessDecisionRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/admin/readiness/x/decision", {
        method: "POST",
        body: { decision: "approved", note: "Reviewed the submitted evidence." },
      }),
      CLAIM_PARAMS,
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("refuses a cross-site integration test", async () => {
    const route = createIntegrationTestRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/admin/integrations/paystack/test", {
        method: "POST",
        origin: "https://attacker.example",
      }),
      PROVIDER_PARAMS,
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(403);
    expect(body.error.code).toBe("FORBIDDEN");
  });

  it("validates a readiness decision before reaching the database", async () => {
    const route = createReadinessDecisionRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/admin/readiness/x/decision", {
        method: "POST",
        body: { decision: "approved", note: "short" },
      }),
      CLAIM_PARAMS,
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("BAD_REQUEST");
  });

  it("refuses the organisation list without a session", async () => {
    const route = createOrganisationsRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(request("http://localhost/api/v1/organisations"));
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });
});
