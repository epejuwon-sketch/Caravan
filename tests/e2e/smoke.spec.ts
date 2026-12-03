import { expect, test } from "@playwright/test";

test.describe("public shell", () => {
  test("home page explains what the foundation build is", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Funding opportunities",
    );
    await expect(page.getByRole("link", { name: "CARAVAN home" })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Seven steps, and which ones exist today" }),
    ).toBeVisible();
    await expect(
      page
        .getByText("CARAVAN does not award funding or guarantee application success")
        .first(),
    ).toBeVisible();
    await expect(page.getByText("Foundation build").first()).toBeVisible();
  });

  test("has exactly one h1 per page", async ({ page }) => {
    for (const path of ["/", "/status"]) {
      await page.goto(path);
      await expect(page.locator("h1")).toHaveCount(1);
    }
  });

  test("skip link becomes visible on keyboard focus", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
  });

  test("primary navigation reaches a public page", async ({ page }) => {
    await page.goto("/");
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link", { name: "About" })
      .click();

    await expect(page).toHaveURL(/\/about$/);
    await expect(
      page.getByRole("heading", { name: "A funding platform built on evidence" }),
    ).toBeVisible();
  });

  test("footer reaches the operational status page", async ({ page }) => {
    await page.goto("/");
    await page
      .getByRole("contentinfo")
      .getByRole("navigation", { name: "Footer" })
      .getByRole("link", { name: "System status" })
      .click();

    await expect(page).toHaveURL(/\/status$/);
    await expect(page.getByRole("heading", { name: "System status" })).toBeVisible();
  });

  test("unknown routes return a real 404 page", async ({ page }) => {
    const response = await page.goto("/this-route-does-not-exist");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });
});

test.describe("status page", () => {
  test("lists every readiness check with a state", async ({ page }) => {
    await page.goto("/status");

    await expect(page.getByRole("heading", { name: "System status" })).toBeVisible();
    for (const label of [
      "Configuration",
      "Database",
      "Migrations",
      "Authentication",
      "Payments",
      "Document storage",
      "Email",
    ]) {
      await expect(page.getByRole("rowheader", { name: label })).toBeVisible();
    }
    await expect(page.getByRole("table")).toHaveCount(1);
  });

  test("exposes the raw readiness report without credentials", async ({ page }) => {
    await page.goto("/status");
    await page.getByText("Raw readiness report").click();

    const raw = await page.locator("pre").innerText();
    expect(raw).not.toContain("postgresql://");
    expect(raw).toContain('"status"');
  });
});

test.describe("responsive layout", () => {
  for (const viewport of [
    { name: "mobile", width: 390, height: 844 },
    { name: "tablet", width: 834, height: 1112 },
    { name: "desktop", width: 1440, height: 900 },
  ]) {
    test(`home page has no horizontal overflow on ${viewport.name}`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.goto("/");

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    });
  }
});
