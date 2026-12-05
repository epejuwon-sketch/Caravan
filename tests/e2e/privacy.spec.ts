import { expect, test } from "@playwright/test";

import { ACCOUNTS, signIn } from "./session";

/**
 * Privacy journeys, signed in as a real applicant created by
 * `npm run e2e:accounts`. The applicant owns an organisation, so erasure is
 * expected to be refused here: that refusal is the safety property under test,
 * not a workaround.
 */
test.describe("privacy centre", () => {
  test("a signed-out visitor is sent to sign in", async ({ page }) => {
    await page.goto("/account/privacy");
    await expect(page).toHaveURL(/\/login\?next=\/account\/privacy/);
  });

  test("the export returns the account holder's own records and no secret", async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.applicant);

    const response = await page.request.get("/api/v1/privacy/export");
    expect(response.status()).toBe(200);

    const body = (await response.json()) as {
      ok: boolean;
      data: { export: { account: { email: string }; withheld: { category: string }[] } };
    };
    expect(body.ok).toBe(true);
    expect(body.data.export.account.email).toBe(ACCOUNTS.applicant);

    const serialised = JSON.stringify(body).toLowerCase();
    expect(serialised).not.toContain("passwordhash");
    expect(serialised).not.toContain(ACCOUNTS.outsider);

    await page.goto("/account/privacy");
    await expect(page.getByRole("link", { name: "Download my data" })).toBeVisible();
  });

  test("erasure is refused for an account that owns an organisation", async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.applicant);
    await page.goto("/account/privacy");

    await page.getByLabel("Reason").fill("Testing the refusal path, not erasing.");
    await page.getByLabel(/Type DELETE/).fill("DELETE");
    await page.getByRole("button", { name: "Erase my account" }).click();

    await expect(page.locator('p[role="alert"]')).toContainText("Transfer ownership");

    // The account still works: a refusal must not half-erase.
    await page.goto("/account");
    await expect(page.locator("h1")).toContainText("E2E Applicant");
  });
});
