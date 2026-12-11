import { Client } from 'pg';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Authentication and organisation flows against a real database.
 *
 * Runs only when E2E_DATABASE_URL is set. Accounts use the @e2e.test domain and
 * are deleted before and after the run, together with rate-limit counters so
 * repeated runs stay deterministic.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;

const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

let client: Client;
let runId = '';

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  await client.query(`delete from organisations where slug like 'e2e-%'`);
  // Scoped to this run: parallel specs own the same test domain.
  await client.query(`delete from users where email like '%${runId}${EMAIL_DOMAIN}'`);
  await client.query('delete from rate_limit_buckets');
  await client.query('delete from dev_email_outbox');
}

async function register(page: Page, name: string, address: string): Promise<void> {
  // Registration is limited to 5 per IP per 15 minutes. The suite needs more
  // accounts than that, and rate limiting has its own integration coverage.
  await client.query(`delete from rate_limit_buckets where key like 'auth.register%'`);
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function signIn(page: Page, address: string, password = PASSWORD): Promise<void> {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function createOrganisation(page: Page, name: string): Promise<string> {
  await page.goto('/organisations/new');
  await page.getByLabel('Organisation name').fill(name);
  await page.getByRole('button', { name: 'Create organisation' }).click();
  await expect(page).toHaveURL(/\/organisations\/(?!new$)[a-z0-9-]+$/);
  const url = new URL(page.url());
  return url.pathname;
}

async function invitationToken(recipient: string): Promise<string> {
  const result = await client.query<{ body_text: string }>(
    `select body_text from dev_email_outbox
     where recipient_email = $1 and kind = 'organisation_invitation'
     order by created_at desc limit 1`,
    [recipient],
  );
  const body = result.rows[0]?.body_text ?? '';
  const match = body.match(/invitations\/([A-Za-z0-9_-]+)/);
  if (!match?.[1]) throw new Error(`no invitation token found for ${recipient}`);
  return match[1];
}

async function newRegisteredPage(browser: Browser, name: string, address: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await register(page, name, address);
  return page;
}

test.describe('accounts and organisations', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping account flow tests');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    runId = Date.now().toString(36);
    await cleanup();
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('sends anonymous visitors to sign in and back again', async ({ page }) => {
    await page.goto('/account');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount/);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();

    await page.goto('/organisations');
    await expect(page).toHaveURL(/\/sign-in/);
  });

  test('registers an account and lands in the workspace', async ({ page }) => {
    const address = email('owner');
    await register(page, 'Ada Owner', address);

    await expect(page.getByRole('heading', { name: 'Ada Owner' })).toBeVisible();
    await expect(page.getByText('Email not confirmed')).toBeVisible();

    const row = await client.query<{ status: string; platform_role: string }>(
      'select status, platform_role from users where email = $1',
      [address],
    );
    expect(row.rows[0]?.status).toBe('active');
    expect(row.rows[0]?.platform_role).toBe('member');

    const audit = await client.query(
      `select 1 from audit_events where action = 'identity.register' and entity_id = (
         select id from users where email = $1
       )`,
      [address],
    );
    expect(audit.rowCount).toBe(1);
  });

  test('rejects a wrong password without revealing whether the account exists', async ({
    page,
  }) => {
    const address = email('signin');
    await register(page, 'Sam Signin', address);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/\?signedOut=1/);

    await signIn(page, address, 'the-wrong-password-entirely');
    const firstError = page.getByText('Email or password is incorrect');
    await expect(firstError).toBeVisible();
    const firstMessage = await firstError.textContent();

    await signIn(page, email('nobody'), 'the-wrong-password-entirely');
    await expect(page.getByText('Email or password is incorrect')).toBeVisible();
    expect(await page.getByText('Email or password is incorrect').textContent()).toBe(firstMessage);

    await signIn(page, address);
    await expect(page).toHaveURL(/\/account/);
  });

  test('keeps each organisation private to its members', async ({ page, browser }) => {
    const ownerAddress = email('orgowner');
    const otherAddress = email('orgoutsider');

    await register(page, 'Org Owner', ownerAddress);
    const firstOrg = await createOrganisation(page, 'E2E Alpha Foundation');
    await expect(page.getByText('Owner', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'E2E Alpha Foundation' })).toBeVisible();

    const otherPage = await newRegisteredPage(browser, 'Org Outsider', otherAddress);
    await otherPage.goto(firstOrg);
    await expect(
      otherPage.getByRole('heading', { name: 'This page does not exist' }),
    ).toBeVisible();

    // A member of one organisation must not see a second organisation either.
    await page.goto('/organisations/new');
    await page.getByLabel('Organisation name').fill('E2E Beta Institute');
    await page.getByRole('button', { name: 'Create organisation' }).click();
    await expect(page).toHaveURL(/\/organisations\/e2e-beta-institute/);

    await page.goto(firstOrg);
    await page.getByLabel('Email address').fill(otherAddress);
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByText(/Invitation (sent|created)/)).toBeVisible();

    const token = await invitationToken(otherAddress);
    await otherPage.goto(`/invitations/${token}`);
    await otherPage.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(otherPage).toHaveURL(new RegExp(`${firstOrg}\\?joined=1`));
    await expect(otherPage.getByText('You joined this organisation.')).toBeVisible();

    await otherPage.goto('/organisations/e2e-beta-institute');
    await expect(
      otherPage.getByRole('heading', { name: 'This page does not exist' }),
    ).toBeVisible();

    await otherPage.context().close();
  });

  test('binds an invitation to the invited address', async ({ page, browser }) => {
    const ownerAddress = email('bindowner');
    const invitedAddress = email('bindinvitee');
    const strangerAddress = email('bindstranger');

    await register(page, 'Bind Owner', ownerAddress);
    const orgPath = await createOrganisation(page, 'E2E Binding Trust');
    await page.getByLabel('Email address').fill(invitedAddress);
    await page.getByRole('button', { name: 'Send invitation' }).click();
    await expect(page.getByText(/Invitation (sent|created)/)).toBeVisible();

    const token = await invitationToken(invitedAddress);

    const strangerPage = await newRegisteredPage(browser, 'Bind Stranger', strangerAddress);
    await strangerPage.goto(`/invitations/${token}`);
    await expect(strangerPage.getByText(/this invitation was sent to/i)).toBeVisible();
    await expect(strangerPage.getByRole('button', { name: 'Accept invitation' })).toHaveCount(0);

    await strangerPage.goto(orgPath);
    await expect(
      strangerPage.getByRole('heading', { name: 'This page does not exist' }),
    ).toBeVisible();

    await strangerPage.context().close();
  });

  test('protects the last owner from leaving', async ({ page }) => {
    const address = email('lastowner');
    await register(page, 'Last Owner', address);
    const orgPath = await createOrganisation(page, 'E2E Sole Owner Ltd');

    await page.goto(orgPath);
    await page.getByRole('button', { name: 'Leave organisation' }).click();
    await expect(page.getByText(/You are the only owner/)).toBeVisible();

    const memberships = await client.query(
      `select role from organisation_members m
       join organisations o on o.id = m.organisation_id
       where o.slug = 'e2e-sole-owner-ltd'`,
    );
    expect(memberships.rows.map((row) => row.role)).toEqual(['owner']);
  });

  test('signs out everywhere and rejects the old session', async ({ page, context }) => {
    const address = email('signout');
    await register(page, 'Sign Out', address);

    await page.goto('/account/security');
    await page.getByRole('button', { name: 'Sign out everywhere' }).click();
    await expect(page).toHaveURL(/\/sign-in/);

    await page.goto('/account');
    await expect(page).toHaveURL(/\/sign-in/);

    await signIn(page, address);
    await expect(page).toHaveURL(/\/account/);
    await context.clearCookies();
  });
});
