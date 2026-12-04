import { rmSync } from "node:fs";

import { expect, test, type Page } from "@playwright/test";

import {
  OUTBOX,
  PASSWORD,
  latestToken,
  register,
  signIn,
  waitForHydration,
} from "./helpers";

test.beforeAll(() => {
  rmSync(OUTBOX, { recursive: true, force: true });
});

test.describe("authentication pages", () => {
  test("the register page is usable and states how delivery works", async ({ page }) => {
    await page.goto("/register");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      /create your account/i,
    );
    await expect(
      page.getByText(/verification email is enabled for this build/i),
    ).toBeVisible();
    await expect(page.getByLabel("Email address")).toBeVisible();
    await expect(page.getByLabel("Password")).toBeVisible();
  });

  test("shows and hides the password without losing the value", async ({ page }) => {
    await page.goto("/login");
    await waitForHydration(page);
    const password = page.getByLabel("Password");
    await password.fill(PASSWORD);
    await expect(password).toHaveAttribute("type", "password");
    await page.getByRole("button", { name: /show password/i }).click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(password).toHaveValue(PASSWORD);
    await page.getByRole("button", { name: /hide password/i }).click();
    await expect(password).toHaveAttribute("type", "password");
  });

  test("protects the account page and returns to it after sign-in", async ({ page }) => {
    await page.goto("/account");
    await expect(page).toHaveURL(/\/login\?next=\/account$/);

    const email = `e2e-return-${Date.now()}@example.com`;
    await register(page, email);
    await page.goto(`/verify-email?token=${latestToken()}`);
    await expect(page.getByText(/your email address is verified/i)).toBeVisible();

    await signIn(page, email);
    await expect(page).toHaveURL(/\/account$/);
    await expect(page.getByText(email)).toBeVisible();
  });

  test("rejects a wrong password with a generic message", async ({ page }) => {
    const email = `e2e-wrong-${Date.now()}@example.com`;
    await register(page, email);
    await page.goto(`/verify-email?token=${latestToken()}`);
    await expect(page.getByText(/your email address is verified/i)).toBeVisible();

    await signIn(page, email, "definitely-not-the-password");
    await expect(page.getByText(/email or password is incorrect/i)).toBeVisible();
    await expect(page).not.toHaveURL(/\/account/);
  });

  test("asks unverified accounts to verify instead of signing them in", async ({
    page,
  }) => {
    const email = `e2e-unverified-${Date.now()}@example.com`;
    await register(page, email);

    await signIn(page, email);
    await expect(page.getByText(/not verified yet/i)).toBeVisible();
    await expect(page).not.toHaveURL(/\/account/);
  });

  test("signs out on the server and cannot reopen the account page", async ({ page }) => {
    const email = `e2e-signout-${Date.now()}@example.com`;
    await register(page, email);
    await page.goto(`/verify-email?token=${latestToken()}`);
    await expect(page.getByText(/your email address is verified/i)).toBeVisible();

    await signIn(page, email);
    await expect(page).toHaveURL(/\/account$/);

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto("/account");
    await expect(page).toHaveURL(/\/login/);
  });

  test("keeps the auth pages keyboard reachable and labelled", async ({ page }) => {
    for (const route of ["/login", "/register", "/forgot-password"]) {
      await page.goto(route);
      await expect(page.locator("h1")).toHaveCount(1);
      await expect(page.getByRole("main")).toHaveCount(1);

      const inputs = page.locator("form input");
      const count = await inputs.count();
      for (let index = 0; index < count; index += 1) {
        const input = inputs.nth(index);
        const id = await input.getAttribute("id");
        expect(id, `${route} input ${index} has no id`).toBeTruthy();
        await expect(page.locator(`label[for="${id}"]`)).toHaveCount(1);
      }
    }
  });
});
