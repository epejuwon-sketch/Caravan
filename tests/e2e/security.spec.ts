import { expect, test } from "@playwright/test";

test.describe("account security boundary", () => {
  test("sends a signed-out visitor to the login page", async ({ page }) => {
    await page.goto("/account/security");
    await expect(page).toHaveURL(/\/login\?next=\/account\/security/);
  });

  test("the MFA API answers 401 instead of redirecting", async ({ request }) => {
    const response = await request.get("/api/v1/account/mfa");
    expect(response.status()).toBe(401);
    const body = (await response.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  test("refuses a cross-site enrolment attempt", async ({ request }) => {
    const response = await request.post("/api/v1/account/mfa", {
      headers: { origin: "https://evil.example" },
      data: {},
    });
    expect([401, 403]).toContain(response.status());
  });
});

test.describe("scheduler boundary", () => {
  test("refuses an unauthenticated caller and starts nothing", async ({ request }) => {
    const response = await request.get("/api/cron/discovery");
    // Unset secret answers 503, a set one answers 401. Either way the caller
    // learns nothing and no run starts.
    expect([401, 503]).toContain(response.status());
    const body = (await response.json()) as { ok: boolean; error: { code: string } };
    expect(body.ok).toBe(false);
    expect(["NOT_CONFIGURED", "UNAUTHORIZED"]).toContain(body.error.code);
  });

  test("refuses a guessed bearer token", async ({ request }) => {
    const response = await request.post("/api/cron/discovery", {
      headers: { authorization: `Bearer ${"x".repeat(48)}` },
    });
    expect([401, 503]).toContain(response.status());
  });
});

test.describe("readiness report", () => {
  test("publishes the security checks with an explicit state", async ({ request }) => {
    const response = await request.get("/api/health/ready");
    const body = (await response.json()) as {
      data: { checks: Record<string, { state: string }> };
    };
    expect(response.status()).toBeLessThan(600);
    for (const key of ["rateLimit", "mfa", "scheduler"]) {
      expect(body.data.checks[key]?.state).toBeTruthy();
    }
    expect(body.data.checks.rateLimit?.state).toBe("NOT_CONFIGURED");
    expect(body.data.checks.scheduler?.state).toBe("NOT_CONFIGURED");
  });

  test("the status page lists rate limits, second factor and scheduled jobs", async ({
    page,
  }) => {
    await page.goto("/status");
    for (const label of ["Rate limits", "Second factor", "Scheduled jobs"]) {
      await expect(page.getByRole("rowheader", { name: label })).toBeVisible();
    }
  });

  test("reports a memory rate-limit backend as not configured for scale", async ({
    page,
  }) => {
    await page.goto("/status");
    const row = page.getByRole("row", { name: /Rate limits/ });
    await expect(row).toContainText("Backend: memory");
    await expect(row).toContainText("per process");
  });
});
