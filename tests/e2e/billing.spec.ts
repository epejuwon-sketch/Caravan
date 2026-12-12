import { Client } from 'pg';
import { hashPassword } from '@/modules/identity/password';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Billing surfaces against real records.
 *
 * What this proves: the public plan catalogue renders stored prices, a signed-in user sees the
 * honest "payments not enabled" state instead of a working checkout, one person cannot open
 * another person's invoice, organisation billing is closed to ordinary members, and the platform
 * console is owner-only.
 *
 * No payment provider is configured for this suite, so nothing here can move money.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

const runId = `bil${Date.now().toString(36)}`;
const orgSlug = `e2e-billing-org-${runId}`;
const payerEmail = `payer.${runId}${EMAIL_DOMAIN}`;
const strangerEmail = `stranger.${runId}${EMAIL_DOMAIN}`;
const ownerEmail = `billingowner.${runId}${EMAIL_DOMAIN}`;
const memberEmail = `billingmember.${runId}${EMAIL_DOMAIN}`;

let client: Client;
let invoiceNumber: string;

async function cleanup(): Promise<void> {
  await client.query(
    `delete from invoices where subscription_id in (
        select id from subscriptions where user_id in (select id from users where email like $1)
     )`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  await client.query(
    `delete from subscriptions where user_id in (select id from users where email like $1)`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  await client.query(`delete from organisations where slug = $1`, [orgSlug]);
  await client.query(`delete from users where email like $1`, [`%${runId}${EMAIL_DOMAIN}`]);
  await client.query(`delete from rate_limit_buckets where key like $1`, ['auth.register%']);
}

async function register(page: Page, name: string, address: string): Promise<void> {
  await client.query(`delete from rate_limit_buckets where key like $1`, ['auth.register%']);
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function signIn(page: Page, address: string): Promise<void> {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function existingSession(
  browser: Browser,
  address: string,
): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, address);
  return { page, close: () => context.close() };
}

async function newSession(
  browser: Browser,
  name: string,
  address: string,
): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await register(page, name, address);
  return { page, close: () => context.close() };
}

test.describe('billing', () => {
  test.skip(!databaseUrl, 'Set E2E_DATABASE_URL to run the data-backed suite.');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await cleanup();

    const passwordHash = await hashPassword(PASSWORD);

    // An unpaid subscription with one open invoice, owned by the payer only.
    const user = await client.query<{ id: string }>(
      `insert into users (email, display_name, password_hash, status, email_verified_at)
       values ($1, 'Billing Payer', $2, 'active', now()) returning id`,
      [payerEmail, passwordHash],
    );
    const payerId = user.rows[0]?.id;
    const plan = await client.query<{ id: string }>(
      `select id from subscription_plans where code = 'starter'`,
    );
    const planId = plan.rows[0]?.id;

    const subscription = await client.query<{ id: string }>(
      `insert into subscriptions (scope, user_id, plan_id, status, interval, currency_code, price_minor)
       values ('user', $1, $2, 'pending', 'month', 'NGN', 250000) returning id`,
      [payerId, planId],
    );
    const subscriptionId = subscription.rows[0]?.id;
    invoiceNumber = `CRV-E2E-${runId.toUpperCase()}`;
    await client.query(
      `insert into invoices (number, subscription_id, user_id, status, currency_code, subtotal_minor, tax_minor, total_minor)
       values ($1, $2, $3, 'open', 'NGN', 250000, 0, 250000)`,
      [invoiceNumber, subscriptionId, payerId],
    );

    // An organisation with an owner and an ordinary member.
    const owner = await client.query<{ id: string }>(
      `insert into users (email, display_name, password_hash, status, email_verified_at)
       values ($1, 'Billing Owner', $2, 'active', now()) returning id`,
      [ownerEmail, passwordHash],
    );
    const member = await client.query<{ id: string }>(
      `insert into users (email, display_name, password_hash, status, email_verified_at)
       values ($1, 'Billing Member', $2, 'active', now()) returning id`,
      [memberEmail, passwordHash],
    );
    const organisation = await client.query<{ id: string }>(
      `insert into organisations (name, slug, type, country_code, created_by_user_id)
       values ('E2E Billing Org', $1, 'ngo', 'NG', $2) returning id`,
      [orgSlug, owner.rows[0]?.id],
    );
    const organisationId = organisation.rows[0]?.id;
    await client.query(
      `insert into organisation_members (organisation_id, user_id, role, status, joined_at)
       values ($1, $2, 'owner', 'active', now()), ($1, $3, 'member', 'active', now())`,
      [organisationId, owner.rows[0]?.id, member.rows[0]?.id],
    );
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('shows stored prices on the public catalogue without a checkout', async ({ page }) => {
    await page.goto('/billing/plans');
    await expect(page.getByRole('heading', { name: 'Plans and pricing' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Starter plan' })).toContainText('₦3,500.00');
    await expect(page.getByRole('region', { name: 'Custom plan' })).toContainText('Quoted');
    await expect(page.getByRole('link', { name: 'Sign in to subscribe' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue to payment' })).toHaveCount(0);

    // A plan may not sell what nobody has built: the gap is labelled, in place.
    const pro = page.getByRole('region', { name: 'Pro plan' });
    await expect(pro).toContainText('Advanced matching and filters (planned)');
    await expect(pro).toContainText('Advanced deadline reminders (planned)');
    await expect(page.getByText(/Items marked \(planned\)/)).toBeVisible();
  });

  test('publishes the approved prices on the public pricing page', async ({ page }) => {
    await page.goto('/pricing');
    await expect(
      page.getByRole('heading', { name: 'Fund the work. Not the guesswork.' }),
    ).toBeVisible();
    await expect(page.getByText('₦3,500.00').first()).toBeVisible();
    await expect(page.getByText('₦9,500.00').first()).toBeVisible();
    await expect(page.getByText('₦25,000.00').first()).toBeVisible();
    // Signed-out visitors are sent to sign in; nothing on this page starts a payment.
    await expect(page.getByRole('link', { name: 'Sign in to subscribe' }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Continue to payment' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Contact sales' })).toBeVisible();

    // The marketing catalogue carries the same honest label.
    const pro = page
      .locator('li')
      .filter({ has: page.getByRole('heading', { name: 'Pro', exact: true }) });
    await expect(pro).toContainText('Planned, not available yet');
    await expect(pro).toContainText('Advanced matching and filters');
  });

  test('tells a signed-in user that payments are not enabled', async ({ browser }) => {
    const { page, close } = await newSession(browser, 'Billing Viewer', strangerEmail);

    await page.goto('/billing');
    await expect(page.getByRole('heading', { name: 'Your plan', exact: true })).toBeVisible();
    await expect(page.getByText('Payments are not enabled in this environment')).toBeVisible();
    await expect(page.getByText('No subscription is in force')).toBeVisible();
    // Usage ceilings are read by people, so raw plan keys must never appear.
    const usage = page.getByRole('region', { name: 'Usage this period' });
    await expect(usage.getByText('Saved opportunities', { exact: true })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('savedOpportunities');
    await expect(page.locator('body')).not.toContainText('aurielaMessagesPerMonth');

    await page.goto('/billing/plans');
    await expect(page.getByRole('button', { name: 'Continue to payment' })).toBeVisible();
    await expect(
      page.getByText('Payments are not configured in this environment', { exact: false }).first(),
    ).toBeVisible();

    await close();
  });

  test('reports the caller’s own usage and refuses an organisation they do not belong to', async ({
    browser,
  }) => {
    const anonymous = await browser.newContext();
    const anonymousPage = await anonymous.newPage();
    expect((await anonymousPage.request.get('/api/account/usage')).status()).toBe(401);
    await anonymous.close();

    const { page, close } = await existingSession(browser, payerEmail);

    const own = await page.request.get('/api/account/usage');
    expect(own.status()).toBe(200);
    const body = (await own.json()) as {
      scope: { type: string };
      items: Array<{ metric: string; used: number; limit: number | null }>;
    };
    expect(body.scope.type).toBe('user');
    expect(body.items.map((item) => item.metric)).toContain('saved_opportunities');

    // A well-formed id that names someone else's organisation must not widen access.
    const foreign = await page.request.get(
      `/api/account/usage?organisationId=11111111-1111-4111-8111-111111111111`,
    );
    expect(foreign.status()).toBe(404);

    await close();
  });

  test('does not let one person open another person’s invoice', async ({ browser }) => {
    const { page, close } = await newSession(
      browser,
      'Billing Stranger',
      `stranger2.${runId}${EMAIL_DOMAIN}`,
    );

    const response = await page.goto(`/billing/invoices`);
    expect(response?.status()).toBe(200);
    await expect(page.getByText(invoiceNumber)).toHaveCount(0);

    const detail = await page.goto(`/billing/invoices/00000000-0000-4000-8000-000000000000`);
    expect(detail?.status()).toBe(404);

    await close();
  });

  test('keeps organisation billing closed to ordinary members', async ({ browser }) => {
    const { page, close } = await existingSession(browser, memberEmail);
    await page.goto(`/organisations/${orgSlug}/billing`);
    await expect(
      page.getByText('Billing for E2E Billing Org is visible to its owners and administrators'),
    ).toBeVisible();
    await close();
  });

  test('opens organisation billing for the owner', async ({ browser }) => {
    const { page, close } = await existingSession(browser, ownerEmail);
    await page.goto(`/organisations/${orgSlug}/billing`);
    await expect(page.getByRole('heading', { name: 'Organisation billing' })).toBeVisible();
    await expect(page.getByText('No organisation plan')).toBeVisible();
    await close();
  });

  test('limits the platform billing console to owners', async ({ browser }) => {
    const { page, close } = await newSession(
      browser,
      'Billing Staff',
      `staff.${runId}${EMAIL_DOMAIN}`,
    );
    await page.goto('/admin/billing');
    await expect(page.getByText('This console is limited to platform owners.')).toBeVisible();

    await client.query(`update users set platform_role = 'owner' where email = $1`, [
      `staff.${runId}${EMAIL_DOMAIN}`,
    ]);
    await page.goto('/admin/billing');
    await expect(page.getByRole('heading', { name: 'Billing administration' })).toBeVisible();
    await expect(page.getByText('Plan catalogue')).toBeVisible();

    await close();
  });
});
