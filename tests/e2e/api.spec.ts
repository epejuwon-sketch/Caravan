import { expect, test } from "@playwright/test";

test.describe("health endpoints", () => {
  test("liveness returns an UP payload", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.status()).toBe(200);

    const body = (await response.json()) as {
      ok: boolean;
      data: { status: string; service: { name: string } };
      requestId: string;
    };
    expect(body.ok).toBe(true);
    expect(body.data.status).toBe("UP");
    expect(body.data.service.name).toBe("CARAVAN");
    expect(body.requestId).toBeTruthy();
  });

  test("readiness answers truthfully with 200 or 503", async ({ request }) => {
    const response = await request.get("/api/health/ready");
    expect([200, 503]).toContain(response.status());
    expect(response.headers()["content-type"]).toContain("application/json");

    const body = (await response.json()) as {
      ok: boolean;
      data: { status: string; checks: Record<string, { state: string }> };
    };
    expect(["READY", "DEGRADED", "NOT_READY"]).toContain(body.data.status);
    expect(body.data.checks.database).toBeDefined();
    expect(body.data.checks.migrations).toBeDefined();
  });

  test("echoes a caller-supplied request id", async ({ request }) => {
    const response = await request.get("/api/health", {
      headers: { "x-request-id": "e2e-trace-1" },
    });
    expect(response.headers()["x-request-id"]).toBe("e2e-trace-1");

    const body = (await response.json()) as { requestId: string };
    expect(body.requestId).toBe("e2e-trace-1");
  });

  test("readiness never leaks the database connection string", async ({ request }) => {
    const response = await request.get("/api/health/ready");
    const text = await response.text();
    expect(text).not.toContain("postgresql://");
    expect(text).not.toContain("postgres://");
  });

  test("auth routes never issue a session without credentials", async ({ request }) => {
    const response = await request.get("/api/auth/session");
    expect(response.status()).toBe(200);

    const body = (await response.json()) as { user?: unknown } | null;
    expect(body?.user ?? null).toBeNull();

    const account = await request.get("/api/account");
    expect(account.status()).toBe(401);
    const failure = (await account.json()) as { error: { code: string } };
    expect(failure.error.code).toBe("UNAUTHORIZED");
  });
});

test.describe("security headers", () => {
  test("applies CSP and hardening headers to pages", async ({ request }) => {
    const response = await request.get("/");
    const headers = response.headers();

    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");

    const csp = headers["content-security-policy"] ?? "";
    const scriptSrc =
      csp
        .split(";")
        .map((part) => part.trim())
        .find((part) => part.startsWith("script-src")) ?? "";

    expect(scriptSrc).toContain("nonce-");
    expect(scriptSrc).toContain("'strict-dynamic'");
    // Styles still allow inline rules; scripts never do.
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  test("applies the same headers to API responses", async ({ request }) => {
    const response = await request.get("/api/health");
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  });

  test("does not advertise the framework", async ({ request }) => {
    const response = await request.get("/");
    expect(response.headers()["x-powered-by"]).toBeUndefined();
  });
});
