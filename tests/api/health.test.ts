import { describe, expect, it } from "vitest";

import { GET } from "@/app/api/health/route";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe("GET /api/health", () => {
  it("returns 200 with an UP liveness payload", async () => {
    const response = await GET(new Request("http://localhost/api/health"));
    const body = (await response.json()) as {
      ok: boolean;
      data: { status: string; service: { name: string } };
      requestId: string;
    };

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data.status).toBe("UP");
    expect(body.data.service.name).toBe("CARAVAN");
    expect(body.requestId).toMatch(UUID);
    expect(response.headers.get("x-request-id")).toBe(body.requestId);
  });

  it("echoes a valid inbound request id", async () => {
    const response = await GET(
      new Request("http://localhost/api/health", {
        headers: { "x-request-id": "trace-abc" },
      }),
    );
    const body = (await response.json()) as { requestId: string };
    expect(body.requestId).toBe("trace-abc");
  });

  it("never returns configuration or credentials", async () => {
    const response = await GET(new Request("http://localhost/api/health"));
    const text = await response.text();
    expect(text).not.toContain("DATABASE_URL");
    expect(text).not.toContain("postgres");
    expect(text).not.toContain("password");
  });

  it("does not touch the database", async () => {
    // Liveness must answer even when DATABASE_URL points nowhere.
    const original = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "postgresql://nobody:nothing@127.0.0.1:1/missing";
    try {
      const response = await GET(new Request("http://localhost/api/health"));
      expect(response.status).toBe(200);
    } finally {
      if (original === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = original;
    }
  });
});
