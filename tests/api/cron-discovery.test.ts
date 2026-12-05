import { afterEach, describe, expect, it } from "vitest";

import { GET, HEAD, POST } from "@/app/api/cron/discovery/route";

const URL_UNDER_TEST = "https://caravan.example.com/api/cron/discovery";

function request(method: string, authorization?: string): Request {
  const headers: Record<string, string> = { host: "caravan.example.com" };
  if (authorization) headers.authorization = authorization;
  return new Request(URL_UNDER_TEST, { method, headers });
}

interface ErrorBody {
  ok: boolean;
  error: { code: string };
}

afterEach(() => {
  delete process.env.DISCOVERY_SCHEDULER_SECRET;
  delete process.env.DISCOVERY_ENABLED;
  delete process.env.DISCOVERY_ALLOW_NETWORK;
});

/**
 * The scheduler route is the only entry point that starts a run without a
 * signed-in user, so its whole security boundary is the credential. Both
 * refusals happen before the database is touched.
 */
describe("/api/cron/discovery", () => {
  it("answers 503 when no scheduler secret is configured", async () => {
    for (const method of ["GET", "POST"]) {
      const response = await (method === "GET"
        ? GET(request(method))
        : POST(request(method)));
      expect(response.status).toBe(503);
      const body = (await response.json()) as ErrorBody;
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe("NOT_CONFIGURED");
    }
  });

  it("refuses a secret shorter than 32 characters rather than accepting a weak one", async () => {
    process.env.DISCOVERY_SCHEDULER_SECRET = "too-short";
    const response = await GET(request("GET", "Bearer too-short"));
    expect(response.status).toBe(503);
    expect(((await response.json()) as ErrorBody).error.code).toBe("NOT_CONFIGURED");
  });

  it("answers 401 when the credential is missing or wrong", async () => {
    process.env.DISCOVERY_SCHEDULER_SECRET = "s".repeat(48);

    const missing = await GET(request("GET"));
    expect(missing.status).toBe(401);
    expect(((await missing.json()) as ErrorBody).error.code).toBe("UNAUTHORIZED");

    const wrong = await GET(request("GET", `Bearer ${"x".repeat(48)}`));
    expect(wrong.status).toBe(401);
    expect(((await wrong.json()) as ErrorBody).error.code).toBe("UNAUTHORIZED");

    const notBearer = await GET(request("GET", "Basic Zm9vOmJhcg=="));
    expect(notBearer.status).toBe(401);
  });

  it("accepts the credential and then reports discovery being switched off", async () => {
    process.env.DISCOVERY_SCHEDULER_SECRET = "s".repeat(48);

    const response = await POST(request("POST", `Bearer ${"s".repeat(48)}`));
    // The credential is accepted, so the refusal comes from the operator switch
    // that keeps discovery off, not from the scheduler boundary.
    expect(response.status).toBe(503);
    const body = (await response.json()) as ErrorBody;
    expect(body.error.code).toBe("NOT_CONFIGURED");
  });

  it("keeps the probe credential-only and starts nothing", async () => {
    process.env.DISCOVERY_SCHEDULER_SECRET = "s".repeat(48);
    const refused = await HEAD(request("HEAD", `Bearer ${"x".repeat(48)}`));
    expect(refused.status).toBe(401);
  });
});
