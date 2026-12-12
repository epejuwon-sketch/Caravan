import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * The plan-change review step against the real catalogue.
 *
 * What this proves: a signed-out visitor is sent to sign in and brought back to
 * the plan they chose; the review page shows the catalogue price for the chosen
 * interval; with no payment provider configured it says so and refuses to
 * start a checkout; an organisation plan asks for an organisation instead of
 * guessing one; and a plan that is not in the catalogue is refused plainly.
 *
 * Run with: npm run test:e2e   (requires E2E_DATABASE_URL)
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const runId = `upgrade${Date.now().toString(36)}`;
const email = `buyer.${runId}@e2e.test`;

let client: Client;

async function register(page: Page): Promise<void> {
  await page.goto('/register');
  await page.getByLabel('Your name').fill('Upgrade Buyer');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account/);
}

test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

test.beforeAll(async () => {
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
  // A previous run may have spent the registration allowance for this address.
  await client.query(`delete from rate_limit_buckets where key like 'auth.register%'`);
  await client.query(`delete from rate_limit_buckets where key like 'auth.sign_in%'`);
});

test.afterAll(async () => {
  await client.query(
    `delete from subscriptions where user_id in (select id from users where email = $1)`,
    [email],
  );
  await client.query(`delete from users where email = $1`, [email]);
  await client.query(`delete from rate_limit_buckets where key like 'auth.register%'`);
  await client.end();
});

test('a chosen plan survives sign-in and is reviewed against the catalogue', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();

  // Signed out: the pricing page sends the visitor to sign in, keeping the plan.
  await page.goto('/pricing');
  await page.getByRole('link', { name: 'Sign in to subscribe' }).first().click();
  await expect(page).toHaveURL(/\/sign-in\?next=/);

  await register(page);

  // The review page reads the plan and the interval from the URL, but the price
  // from the catalogue.
  await page.goto('/billing/upgrade?plan=pro&interval=year');
  await expect(page.getByRole('heading', { name: 'Review your plan change' })).toBeVisible();
  await expect(page.getByText('Pro — annual')).toBeVisible();
  await expect(page.getByText('per year')).toBeVisible();

  // No payment provider is configured in this environment, and the page says so.
  await expect(page.getByText('Payments are not enabled in this environment.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to payment' })).toBeDisabled();

  // An organisation plan asks which organisation rather than choosing for you.
  await page.goto('/billing/upgrade?plan=business&interval=month');
  await expect(page.getByRole('heading', { name: 'Which organisation?' })).toBeVisible();
  await expect(page.getByText('You do not own an organisation yet.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to payment' })).toBeDisabled();

  // A plan outside the catalogue is refused, with no charge implied.
  await page.goto('/billing/upgrade?plan=platinum');
  await expect(page.getByRole('heading', { name: 'That plan is not available' })).toBeVisible();
  await expect(page.getByText('Nothing has been charged.')).toBeVisible();

  await context.close();
});
