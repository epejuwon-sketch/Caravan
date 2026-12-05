import { afterEach, describe, expect, it } from "vitest";

import { GET } from "@/app/api/v1/integrations/ultron/opportunities/route";

const URL_UNDER_TEST =
  "https://caravan.example.com/api/v1/integrations/ultron/opportunities?limit=5";

function requestWith(authorization?: string): Request {
  const headers: Record<string, string> = { host: "caravan.example.com" };
  if (authorization) headers.authorization = authorization;
  return new Request(URL_UNDER_TEST, { headers });
}

interface ErrorBody {
  ok: boolean;
  error: { code: string };
}

afterEach(() => {
  delete process.env.ULTRON_SERVICE_TOKEN;
});

/**
 * These two paths are the whole security boundary of the feed: without a
 * configured credential the endpoint is off, and without the right credential
 * it is refused. Both are decided before the database is touched, so a
 * misconfigured deployment cannot be used to read the catalogue.
 */
describe("GET /api/v1/integrations/ultron/opportunities", () => {
  it("answers 503 when the integration is not configured", async () => {
    const response = await GET(requestWith(`Bearer ${"u".repeat(48)}`));
    expect(response.status).toBe(503);
    const body = (await response.json()) as ErrorBody;
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("NOT_CONFIGURED");
  });

  it("answers 401 when the credential is wrong", async () => {
    process.env.ULTRON_SERVICE_TOKEN = "u".repeat(48);
    const response = await GET(requestWith(`Bearer ${"x".repeat(48)}`));
    expect(response.status).toBe(401);
    const body = (await response.json()) as ErrorBody;
    expect(body.error.code).toBe("UNAUTHORIZED");
  });
});
