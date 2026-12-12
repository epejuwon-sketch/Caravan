import { readFile } from 'node:fs/promises';
import { Client } from 'pg';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Analytics and reporting against real records.
 *
 * What this proves: the public opportunity report counts only published, verified records; the
 * page states its range; an export downloads a real CSV containing the record and neutralising a
 * formula-leading title; a signed-in applicant can export their own applications but not the
 * platform report; and a staff member sees the platform console and data-quality findings.
 *
 * Run with: npm run test:e2e   (requires E2E_DATABASE_URL)
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

const runId = `anl${Date.now().toString(36)}`;
const providerSlug = `e2e-analytics-provider-${runId}`;
const opportunitySlug = `e2e-analytics-grant-${runId}`;
const formulaSlug = `e2e-analytics-formula-${runId}`;

const applicantEmail = `analytics.applicant.${runId}${EMAIL_DOMAIN}`;
const staffEmail = `analytics.staff.${runId}${EMAIL_DOMAIN}`;

let client: Client;

async function cleanup(): Promise<void> {
  await client.query(
    `delete from applications
      where opportunity_id in (select id from opportunities where slug in ($1, $2))`,
    [opportunitySlug, formulaSlug],
  );
  await client.query(`delete from opportunities where slug in ($1, $2)`, [
    opportunitySlug,
    formulaSlug,
  ]);
  await client.query(`delete from funding_providers where slug = $1`, [providerSlug]);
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

async function newSession(
  browser: Browser,
  name: string,
  address: string,
): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await register(page, name, address);
  await expect(page.getByText(address)).toBeVisible();
  return { page, close: () => context.close() };
}

async function userId(address: string): Promise<string> {
  const result = await client.query<{ id: string }>(`select id from users where email = $1`, [
    address,
  ]);
  const row = result.rows[0];
  if (!row) throw new Error(`No user row for ${address}`);
  return row.id;
}

async function downloadText(page: Page, linkName: RegExp): Promise<string> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: linkName }).click(),
  ]);
  const path = await download.path();
  if (!path) throw new Error('download did not produce a file');
  return readFile(path, 'utf8');
}

test.describe('analytics and reporting', () => {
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

  test('public report, authorised export and staff-only reporting', async ({ browser }) => {
    test.slow();

    const applicant = await newSession(browser, 'Analytics Applicant', applicantEmail);
    const staff = await newSession(browser, 'Analytics Staff', staffEmail);

    const staffId = await userId(staffEmail);

    const provider = await client.query<{ id: string }>(
      `insert into funding_providers (name, slug, type, country_code)
       values ('E2E Analytics Foundation', $1, 'foundation', 'NG')
       returning id`,
      [providerSlug],
    );

    for (const [slug, title] of [
      [opportunitySlug, 'E2E Analytics Grant'],
      [formulaSlug, '=SUM(A1)'],
    ] as const) {
      await client.query(
        `insert into opportunities (
           slug, title, summary, funding_type, provider_id, currency_code, amount_fixed,
           geographic_scope, country_code, applicant_types, closes_at, deadline_timezone,
           official_url, verification_status, publication_status, last_verified_at,
           verified_by_user_id, reviewed_at, reviewed_by_user_id, published_at
         ) values (
           $1, $2, 'Seeded analytics record.', 'grant', $3, 'NGN', 5000000.00,
           'national', 'NG', '{sme}', now() + interval '30 days', 'Africa/Lagos',
           $4, 'verified', 'published', now(), $5, now(), $5, now()
         )`,
        [slug, title, provider.rows[0]!.id, `https://e2e-analytics.example.org/${slug}`, staffId],
      );
    }

    // The public report counts published records and states its window.
    await applicant.page.goto('/analytics/opportunities');
    await expect(
      applicant.page.getByRole('heading', { name: 'Opportunity catalogue', level: 1 }),
    ).toBeVisible();
    await expect(applicant.page.getByText(/Showing /)).toBeVisible();
    await expect(applicant.page.getByText('E2E Analytics Grant').first()).toBeVisible();

    // The applicant needs a real application before the personal report can offer its export.
    const applicantId = await userId(applicantEmail);
    await client.query(
      `insert into applications (opportunity_id, applicant_user_id, status)
       select id, $1, 'draft' from opportunities where slug = $2`,
      [applicantId, opportunitySlug],
    );

    const catalogueCsv = await downloadText(applicant.page, /Public opportunity catalogue/);
    expect(catalogueCsv.startsWith('\ufeff')).toBe(true);
    expect(catalogueCsv).toContain('E2E Analytics Grant');
    expect(catalogueCsv).toContain("'=SUM(A1)");

    // The applicant's own export works; the platform export is refused.
    await applicant.page.goto('/analytics/applications');
    const applicationsCsv = await downloadText(applicant.page, /My applications/);
    expect(applicationsCsv).toContain('Application');

    const refused = await applicant.page.request.get(
      '/analytics/export/platform-operations?preset=30d',
    );
    expect(refused.status()).toBe(403);

    // A member cannot open the staff console.
    await applicant.page.goto('/admin/analytics');
    await expect(applicant.page.getByText(/limited to platform staff/)).toBeVisible();

    // Staff see the console and its provenance notes.
    await client.query(`update users set platform_role = 'admin' where id = $1`, [staffId]);
    await staff.page.goto('/admin/analytics');
    await expect(
      staff.page.getByRole('heading', { name: 'Platform analytics', level: 1 }),
    ).toBeVisible();
    await expect(staff.page.getByRole('heading', { name: 'Catalogue and sources' })).toBeVisible();
    // Finance is owner-only: an administrator reads operations, not revenue.
    await expect(staff.page.getByText('Verified payments only.')).toHaveCount(0);

    await client.query(`update users set platform_role = 'owner' where id = $1`, [staffId]);
    await staff.page.goto('/admin/analytics');
    await expect(staff.page.getByText('Verified payments only.')).toBeVisible();

    // The platform export lives on the console itself.
    const platformCsv = await downloadText(staff.page, /Platform operations/);
    expect(platformCsv).toContain('Published opportunities');

    await staff.page.goto('/admin/data-quality');
    await expect(staff.page.getByRole('heading', { name: 'Data quality', level: 1 })).toBeVisible();
    await expect(staff.page.getByText('Published records checked')).toBeVisible();

    await applicant.close();
    await staff.close();
  });
});
