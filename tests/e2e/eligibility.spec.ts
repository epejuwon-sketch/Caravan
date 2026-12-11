import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * Eligibility matching against real, seeded records.
 *
 * The suite proves three things the product claims: only published and verified
 * records are evaluated, every verdict carries a stated reason, and a field the
 * applicant has not provided is reported as unknown rather than failed.
 *
 * Run with: npm run test:e2e   (requires E2E_DATABASE_URL)
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';
const SME_SLUG = 'e2e-eligibility-sme-grant';
const NGO_SLUG = 'e2e-eligibility-ngo-grant';
const DRAFT_SLUG = 'e2e-eligibility-draft-grant';

let client: Client;
const runId = `elg${Date.now().toString(36)}`;

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  // Scoped to this run so a parallel spec's records are never removed.
  await client.query(`delete from users where email like '%${runId}${EMAIL_DOMAIN}'`);
  await client.query(`delete from rate_limit_buckets where key like 'profile.%'`);
  await client.query(`delete from rate_limit_buckets where key like 'eligibility.%'`);
  await client.query(`delete from opportunities where slug like 'e2e-eligibility-%'`);
  await client.query(`delete from opportunity_sources where name like 'E2E eligibility%'`);
  await client.query(`delete from funding_providers where slug like 'e2e-eligibility-%'`);
}

