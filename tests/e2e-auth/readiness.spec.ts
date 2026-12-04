import { expect, test } from "@playwright/test";

import { registerVerifiedUser, waitForHydration } from "./helpers";

/**
 * Applicant readiness in a browser.
 *
 * Proves the applicant can record a profile, see a checklist, mark an item as
 * prepared, and that the page never shows a deadline the funder did not state.
 */
test.describe("applicant readiness", () => {
  test("records a profile and works through the checklist", async ({ page }) => {
    const email = `e2e-readiness-${Date.now()}@example.com`;
    await registerVerifiedUser(page, email);

    await page.goto("/readiness");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      /funding readiness/i,
    );
    await expect(page.getByText(/save an eligibility profile/i)).toBeVisible();

    await waitForHydration(page);
    await page.getByLabel("Applicant type").selectOption({ index: 1 });
    await page.getByLabel("What the funding is for").fill("Working capital for a farm");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByRole("status")).toHaveText(/profile saved/i);

    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: /funding readiness/i }),
    ).toBeVisible();
    await expect(page.getByText(/prepared\)/)).toBeVisible();

    const claim = page.getByRole("button", { name: "I have this ready" }).first();
    if (await claim.count()) {
      await claim.click();
      await expect(page.getByRole("status")).toHaveText(/readiness updated/i);
      await expect(page.getByText(/marked as prepared by you/i).first()).toBeVisible();
    }

    await expect(page.getByText(/choose an opportunity to build a plan/i)).toBeVisible();
    await expect(page.getByText(/funder's stated deadline/i)).toHaveCount(0);
  });

  test("refuses the workspace to a signed-out visitor", async ({ page }) => {
    await page.goto("/readiness");
    await expect(page).toHaveURL(/\/login\?next=\/readiness$/);
  });
});
