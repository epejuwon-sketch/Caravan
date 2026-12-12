import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * Staff lifecycle end to end: create a draft from a verified source, record
 * eligibility, verify, submit, approve, and confirm the record appears in the
 * public catalogue. Runs only when E2E_DATABASE_URL is set.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

let client: Client;
let runId = '';
let slug = '';
let providerId = '';
let sourceId = '';
let categoryId = '';

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  // Scoped to this spec's own rows; another spec's fixtures share the e2e prefix.
  await client.query(`delete from opportunities where slug like 'e2e-grant-%'`);
  await client.query(`delete from funding_providers where slug = 'e2e-admin-development-bank'`);
  await client.query(
    `delete from opportunity_sources where provider_id in (select id from funding_providers where slug like 'e2e-admin%')`,
  );
  // Scoped to this run: parallel specs own the same test domain.
  await client.query(`delete from users where email like '%${runId}${EMAIL_DOMAIN}'`);
  await client.query('delete from rate_limit_buckets');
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

async function signIn(page: Page, address: string): Promise<void> {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/account/);
}

/**
 * The administrator role is the smallest role that can both create and approve,
 * so the suite exercises the whole chain with one account.
 */
async function promoteToAdmin(address: string): Promise<void> {
  await client.query(`update users set platform_role = 'admin' where email = $1`, [address]);
}

test.describe('opportunity administration', () => {
  // The administration form is large and the production server is cold on the
  // first navigation, so the default 30s budget is not enough.
  test.describe.configure({ mode: 'serial', timeout: 120_000 });
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping staff lifecycle tests');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    runId = Date.now().toString(36);
    slug = `e2e-grant-${runId}`;
    await cleanup();

    const provider = await client.query<{ id: string }>(
      `insert into funding_providers (name, slug, type)
       values ('E2E Development Bank', 'e2e-admin-development-bank', 'bank')
       returning id`,
    );
    providerId = provider.rows[0]?.id ?? '';

    const source = await client.query<{ id: string }>(
      `insert into opportunity_sources (provider_id, name, kind, url)
       values ($1, 'E2E provider grants page', 'official_website', 'https://e2e.example.org/grants')
       returning id`,
      [providerId],
    );
    sourceId = source.rows[0]?.id ?? '';

    const category = await client.query<{ id: string }>(
      `select id from opportunity_categories where slug = 'small-business-growth' limit 1`,
    );
    categoryId = category.rows[0]?.id ?? '';
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('denies the queue to ordinary members', async ({ page }) => {
    const address = email('member');
    await register(page, 'Mina Member', address);

    await page.goto('/admin/opportunities');
    await expect(page.getByRole('heading', { name: 'You do not have access' })).toBeVisible();
  });

  test('publishes a verified opportunity and shows it publicly', async ({ page }) => {
    const address = email('admin');
    await register(page, 'Rita Admin', address);
    await promoteToAdmin(address);
    // The role is read from the session's user row, so a fresh sign-in proves it took effect.
    await page.context().clearCookies();
    await signIn(page, address);

    await page.getByRole('link', { name: 'Review queue' }).click();
    await expect(page.getByRole('heading', { name: 'Opportunities' })).toBeVisible();

    await page.getByRole('link', { name: 'New opportunity' }).click();
    await page.getByLabel('Title').fill('E2E verified SME growth grant');
    await page.getByLabel('Slug').fill(slug);
    await page
      .getByLabel('Public summary')
      .fill('A verified grant used by the end-to-end suite to exercise publication.');
    await page.getByLabel('Official application URL').fill('https://e2e.example.org/grants/apply');
    await page.getByLabel('Funding provider').selectOption(providerId);
    await page.getByLabel('Source').selectOption(sourceId);
    if (categoryId) {
      await page.getByLabel('Category', { exact: true }).selectOption(categoryId);
    }
    // "Currency" also appears in the programme budget label, so match exactly.
    await page.getByLabel('Currency', { exact: true }).selectOption('NGN');
    await page.getByLabel('Minimum award').fill('500000');
    await page.getByLabel('Maximum award').fill('2500000');
    await page.getByLabel('Country').selectOption('NG');
    await page.getByLabel('Closes').fill('2030-06-30T17:00');
    await page.getByLabel('Deadline timezone').fill('Africa/Lagos');
    await page.getByLabel('SMEs').check();

    await page.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByText(/Draft created\./)).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'E2E verified SME growth grant' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Add requirement' }).click();
    await page
      .getByPlaceholder('e.g. Registered in Nigeria for at least two years')
      .fill('Registered in Nigeria');
    await page.getByRole('button', { name: 'Save requirements' }).click();
    await expect(page.getByText('Saved 1 eligibility requirement(s).')).toBeVisible();

    await page.getByRole('button', { name: 'Record verification' }).click();
    await expect(page.getByText('Verification recorded.')).toBeVisible();

    await page.getByRole('button', { name: 'Submit for review' }).click();
    await expect(page.getByText('Submitted for review.')).toBeVisible();

    await page.getByRole('button', { name: 'Approve and publish' }).click();
    await expect(page.getByText(/Approved and published/)).toBeVisible();

    const row = await client.query<{ publication_status: string; verification_status: string }>(
      `select publication_status, verification_status from opportunities where slug = $1`,
      [slug],
    );
    expect(row.rows[0]).toEqual({
      publication_status: 'published',
      verification_status: 'verified',
    });

    const revisions = await client.query<{ action: string }>(
      `select r.action from opportunity_revisions r
       join opportunities o on o.id = r.opportunity_id
       where o.slug = $1 order by r.created_at`,
      [slug],
    );
    expect(revisions.rows.map((entry) => entry.action)).toEqual([
      'created',
      'eligibility_updated',
      'verified',
      'submitted',
      'approved',
    ]);

    await page.goto(`/opportunities/${slug}`);
    await expect(
      page.getByRole('heading', { name: 'E2E verified SME growth grant' }),
    ).toBeVisible();
    await expect(page.getByText('Verified source')).toBeVisible();
    await expect(page.getByText('Registered in Nigeria')).toBeVisible();
  });

  test('withdraws the published opportunity and hides it from the catalogue', async ({ page }) => {
    const address = email('admin');
    await signIn(page, address);

    const row = await client.query<{ id: string }>(`select id from opportunities where slug = $1`, [
      slug,
    ]);
    const id = row.rows[0]?.id;
    if (!id) throw new Error('published fixture missing');

    await page.goto(`/admin/opportunities/${id}`);
    await page.getByLabel('Review or withdrawal note').fill('The provider closed the call early.');
    await page.getByRole('button', { name: 'Withdraw' }).click();
    await expect(page.getByText(/Withdrawn\. It is no longer visible/)).toBeVisible();

    await page.goto(`/opportunities/${slug}`);
    await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
  });
});
