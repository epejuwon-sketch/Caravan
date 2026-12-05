import { expect, test } from "@playwright/test";

import { ACCOUNTS, openOrganisation, signIn } from "./session";

/**
 * Organisation workspace journeys, signed in as real accounts from
 * `npm run e2e:accounts`. The outsider belongs to no organisation, so the last
 * check is a tenant-isolation test in a browser: the applicant's workspace URL
 * must not open for anyone else.
 */
test.describe("organisation workspace", () => {
  test("an owner lists and opens their workspace", async ({ page }) => {
    await signIn(page, ACCOUNTS.applicant);
    const href = await openOrganisation(page);

    await page.goto(href);
    await expect(page.locator("body")).toContainText("E2E Tenant Organisation Ltd");
    await expect(page.locator("body")).not.toContainText("Page not found");
  });

  test("an owner can reach members, settings, reports and the workspace audit", async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.applicant);
    const href = await openOrganisation(page);

    for (const suffix of ["/members", "/settings", "/reports", "/audit"]) {
      const response = await page.goto(`${href}${suffix}`);
      expect(response?.status(), suffix).toBeLessThan(400);
      await expect(page.locator("body"), suffix).not.toContainText("Page not found");
    }
  });

  test("an account in no organisation sees the empty state, not someone else's data", async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.outsider);
    await page.goto("/organisation");

    await expect(
      page.getByText("You do not belong to an organisation yet"),
    ).toBeVisible();
    await expect(page.locator("body")).not.toContainText("E2E Tenant Organisation Ltd");
  });

  test("another account cannot open the workspace by its URL", async ({ page }) => {
    await signIn(page, ACCOUNTS.applicant);
    const href = await openOrganisation(page);

    await page.context().clearCookies();
    await signIn(page, ACCOUNTS.outsider);
    const response = await page.goto(href);

    expect(response?.status()).toBe(404);
    await expect(page.locator("body")).not.toContainText("E2E Tenant Organisation Ltd");
  });
});
