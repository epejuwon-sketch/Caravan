import { expect, type Page } from "@playwright/test";

/**
 * Signs in through the real form. The accounts are created by
 * `npm run e2e:accounts` in a scratch database; there is no session shortcut,
 * because a shortcut would skip the code path being tested.
 */
export const PASSWORD = process.env.E2E_PASSWORD ?? "Caravan-e2e-passphrase-1";

export const ACCOUNTS = {
  applicant: "e2e-applicant@caravan.test",
  outsider: "e2e-outsider@caravan.test",
  reviewer: "e2e-reviewer@caravan.test",
} as const;

export async function signIn(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: /sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 30_000,
  });
  await expect(page.locator("body")).not.toContainText("Invalid email or password");
}

/** The organisation workspace the applicant owns, read from their own list. */
export async function openOrganisation(page: Page): Promise<string> {
  await page.goto("/organisation");
  const link = page.locator('a[href^="/organisation/"]').first();
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  expect(href).toBeTruthy();
  return href!;
}
