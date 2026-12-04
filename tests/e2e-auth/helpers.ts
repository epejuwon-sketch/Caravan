import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, type Page } from "@playwright/test";

export const OUTBOX = path.join(process.cwd(), ".dev-mail-e2e");
export const PASSWORD = "correct-horse-battery";

/** The newest message in the development mail outbox. */
export function latestToken(): string {
  const files = readdirSync(OUTBOX).sort();
  const latest = files[files.length - 1];
  if (!latest) throw new Error("No authentication message reached the outbox.");
  const text = readFileSync(path.join(OUTBOX, latest), "utf8");
  const match = /token=([A-Za-z0-9_-]{43})/.exec(text);
  if (!match?.[1]) throw new Error("The outbox message has no token.");
  return match[1];
}

/** Waits until React has attached to the form, so clicks are not lost. */
export async function waitForHydration(page: Page, selector = "form"): Promise<void> {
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

export async function register(page: Page, email: string): Promise<void> {
  await page.goto("/register");
  await waitForHydration(page);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText(/check your inbox/i)).toBeVisible();
}

export async function signIn(
  page: Page,
  email: string,
  password = PASSWORD,
): Promise<void> {
  await page.goto("/login");
  await waitForHydration(page);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** Registers an account, verifies it from the outbox and signs in. */
export async function registerVerifiedUser(page: Page, email: string): Promise<void> {
  await register(page, email);
  await page.goto(`/verify-email?token=${latestToken()}`);
  await expect(page.getByText(/your email address is verified/i)).toBeVisible();
  await signIn(page, email);
  await expect(page).toHaveURL(/\/account$/);
}
