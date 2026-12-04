import { describe, expect, it } from "vitest";

import { createApplicationRoute } from "@/app/api/v1/applications/[applicationId]/route";
import { createApplicationReviewRoute } from "@/app/api/v1/applications/[applicationId]/review/route";
import { createApplicationReviewQueueRoute } from "@/app/api/v1/applications/review-queue/route";
import { createSubmitRoute } from "@/app/api/v1/applications/[applicationId]/submit/route";
import { createApplicationsRoute } from "@/app/api/v1/applications/route";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";

type FailureBody = { ok: boolean; error: { code: string; message: string } };

const UNREACHABLE_DB = (() => {
  throw new Error("The database must not be reached before authorisation.");
}) as unknown as () => Database;

const NO_ACTOR = async () => null;

const ACTOR: () => Promise<Actor> = async () => ({
  userId: "11111111-1111-4111-8111-111111111111",
  email: "applicant@example.com",
  displayName: null,
  status: "active",
  emailVerified: true,
  sessionId: "22222222-2222-4222-8222-222222222222",
  sessionExpiresAt: new Date(Date.now() + 60_000),
});

const PARAMS = {
  params: Promise.resolve({ applicationId: "33333333-3333-4333-8333-333333333333" }),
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

describe("application API authorisation boundary", () => {
  it("refuses the application list without a session", async () => {
    const route = createApplicationsRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(request("http://localhost/api/v1/applications"));
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("refuses starting an application without a session", async () => {
    const route = createApplicationsRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/applications", {
        method: "POST",
        body: { opportunityId: "44444444-4444-4444-8444-444444444444" },
      }),
    );
    expect(response.status).toBe(401);
  });

  it("refuses a workspace read without a session", async () => {
    const route = createApplicationRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(
      request("http://localhost/api/v1/applications/x"),
      PARAMS,
    );
    expect(response.status).toBe(401);
  });

  it("refuses a workspace patch without a session", async () => {
    const route = createApplicationRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.PATCH(
      request("http://localhost/api/v1/applications/x", {
        method: "PATCH",
        body: { reference: "FUND-1" },
      }),
      PARAMS,
    );
    expect(response.status).toBe(401);
  });

  it("refuses reviewer routes without a session", async () => {
    const review = createApplicationReviewRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const queue = createApplicationReviewQueueRoute({
      actor: NO_ACTOR,
      db: UNREACHABLE_DB,
    });

    expect(
      (await review.GET(request("http://localhost/api/v1/applications/x/review"), PARAMS))
        .status,
    ).toBe(401);
    expect(
      (await queue.GET(request("http://localhost/api/v1/applications/review-queue")))
        .status,
    ).toBe(401);
  });

  it("rejects a cross-site application write", async () => {
    const route = createApplicationsRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/applications", {
        method: "POST",
        origin: "https://evil.example.com",
        body: { opportunityId: "44444444-4444-4444-8444-444444444444" },
      }),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
  });

  it("rejects an invalid payload before any database work", async () => {
    const route = createApplicationsRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      request("http://localhost/api/v1/applications", {
        method: "POST",
        origin: "http://localhost",
        body: { opportunityId: "not-a-uuid" },
      }),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("BAD_REQUEST");
  });

  it("rejects a submission that does not confirm the act", async () => {
    const submit = createSubmitRoute({ actor: ACTOR, db: UNREACHABLE_DB });
    const response = await submit.POST(
      request("http://localhost/api/v1/applications/x/submit", {
        method: "POST",
        origin: "http://localhost",
        body: { reference: "FUND-1" },
      }),
      PARAMS,
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("BAD_REQUEST");
  });
});
