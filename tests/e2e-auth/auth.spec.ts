import { readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";

const OUTBOX = path.join(process.cwd(), ".dev-mail-e2e");
const PASSWORD = "correct-horse-battery";

function latestToken(): string {
  const files = readdirSync(OUTBOX).sort();
  const latest = files[files.length - 1];
  if (!latest) throw new Error("No authentication message reached the outbox.");
  const text = readFileSync(path.join(OUTBOX, latest), "utf8");
  const match = /token=([A-Za-z0-9_-]{43})/.exec(text);
  if (!match?.[1]) throw new Error("The outbox message has no token.");
  return match[1];
}

/** Waits until React has attached to the form, so clicks are not lost. */
async function waitForHydration(page: Page, selector = "form"): Promise<void> {
  await page.waitForFunction((target) => {
    const element = document.querySelector(target);
    return Boolean(
      element &&
      Object.keys(element).some(
        (key) => key.startsWith("__reactFiber") || key.startsWith("__reactProps"),
      ),
    );
  }, selector);
}

async function register(page: Page, email: string): Promise<void> {
  await page.goto("/register");
  await waitForHydration(page);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText(/check your inbox/i)).toBeVisible();
}

async function signIn(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto("/login");
  await waitForHydration(page);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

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
