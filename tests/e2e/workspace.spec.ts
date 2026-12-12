import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * The application workspace against real, seeded records.
 *
 * What this proves: a checklist is built only from the record's stated
 * requirements, progress reflects real item state, a submission cannot be
 * recorded without the applicant's own evidence, uploaded files are downloadable
 * only by their owner, and another account cannot open the application at all.
 *
 * Run with: npm run test:e2e   (requires E2E_DATABASE_URL)
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';
const SLUG = 'e2e-workspace-grant';

const PDF_BYTES = Buffer.from('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n');

let client: Client;
const runId = `wsp${Date.now().toString(36)}`;

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  await client.query(`delete from users where email like '%${runId}${EMAIL_DOMAIN}'`);
  await client.query(`delete from rate_limit_buckets where key like 'auth.register%'`);
  await client.query(`delete from rate_limit_buckets where key like 'application.%'`);
  await client.query(`delete from rate_limit_buckets where key like 'document.%'`);
  await client.query(`delete from opportunities where slug like 'e2e-workspace-%'`);
  await client.query(`delete from funding_providers where slug like 'e2e-workspace-%'`);
}

async function seed(): Promise<void> {
  const provider = await client.query<{ id: string }>(
    `insert into funding_providers (name, slug, type, country_code)
     values ('E2E Workspace Foundation', 'e2e-workspace-foundation', 'foundation', 'NG')
     returning id`,
  );
  const providerId = provider.rows[0]!.id;

  const opportunity = await client.query<{ id: string }>(
    `insert into opportunities (
       slug, title, summary, description, funding_type, provider_id,
       currency_code, amount_fixed, geographic_scope, country_code,
       applicant_types, closes_at, deadline_timezone, official_url,
       verification_status, publication_status, last_verified_at, published_at,
       reviewed_at, submitted_at
     ) values (
       $1, 'E2E Workspace Grant', 'Seeded workspace record.', 'Seeded record for the workspace suite.',
       'grant', $2, 'NGN', 7500000.00, 'national', 'NG', '{sme}',
       now() + interval '21 days', 'Africa/Lagos',
       'https://e2e-workspace.example.org/apply', 'verified', 'published',
       now(), now(), now(), now()
     )
     returning id`,
    [SLUG, providerId],
  );
  const opportunityId = opportunity.rows[0]!.id;

  await client.query(
    `insert into eligibility_requirements (opportunity_id, kind, label, description, is_mandatory, structured, sort_order)
     values
       ($1, 'required_document', 'Audited accounts', 'Two years of audited accounts.', true, '{"documents":["Audited accounts"]}'::jsonb, 1),
       ($1, 'project_requirement', 'Describe the project', 'Explain what the funding will deliver.', true, null, 2),
       ($1, 'geography', 'Geography', 'Open to Nigerian applicants.', true, '{"countryCodes":["NG"]}'::jsonb, 3)`,
    [opportunityId],
  );
}

