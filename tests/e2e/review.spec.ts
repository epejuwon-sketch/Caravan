import { expect, test } from "@playwright/test";

/**
 * The review area is internal. These checks cover the gate, not the workflow:
 * the workflow itself is exercised against the database in the db suite.
 */
test.describe("review area", () => {
  test("sends a signed-out visitor to sign in", async ({ page }) => {
    await page.goto("/review");
    await expect(page).toHaveURL(/\/login\?next=\/review$/);
    await expect(page.locator("h1")).toContainText("Sign in");
  });

  test("sends a signed-out visitor on a detail page to sign in", async ({ page }) => {
    await page.goto("/review/opportunity/00000000-0000-4000-8000-000000000000");
    await expect(page).toHaveURL(/\/login\?next=/);
  });

  test("rejects an unknown subject type", async ({ page }) => {
    const response = await page.goto(
      "/review/unknown/00000000-0000-4000-8000-000000000000",
    );
    expect(response?.status()).toBe(404);
  });

  test("is absent from the public sitemap", async ({ request }) => {
    const response = await request.get("/sitemap.xml");
    expect(response.ok()).toBe(true);
    const body = await response.text();
    expect(body).not.toContain("/review");
  });
});
