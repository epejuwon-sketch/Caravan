import { describe, expect, it } from "vitest";

import { createReadinessRoute } from "@/app/api/v1/readiness/route";
import { createReadinessClaimRoute } from "@/app/api/v1/readiness/claims/route";
import { createActionsRoute } from "@/app/api/v1/actions/route";
import { createActionPlanRoute } from "@/app/api/v1/actions/plan/route";
import type { Database } from "@/modules/database/client";

type FailureBody = { ok: boolean; error: { code: string; message: string } };

const UNREACHABLE_DB = (() => {
  throw new Error("The database must not be reached before authorisation.");
}) as unknown as () => Database;

const NO_ACTOR = async () => null;

const ACTOR = async () => ({
  userId: "11111111-1111-4111-8111-111111111111",
  email: "a@example.com",
  displayName: null,
  status: "active" as const,
  emailVerified: true as const,
  sessionId: "22222222-2222-4222-8222-222222222222",
  sessionExpiresAt: new Date(Date.now() + 60_000),
});

function jsonRequest(
  url: string,
  body: unknown,
  method = "POST",
  origin = "http://localhost",
): Request {
  return new Request(url, {
    method,
    headers: { "content-type": "application/json", origin, host: "localhost" },
    body: JSON.stringify(body),
  });
}

describe("readiness API boundary", () => {
  it("refuses a readiness assessment without a session", async () => {
    const route = createReadinessRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      jsonRequest("http://localhost/api/v1/readiness", {}),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("refuses a readiness list without a session", async () => {
    const route = createReadinessRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(new Request("http://localhost/api/v1/readiness"));
    expect(response.status).toBe(401);
  });

  it("refuses a cross-site claim before validating the body", async () => {
    const route = createReadinessClaimRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      jsonRequest(
        "http://localhost/api/v1/readiness/claims",
        { requirementCode: "preparation.proposal", status: "provided" },
        "POST",
        "https://evil.example",
      ),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it("refuses a malformed claim", async () => {
    const route = createReadinessClaimRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      jsonRequest("http://localhost/api/v1/readiness/claims", {
        requirementCode: "NOT VALID",
        status: "ready",
      }),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("BAD_REQUEST");
  });

  it("refuses an action list without a session", async () => {
    const route = createActionsRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(new Request("http://localhost/api/v1/actions"));
    expect(response.status).toBe(401);
  });

  it("refuses an action plan without a session", async () => {
    const route = createActionPlanRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      jsonRequest("http://localhost/api/v1/actions/plan", {
        opportunityId: "11111111-1111-4111-8111-111111111111",
      }),
    );
    expect(response.status).toBe(401);
  });

  it("rejects a plan request without a valid opportunity id once signed in", async () => {
    const route = createActionPlanRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      jsonRequest("http://localhost/api/v1/actions/plan", { opportunityId: "nope" }),
    );
    expect(response.status).toBe(400);
  });
});
