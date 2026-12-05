import { expect, test } from "@playwright/test";

/**
 * The AI console is internal and its provider leg is unconfigured in this
 * environment. These checks cover the gate and the honest "no key" answer; the
 * budget, verification and permission rules are exercised against the database.
 */
test.describe("admin intelligence console", () => {
  test("sends a signed-out visitor to sign in", async ({ page }) => {
    await page.goto("/admin/intelligence");
    await expect(page).toHaveURL(/\/login\?next=\/admin\/intelligence$/);
    await expect(page.locator("h1")).toContainText("Sign in");
  });

  test("refuses the status API without a session", async ({ request }) => {
    const response = await request.get("/api/v1/admin/intelligence");
    expect(response.status()).toBe(401);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(JSON.stringify(body)).not.toContain("GEMINI_API_KEY=");
  });

  test("refuses a live provider test without a session", async ({ request }) => {
    const response = await request.post("/api/v1/admin/intelligence/test");
    expect(response.status()).toBe(401);
  });

  test("is absent from the public sitemap", async ({ request }) => {
    const response = await request.get("/sitemap.xml");
    expect(response.ok()).toBe(true);
    expect(await response.text()).not.toContain("/admin");
  });
});
