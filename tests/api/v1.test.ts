import { describe, expect, it } from "vitest";

import { createAssessmentRoute } from "@/app/api/v1/assessments/route";
import { GET as searchGET } from "@/app/api/v1/opportunities/route";
import { createSourcesRoute } from "@/app/api/v1/sources/route";
import { createDeleteRoute } from "@/app/api/v1/privacy/delete/route";
import { createExportRoute } from "@/app/api/v1/privacy/export/route";
import { createProfileRoute } from "@/app/api/v1/profiles/route";
import type { Database } from "@/modules/database/client";

type FailureBody = { ok: boolean; error: { code: string; message: string } };

const UNREACHABLE_DB = (() => {
  throw new Error("The database must not be reached before authorisation.");
}) as unknown as () => Database;

const NO_ACTOR = async () => null;

function jsonRequest(url: string, body?: unknown): Request {
  return new Request(url, {
    method: body === undefined ? "GET" : "PUT",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost",
      host: "localhost",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

describe("v1 API authorisation boundary", () => {
  it("refuses a profile read without a session, before touching the database", async () => {
    const route = createProfileRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(
      jsonRequest("http://localhost/api/v1/profiles?ownerType=individual"),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("refuses a profile write without a session", async () => {
    const route = createProfileRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.PUT(
      jsonRequest("http://localhost/api/v1/profiles", { ownerType: "individual" }),
    );
    expect(response.status).toBe(401);
  });

  it("refuses an assessment without a session", async () => {
    const route = createAssessmentRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.POST(
      jsonRequest("http://localhost/api/v1/assessments", {
        opportunityId: "11111111-1111-4111-8111-111111111111",
      }),
    );
    expect(response.status).toBe(401);
  });

  it("refuses a cross-site write", async () => {
    const route = createProfileRoute({
      actor: async () => ({
        userId: "11111111-1111-4111-8111-111111111111",
        email: "a@example.com",
        displayName: null,
        status: "active",
        emailVerified: true,
        sessionId: "22222222-2222-4222-8222-222222222222",
        sessionExpiresAt: new Date(Date.now() + 60_000),
      }),
      db: UNREACHABLE_DB,
    });
    const response = await route.PUT(
      new Request("http://localhost/api/v1/profiles", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example.com",
          host: "localhost",
        },
        body: JSON.stringify({ ownerType: "individual", applicantTypeSlug: "founders" }),
      }),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
  });

  it("rejects an invalid assessment payload before any database work", async () => {
    const route = createAssessmentRoute({
      actor: async () => ({
        userId: "11111111-1111-4111-8111-111111111111",
        email: "a@example.com",
        displayName: null,
        status: "active",
        emailVerified: true,
        sessionId: "22222222-2222-4222-8222-222222222222",
        sessionExpiresAt: new Date(Date.now() + 60_000),
      }),
      db: UNREACHABLE_DB,
    });
    const response = await route.POST(
      jsonRequest("http://localhost/api/v1/assessments", { opportunityId: "not-a-uuid" }),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(400);
    expect(body.error.code).toBe("BAD_REQUEST");
  });
});

describe("privacy endpoints", () => {
  const actor = async () => ({
    userId: "11111111-1111-4111-8111-111111111111",
    email: "a@example.com",
    displayName: null,
    status: "active" as const,
    emailVerified: true as const,
    sessionId: "22222222-2222-4222-8222-222222222222",
    sessionExpiresAt: new Date(Date.now() + 60_000),
  });

  it("refuses an export without a session, before touching the database", async () => {
    const route = createExportRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route(new Request("http://localhost/api/v1/privacy/export"));
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("refuses erasure without a session", async () => {
    const route = createDeleteRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route(
      new Request("http://localhost/api/v1/privacy/delete", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost",
          host: "localhost",
        },
        body: JSON.stringify({ confirm: "DELETE", reason: "I no longer need it." }),
      }),
    );
    expect(response.status).toBe(401);
  });

  it("refuses erasure without the typed confirmation", async () => {
    const route = createDeleteRoute({ actor, db: UNREACHABLE_DB });
    const response = await route(
      new Request("http://localhost/api/v1/privacy/delete", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost",
          host: "localhost",
        },
        body: JSON.stringify({ confirm: "delete", reason: "I no longer need it." }),
      }),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(400);
    expect(body.error.message).toContain("DELETE");
  });

  it("refuses erasure with a too-short reason", async () => {
    const route = createDeleteRoute({ actor, db: UNREACHABLE_DB });
    const response = await route(
      new Request("http://localhost/api/v1/privacy/delete", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost",
          host: "localhost",
        },
        body: JSON.stringify({ confirm: "DELETE", reason: "bye" }),
      }),
    );
    expect(response.status).toBe(400);
  });

  it("refuses a cross-site erasure", async () => {
    const route = createDeleteRoute({ actor, db: UNREACHABLE_DB });
    const response = await route(
      new Request("http://localhost/api/v1/privacy/delete", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "https://evil.example.com",
          host: "localhost",
        },
        body: JSON.stringify({ confirm: "DELETE", reason: "I no longer need it." }),
      }),
    );
    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});

describe("public search endpoint validation", () => {
  it("rejects an unknown category with 400 rather than an empty result", async () => {
    const response = await searchGET(
      new Request("http://localhost/api/v1/opportunities?category=bribes"),
    );
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(400);
    expect(body.ok).toBe(false);
  });

  it("rejects a malformed page size", async () => {
    const response = await searchGET(
      new Request("http://localhost/api/v1/opportunities?pageSize=1000"),
    );
    expect(response.status).toBe(400);
  });

  it("refuses the source registry without a session, before touching the database", async () => {
    const route = createSourcesRoute({ actor: NO_ACTOR, db: UNREACHABLE_DB });
    const response = await route.GET(jsonRequest("http://localhost/api/v1/sources"));
    const body = (await response.json()) as FailureBody;
    expect(response.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });
});
