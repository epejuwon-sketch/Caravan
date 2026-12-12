import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * OLAJI milestone 5 end to end: the channel console reports honest status, and
 * nothing on it claims a message was delivered when no provider is configured.
 *
 * The test environment has no provider credentials, so every external channel
 * must read as not configured. That is the state a screen most easily gets
 * wrong, and the one a reader most needs to trust.
 *
 * Runs only when E2E_DATABASE_URL is set.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

let client: Client;
let runId = '';

async function register(page: Page, name: string, address: string): Promise<void> {
  await client.query(`delete from rate_limit_buckets where key like 'auth.register%'`);
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account/);
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping OLAJI channel tests');
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
  runId = Date.now().toString(36);
});

test.afterAll(async () => {
  if (!client) return;
  const scope = `%${runId}${EMAIL_DOMAIN}`;
  await client.query(
    `delete from audit_events where actor_user_id in (select id from users where email like $1)`,
    [scope],
  );
  await client.query(`delete from users where email like $1`, [scope]);
  await client.query('delete from rate_limit_buckets');
  await client.end();
});

test('a channel console that has no provider says so, and offers no shortcut', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const address = `channels.${runId}${EMAIL_DOMAIN}`;
  await register(page, 'Channel Operator', address);
  await client.query(`update users set platform_role = 'owner' where email = $1`, [address]);

  await page.goto('/admin/security/channels');
  await expect(page.getByRole('heading', { name: 'Security channels', level: 1 })).toBeVisible();

  // The promise the page makes about its own limits.
  await expect(page.getByText(/a saved setting alone never counts as connected/i)).toBeVisible();
  await expect(page.getByText(/credentials stay in the deployment environment/i)).toBeVisible();

  // In-app is the one channel that genuinely works without a provider.
  await expect(page.getByRole('heading', { name: 'In-app notifications' })).toBeVisible();
  await expect(page.getByText('Verified', { exact: true })).toHaveCount(1);

  // Email, SMS and paging have no credentials here, so each says so. Nothing may
  // read as verified or as merely untested.
  await expect(page.getByText('Not configured', { exact: true })).toHaveCount(3);
  await expect(page.getByText('Configured, not verified', { exact: true })).toHaveCount(0);

  // Web Push is reported as unimplemented, not as an available channel.
  await expect(page.getByText('Not implemented', { exact: true })).toHaveCount(1);

  // No outbound message exists, and the history says that rather than showing a
  // row that was never sent.
  await expect(page.getByText('No outbound messages yet')).toBeVisible();
  await expect(page.getByText(/only a verified receipt says delivered/i)).toBeVisible();
});

test('the on-call roster explains what an empty roster means', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const address = `oncall.${runId}${EMAIL_DOMAIN}`;
  await register(page, 'On-call Operator', address);
  await client.query(`update users set platform_role = 'owner' where email = $1`, [address]);

  await page.goto('/admin/security/on-call');
  await expect(
    page.getByRole('heading', { name: 'On-call and escalation', level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByText(/the escalation goes to this roster rather than to everyone/i),
  ).toBeVisible();
  await expect(page.getByText('The roster is empty')).toBeVisible();
  await expect(page.getByText(/no outside channel is used/i)).toBeVisible();
  await expect(
    page.getByText(/a person can only be added on a channel they have confirmed/i),
  ).toBeVisible();
});

test('the security console links to both new pages', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const address = `console.${runId}${EMAIL_DOMAIN}`;
  await register(page, 'Console Reader', address);
  await client.query(`update users set platform_role = 'owner' where email = $1`, [address]);

  await page.goto('/admin/security');
  await page.getByRole('link', { name: 'Notification channels' }).click();
  await expect(page.getByRole('heading', { name: 'Security channels', level: 1 })).toBeVisible();

  await page.goto('/admin/security');
  await page.getByRole('link', { name: 'On-call' }).click();
  await expect(
    page.getByRole('heading', { name: 'On-call and escalation', level: 1 }),
  ).toBeVisible();
});

test('a member who is not security staff cannot read either page', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const address = `member.${runId}${EMAIL_DOMAIN}`;
  await register(page, 'Ordinary Member', address);

  await page.goto('/admin/security/channels');
  await expect(
    page.getByText(/outbound notification settings are limited to platform security staff/i),
  ).toBeVisible();

  await page.goto('/admin/security/on-call');
  await expect(
    page.getByText(/the on-call roster is limited to platform security staff/i),
  ).toBeVisible();
});

test('the channel console is usable on a phone', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const address = `mobile.${runId}${EMAIL_DOMAIN}`;
  await register(page, 'Mobile Operator', address);
  await client.query(`update users set platform_role = 'owner' where email = $1`, [address]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/admin/security/channels');
  await expect(page.getByRole('heading', { name: 'Security channels', level: 1 })).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