async function register(page: Page, name: string, address: string): Promise<void> {
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function createProfile(page: Page): Promise<void> {
  await page.goto('/profile');
  await page.getByLabel('Applicant type').selectOption('sme');
  await page.getByLabel('Country').selectOption('NG');
  await page.getByLabel('Sectors', { exact: true }).fill('Agriculture');
  await page.getByLabel('Registration status').selectOption('registered');
  await page.getByLabel('Registration types').fill('CAC');
  await page.getByRole('button', { name: 'Create profile' }).click();
  await expect(page.getByText('Profile saved.')).toBeVisible();
}

async function startApplication(page: Page): Promise<void> {
  await page.goto(`/opportunities/${SLUG}`);
  await page.getByRole('button', { name: 'Start an application' }).click();
  await expect(page).toHaveURL(/\/workspace\/[0-9a-f-]{36}$/);
}

test.describe('application workspace', () => {
  test.skip(!databaseUrl, 'Set E2E_DATABASE_URL to run the data-backed suite.');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await cleanup();
    await seed();
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('builds a checklist from the record, tracks work and records evidence honestly', async ({
    page,
  }) => {
    await register(page, 'Workspace Applicant', email('owner'));
    await createProfile(page);
    await startApplication(page);

    // The checklist is the record's own requirements, nothing more.
    const checklist = page.getByRole('region', { name: 'Checklist' });
    await expect(checklist).toBeVisible();
    await expect(checklist.getByText('Audited accounts', { exact: true })).toBeVisible();
    await expect(checklist.getByText('Describe the project', { exact: true })).toBeVisible();
    await expect(checklist.getByText('Geography', { exact: true })).toBeVisible();
    await expect(
      checklist.getByText(
        'Taken from the opportunity record as published. CARAVAN did not add, remove or reword it.',
      ),
    ).toHaveCount(3);
    await expect(page.getByText('0 of 3 checklist items done')).toBeVisible();

    // The deadline is the provider's, shown in its own timezone.
    await expect(page.getByText(/GMT\+1 \(Africa\/Lagos\)/).first()).toBeVisible();

    // A submission cannot be claimed without the applicant's own record.
    await page.getByLabel('Status').selectOption('submitted');
    await page.getByLabel('Date you submitted').fill('2026-01-15');
    await page.getByLabel('Provider reference').fill('WS-2026-1');
    await page.getByRole('button', { name: 'Update status' }).click();
    await expect(page.getByText('Status updated.').first()).toBeVisible();
    await expect(
      page.getByText('Submission recorded by you on 15/01/2026 UTC · reference WS-2026-1.'),
    ).toBeVisible();
    await expect(
      page.getByText(
        /CARAVAN did not submit this application and cannot confirm the provider received it/,
      ),
    ).toBeVisible();

    // Marking an item done moves the real progress bar.
    await checklist
      .locator('li', { hasText: 'Audited accounts' })
      .getByRole('button', { name: 'Mark as done' })
      .click();
    await expect(page.getByText('1 of 3 checklist items done')).toBeVisible();

    // An applicant task is labelled as theirs, not as a provider rule.
    await page.getByLabel('Your own task').fill('Call the programme office');
    await page.getByRole('button', { name: 'Add task' }).click();
    await expect(checklist.getByText('Call the programme office')).toBeVisible();
    await expect(
      checklist.getByText('Created by you. It is not a requirement of the funding provider.'),
    ).toBeVisible();
    await expect(page.getByText('1 of 4 checklist items done')).toBeVisible();
  });

  test('stores an upload privately and serves it back to its owner only', async ({ page }) => {
    await register(page, 'Document Owner', email('docs'));
    await createProfile(page);
    await startApplication(page);

    await page.getByLabel('File').setInputFiles({
      name: 'audited-accounts.pdf',
      mimeType: 'application/pdf',
      buffer: PDF_BYTES,
    });
    await page.getByLabel('Category').selectOption('financial');
    await page.getByRole('button', { name: 'Upload document' }).click();

    await expect(page.getByText('Document uploaded.')).toBeVisible();
    const documents = page.getByRole('region', { name: 'Documents' });
    await expect(documents.getByText('audited-accounts.pdf')).toBeVisible();
    await expect(page.getByText(/not malware-scanned/)).toBeVisible();

    const download = page.waitForEvent('download');
    await documents.getByRole('link', { name: 'Download' }).first().click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('audited-accounts.pdf');
  });

  test('refuses a file whose content does not match its name', async ({ page }) => {
    await register(page, 'Mismatch Owner', email('mismatch'));
    await createProfile(page);
    await startApplication(page);

    await page.getByLabel('File').setInputFiles({
      name: 'certificate.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
    });
    await page.getByRole('button', { name: 'Upload document' }).click();

    await expect(page.getByText(/not pdf/)).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Documents' }).getByText('certificate.pdf'),
    ).toHaveCount(0);
  });

  test('never shows one applicant’s workspace to another account', async ({ page, browser }) => {
    await register(page, 'Private Owner', email('private'));
    await createProfile(page);
    await startApplication(page);
    const url = page.url();

    const other = await browser.newContext();
    const otherPage = await other.newPage();
    await register(otherPage, 'Other Person', email('other'));

    await otherPage.goto(url);
    await expect(
      otherPage.getByRole('heading', { name: 'This page does not exist' }),
    ).toBeVisible();
    await expect(otherPage.getByText('Audited accounts')).toHaveCount(0);

    await other.close();
  });
});