async function seed(): Promise<void> {
  const provider = await client.query<{ id: string }>(
    `insert into funding_providers (name, slug, type, country_code)
     values ('E2E Eligibility Foundation', 'e2e-eligibility-foundation', 'foundation', 'NG')
     returning id`,
  );
  const providerId = provider.rows[0]!.id;

  const source = await client.query<{ id: string }>(
    `insert into opportunity_sources (provider_id, name, kind, url, country_code, is_official, verification_status, verified_at)
     values ($1, 'E2E eligibility source', 'official_website', 'https://e2e-eligibility.example.org/funding', 'NG', true, 'verified', now())
     returning id`,
    [providerId],
  );
  const sourceId = source.rows[0]!.id;

  const insert = async (values: {
    slug: string;
    title: string;
    applicantTypes: string;
    publicationStatus: string;
    verificationStatus: string;
    publishedAt?: string | null;
  }) => {
    const row = await client.query<{ id: string }>(
      `insert into opportunities (
         slug, title, summary, description, funding_type, provider_id, source_id,
         currency_code, amount_fixed, geographic_scope, country_code, region_code,
         applicant_types, closes_at, official_url, verification_status,
         publication_status, last_verified_at, published_at, reviewed_at, submitted_at
       ) values (
         $1, $2, 'Seeded eligibility record.', 'Seeded record for the eligibility suite.',
         'grant', $3, $4, 'NGN', 4000000.00, 'national', 'NG', 'africa',
         $5::text[]::applicant_type[], now() + interval '45 days',
         'https://e2e-eligibility.example.org/apply', $6, $7,
         case when $8::timestamptz is null then null else now() end,
         now(), now(), now()
       )
       returning id`,
      [
        values.slug,
        values.title,
        providerId,
        sourceId,
        `{${values.applicantTypes}}`,
        values.verificationStatus,
        values.publicationStatus,
        values.publishedAt === undefined ? 'now' : values.publishedAt,
      ],
    );
    return row.rows[0]!.id;
  };

  const smeId = await insert({
    slug: SME_SLUG,
    title: 'E2E Agriculture Grant for SMEs',
    applicantTypes: 'sme',
    publicationStatus: 'published',
    verificationStatus: 'verified',
  });

  await client.query(
    `insert into eligibility_requirements (opportunity_id, kind, label, description, is_mandatory, structured, sort_order)
     values
       ($1, 'geography', 'Geography', 'Open to Nigerian applicants.', true, '{"countryCodes":["NG"]}'::jsonb, 1),
       ($1, 'sector', 'Sector', 'Agriculture only.', true, '{"sectors":["Agriculture"]}'::jsonb, 2),
       ($1, 'required_document', 'Audited accounts', 'Two years of audited accounts.', true, '{"documents":["Audited accounts"]}'::jsonb, 3)`,
    [smeId],
  );

  const ngoId = await insert({
    slug: NGO_SLUG,
    title: 'E2E NGO Capacity Grant',
    applicantTypes: 'ngo',
    publicationStatus: 'published',
    verificationStatus: 'verified',
  });

  await client.query(
    `insert into eligibility_requirements (opportunity_id, kind, label, description, is_mandatory, structured, sort_order)
     values ($1, 'sector', 'Sector', 'Health programmes only.', true, '{"sectors":["Health"]}'::jsonb, 1)`,
    [ngoId],
  );

  // Verified but not yet published: must never be evaluated or shown.
  const draftId = await insert({
    slug: DRAFT_SLUG,
    title: 'E2E Unverified Draft Grant',
    applicantTypes: 'sme',
    publicationStatus: 'draft',
    verificationStatus: 'pending_review',
    publishedAt: null,
  });
  await client.query(
    `insert into eligibility_requirements (opportunity_id, kind, label, is_mandatory, structured, sort_order)
     values ($1, 'sector', 'Sector', true, '{"sectors":["Agriculture"]}'::jsonb, 1)`,
    [draftId],
  );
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

test.describe('eligibility matching', () => {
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

  test('matches a profile against verified records and explains every verdict', async ({
    page,
  }) => {
    await register(page, 'Eligibility Applicant', email('applicant'));

    // Without a profile there is nothing to compare, and the page says so.
    await page.goto('/matches');
    await expect(
      page.getByRole('heading', { name: 'Create a profile to see matches' }),
    ).toBeVisible();

    await page.goto('/profile');
    await page.getByLabel('Applicant type').selectOption('sme');
    await page.getByLabel('Country').selectOption('NG');
    await page.getByLabel('Sectors', { exact: true }).fill('Agriculture');
    await page.getByLabel('Registration status').selectOption('registered');
    await page.getByLabel('Registration types').fill('CAC');
    await page.getByRole('button', { name: 'Create profile' }).click();
    await expect(page.getByText('Profile saved.')).toBeVisible();

    await page.goto('/matches');
    await expect(page.getByRole('heading', { name: 'Opportunities that may fit' })).toBeVisible();

    const card = page.locator('article', { hasText: 'E2E Agriculture Grant for SMEs' });
    await expect(card).toBeVisible();
    // The NGO-only record fails the applicant-type rule, so it is hidden.
    await expect(page.getByText('E2E NGO Capacity Grant')).toHaveCount(0);
    // Unverified records are never evaluated.
    await expect(page.getByText('E2E Unverified Draft Grant')).toHaveCount(0);

    await card.getByRole('link', { name: 'Why this match →' }).click();
    await expect(page).toHaveURL(new RegExp(`/matches/${SME_SLUG}`));

    // The document requirement cannot be verified, so the outcome is honest
    // about the uncertainty rather than claiming a full match.
    await expect(page.getByText('More information needed').first()).toBeVisible();
    await expect(page.getByText('Open to applicants in NG.')).toBeVisible();
    await expect(
      page.getByText(
        'This record asks for Audited accounts. CARAVAN cannot see whether you hold them.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What is still open' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Check before applying' })).toBeVisible();

    // The AI explanation is unavailable here, and the page says that instead of
    // pretending an integration exists.
    await expect(page.getByText('AURIELA is not configured in this environment')).toBeVisible();

    // Conflicts are available on request, with the reason stated.
    await page.goto('/matches?showConflicts=1');
    const conflictCard = page.locator('article', { hasText: 'E2E NGO Capacity Grant' });
    await expect(conflictCard).toBeVisible();
    await expect(conflictCard.getByText('Not a match')).toBeVisible();
    await conflictCard.getByRole('link', { name: 'Why this match →' }).click();
    await expect(
      page.getByText('This record is limited to ngo; your profile states sme.'),
    ).toBeVisible();
  });

  test('an unknown profile field is reported as unknown, never as a failure', async ({ page }) => {
    await register(page, 'Eligibility Quiet', email('quiet'));

    await page.goto('/profile');
    await page.getByLabel('Applicant type').selectOption('sme');
    await page.getByLabel('Country').selectOption('NG');
    // No sectors, no registration details.
    await page.getByRole('button', { name: 'Create profile' }).click();
    await expect(page.getByText('Profile saved.')).toBeVisible();

    await page.goto(`/matches/${SME_SLUG}`);
    await expect(
      page.getByText('Your profile does not list any sectors.', { exact: true }),
    ).toBeVisible();
    // Nothing is scored as failed, so no conflict outcome is shown.
    await expect(page.getByText('Does not meet a stated requirement')).toHaveCount(0);
  });

  test('switching matching off keeps the profile but shows no matches', async ({ page }) => {
    await register(page, 'Eligibility Paused', email('paused'));

    await page.goto('/profile');
    await page.getByLabel('Applicant type').selectOption('sme');
    await page.getByLabel('Country').selectOption('NG');
    await page.getByLabel('Use my profile for matching').uncheck();
    await page.getByRole('button', { name: 'Create profile' }).click();
    await expect(page.getByText('Profile saved.')).toBeVisible();

    await page.goto('/matches');
    await expect(page.getByRole('heading', { name: 'Matching is switched off' })).toBeVisible();
  });
});
