import { expect, test } from "@playwright/test";

import { registerVerifiedUser, waitForHydration } from "./helpers";

/**
 * The application workspace in a browser.
 *
 * The fixture opportunity is published in the scratch database by
 * `npm run e2e:fixtures`; it is not a real funding opportunity. The walk proves
 * an applicant can start a record, move it through preparation and record a
 * submission they made themselves — nothing here contacts a funder.
 */
test.describe("application workspace", () => {
  test("starts an application and records a submission", async ({ page }) => {
    const email = `e2e-application-${Date.now()}@example.com`;
    await registerVerifiedUser(page, email);

    await page.goto("/opportunities/e2e-fixture-grant");
    await waitForHydration(page, "main");
    await page.getByRole("button", { name: "Start an application" }).click();

    await expect(page).toHaveURL(/\/applications\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /E2E Fixture Grant/i,
    );
    await expect(page.getByText(/current status:\s*draft/i)).toBeVisible();

    await page.getByRole("button", { name: "Move to Preparing" }).click();
    await expect(page.getByText(/current status:\s*preparing/i)).toBeVisible();

    await page.getByRole("button", { name: "Move to Ready to submit" }).click();
    await expect(page.getByText(/current status:\s*ready to submit/i)).toBeVisible();

    const confirm = page.getByLabel("I submitted this application to the funder.");
    await expect(confirm).toBeVisible();
    const recordButton = page.getByRole("button", { name: "Record submission" });
    await expect(recordButton).toBeDisabled();
    await confirm.check();
    await recordButton.click();

    await expect(page.getByText(/current status:\s*submitted/i)).toBeVisible();
    await expect(page.getByText(/recorded as submitted on/i)).toBeVisible();

    await page.reload();
    await expect(page.getByText(/current status:\s*submitted/i)).toBeVisible();
    await expect(page.getByText(/applicant confirmed they submitted/i)).toBeVisible();
  });

  test("lists the application on the applicant's own page", async ({ page }) => {
    const email = `e2e-application-list-${Date.now()}@example.com`;
    await registerVerifiedUser(page, email);

    await page.goto("/opportunities/e2e-fixture-grant");
    await waitForHydration(page, "main");
    await page.getByRole("button", { name: "Start an application" }).click();
    await expect(page).toHaveURL(/\/applications\/[0-9a-f-]{36}$/);

    await page.goto("/applications");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      /your funding applications/i,
    );
    await expect(page.getByText(/E2E Fixture Grant/i).first()).toBeVisible();
    await expect(page.getByText(/draft/i).first()).toBeVisible();
  });

  test("refuses the workspace to a signed-out visitor", async ({ page }) => {
    await page.goto("/applications");
    await expect(page).toHaveURL(/\/login\?next=\/applications$/);
  });
});
