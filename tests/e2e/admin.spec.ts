import { expect, test } from "@playwright/test";

import { ACCOUNTS, signIn } from "./session";

/**
 * Administrative journeys, signed in as a real reviewer account created by
 * `npm run e2e:accounts`. The reviewer holds `review_queue.read` and
 * `review_opportunity.verify` and nothing else, so these checks also prove that
 * a grant for one area does not open another.
 *
 * Requires a scratch database with the browser-test accounts.
 */
test.describe("administration", () => {
  test("a reviewer sees the platform overview with stored counts", async ({ page }) => {
    await signIn(page, ACCOUNTS.reviewer);
    await page.goto("/admin");

    await expect(page.locator("h1")).toContainText("Platform overview");
    await expect(page.getByText("Accounts", { exact: true })).toBeVisible();
    await expect(page.getByText("No revenue, success rate or impact")).toBeVisible();
  });

  test("a reviewer sees only the areas their grant opens", async ({ page }) => {
    await signIn(page, ACCOUNTS.reviewer);
    await page.goto("/admin");

    await expect(page.getByRole("link", { name: "Opportunity review" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Audit trail" })).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Commercial administration" }),
    ).toHaveCount(0);
  });

  test("a reviewer without the audit grant is turned away from the audit trail", async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.reviewer);
    await page.goto("/admin/audit");

    await expect(page).toHaveURL(/\/admin\?error=/);
    await expect(page.locator("body")).toContainText("audit grant");
  });

  test("a reviewer opens the review queue", async ({ page }) => {
    await signIn(page, ACCOUNTS.reviewer);
    await page.goto("/review");

    await expect(page.locator("h1")).toContainText("Review queue");
    await expect(page.locator("body")).not.toContainText("Reviewer access required");
  });

  test("an applicant without a reviewer grant is turned away from administration", async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.applicant);
    await page.goto("/admin");

    await expect(page).toHaveURL(/\/account\?error=/);
    await expect(page.locator("body")).toContainText("Administrative access required");
  });

  test("an applicant sees the reviewer gate, not the queue", async ({ page }) => {
    await signIn(page, ACCOUNTS.applicant);
    await page.goto("/review");

    await expect(page.getByText("Reviewer access required")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Review queue");
  });
});
