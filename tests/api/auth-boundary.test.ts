import { describe, expect, it } from "vitest";

import { GET, POST } from "@/app/api/auth/[...nextauth]/route";

type FailureBody = {
  ok: boolean;
  error: { code: string; message: string; requestId: string };
};

describe("auth boundary without a usable configuration", () => {
  it("responds 503 instead of pretending to authenticate", async () => {
    const response = await GET(new Request("http://localhost/api/auth/session"));
    const body = (await response.json()) as FailureBody;

    expect(response.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("NOT_CONFIGURED");
    expect(body.error.message).toMatch(/not configured/i);
  });

  it("applies the same rule to POST", async () => {
    const response = await POST(
      new Request("http://localhost/api/auth/signin", { method: "POST" }),
    );
    expect(response.status).toBe(503);
  });

  it("includes a request id for correlation", async () => {
    const response = await GET(
      new Request("http://localhost/api/auth/session", {
        headers: { "x-request-id": "auth-trace-1" },
      }),
    );
    const body = (await response.json()) as FailureBody;
    expect(body.error.requestId).toBe("auth-trace-1");
  });

  it("does not leak internal details", async () => {
    const response = await GET(new Request("http://localhost/api/auth/session"));
    const text = await response.text();
    expect(text).not.toContain("stack");
    expect(text).not.toContain("AUTH_SECRET=");
  });
});
