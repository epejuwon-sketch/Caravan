import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * AURIELA with no provider configured.
 *
 * This suite proves the honest failure mode: the assistant reports that it is
 * unavailable, the question box is disabled, and no assistant message is ever
 * rendered. The configured-provider flow lives in auriela-provider.spec.ts.
 *
 * Runs only when E2E_DATABASE_URL is set.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

let client: Client;
const runId = `aur${Date.now().toString(36)}`;

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  // Scoped to this run so a parallel spec's accounts are never removed.
  await client.query(`delete from users where email like '%${runId}${EMAIL_DOMAIN}'`);
  await client.query(`delete from rate_limit_buckets where key like 'auriela.%'`);
}

async function register(page: Page, name: string, address: string): Promise<void> {
  await client.query(`delete from rate_limit_buckets where key like 'auth.register%'`);
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account/);
}

test.describe('AURIELA without a provider', () => {
  test.skip(!databaseUrl, 'Set E2E_DATABASE_URL to run the data-backed suite.');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await cleanup();
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('sends a signed-out visitor to sign in', async ({ page }) => {
    await page.goto('/auriela');
    await expect(page).toHaveURL(/\/sign-in\?next=(%2F|\/)auriela/);
  });

  test('says the provider is unavailable instead of answering', async ({ page }) => {
    await register(page, 'AURIELA Tester', email('auriela'));

    await page.goto('/auriela');
    await expect(page.getByRole('heading', { name: 'AURIELA', exact: true })).toBeVisible();

    await expect(page.getByText('AURIELA unavailable')).toBeVisible();
    await expect(page.getByText('No AI provider configured')).toBeVisible();

    const question = page.getByLabel('Your question');
    await expect(question).toBeDisabled();

    // No assistant content exists, because no answer was ever generated.
    await expect(page.getByText('Verified on CARAVAN')).toHaveCount(0);
    await expect(page.getByText('AURIELA explanation')).toHaveCount(0);
  });

  test('shows the assistant entry point in the signed-in navigation', async ({ page }) => {
    await register(page, 'AURIELA Nav', email('auriela-nav'));
    await expect(page.getByRole('link', { name: 'AURIELA' }).first()).toBeVisible();
  });
});
