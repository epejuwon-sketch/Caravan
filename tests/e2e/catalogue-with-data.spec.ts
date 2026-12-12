import { Client } from 'pg';
import { expect, test } from '@playwright/test';

/**
 * Data-backed browser tests. They run only when E2E_DATABASE_URL points at a
 * migrated CARAVAN database. Fixtures are clearly named test records and are
 * removed afterwards; nothing here is production data.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;

const FIXTURE = {
  providerSlug: 'e2e-fixture-provider',
  publishedSlug: 'e2e-fixture-published-grant',
  fixedSlug: 'e2e-fixture-fixed-award',
  draftSlug: 'e2e-fixture-draft-grant',
  publishedTitle: 'E2E Fixture Published Grant',
  fixedTitle: 'E2E Fixture Fixed Award',
  draftTitle: 'E2E Fixture Draft Grant',
  officialUrl: 'https://provider.example.org/e2e-fixture/apply',
  sourceUrl: 'https://provider.example.org/e2e-fixture',
};

let client: Client;

async function cleanup(): Promise<void> {
  await client.query('delete from opportunities where slug = any($1)', [
    [FIXTURE.publishedSlug, FIXTURE.fixedSlug, FIXTURE.draftSlug],
  ]);
  await client.query('delete from opportunity_sources where name = $1', ['E2E fixture source']);
  await client.query('delete from funding_providers where slug = $1', [FIXTURE.providerSlug]);
}

test.describe('catalogue backed by a real database', () => {
  // Fixtures are shared, so the file must run in a single worker.
  test.describe.configure({ mode: 'serial' });
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping data-backed catalogue tests');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await cleanup();

    const provider = await client.query<{ id: string }>(
      `insert into funding_providers (name, slug, type, country_code)
       values ('E2E Fixture Provider', $1, 'foundation', 'NG') returning id`,
      [FIXTURE.providerSlug],
    );
    const providerId = provider.rows[0]!.id;

    const source = await client.query<{ id: string }>(
      `insert into opportunity_sources (provider_id, name, kind, url)
       values ($1, 'E2E fixture source', 'official_website', $2) returning id`,
      [providerId, FIXTURE.sourceUrl],
    );
    const sourceId = source.rows[0]!.id;

    const published = await client.query<{ id: string }>(
      `insert into opportunities (
         slug, title, summary, description, funding_type, provider_id, source_id,
         currency_code, amount_min, amount_max, geographic_scope, country_code,
         applicant_types, eligibility_summary, closes_at, official_url,
         verification_status, publication_status, last_verified_at, published_at,
         reviewed_at, submitted_at
       ) values (
         $1, $2, 'A fixture grant used for automated verification.',
         'First paragraph of the fixture description.\n\nSecond paragraph of the fixture description.',
         'grant', $3, $4, 'NGN', '500000.00', '2500000.00', 'national', 'NG',
         array['sme','startup']::applicant_type[], 'Registered SMEs operating in Nigeria.',
         now() + interval '30 days', $5, 'verified', 'published', now(), now(), now(), now()
       ) returning id`,
      [FIXTURE.publishedSlug, FIXTURE.publishedTitle, providerId, sourceId, FIXTURE.officialUrl],
    );

    await client.query(
      `insert into eligibility_requirements (opportunity_id, kind, label, description, is_mandatory)
       values ($1, 'registration', 'CAC registration', 'Provide a CAC certificate.', true)`,
      [published.rows[0]!.id],
    );

    await client.query(
      `insert into opportunities (
         slug, title, summary, funding_type, provider_id, source_id, currency_code,
         amount_fixed, geographic_scope, country_code, applicant_types, closes_at,
         deadline_timezone, official_url, verification_status, publication_status,
         last_verified_at, published_at, reviewed_at, submitted_at
       ) values (
         $1, $2, 'A fixture with a single stated award amount.', 'grant', $3, $4, 'NGN',
         '750000.00', 'national', 'NG', array['sme']::applicant_type[],
         now() + interval '45 days', 'Africa/Lagos', $5, 'verified', 'published',
         now(), now(), now(), now()
       )`,
      [
        FIXTURE.fixedSlug,
        FIXTURE.fixedTitle,
        providerId,
        sourceId,
        'https://provider.example.org/e2e-fixture/fixed',
      ],
    );

    await client.query(
      `insert into opportunities (
         slug, title, funding_type, provider_id, source_id, currency_code,
         amount_min, geographic_scope, country_code, applicant_types, official_url,
         verification_status, publication_status
       ) values (
         $1, $2, 'grant', $3, $4, 'NGN', '100000.00', 'national', 'NG',
         array['ngo']::applicant_type[], 'https://provider.example.org/e2e-fixture/draft',
         'pending_review', 'draft'
       )`,
      [FIXTURE.draftSlug, FIXTURE.draftTitle, providerId, sourceId],
    );
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('lists the verified opportunity with its verification status', async ({ page }) => {
    await page.goto('/opportunities');

    const card = page.getByRole('article').filter({ hasText: FIXTURE.publishedTitle });
    await expect(card).toBeVisible();
    await expect(card.getByText('Verified source')).toBeVisible();
    await expect(card.getByText('₦500,000 – ₦2,500,000')).toBeVisible();
    await expect(card.getByText('E2E Fixture Provider')).toBeVisible();
  });

  test('shows a single stated award amount on the card', async ({ page }) => {
    await page.goto('/opportunities?q=E2E%20Fixture%20Fixed');

    const card = page.getByRole('article').filter({ hasText: FIXTURE.fixedTitle });
    await expect(card).toBeVisible();
    await expect(card.getByText('₦750,000')).toBeVisible();
  });

  test('never lists a draft or unverified opportunity', async ({ page }) => {
    await page.goto('/opportunities');
    await expect(page.getByText(FIXTURE.draftTitle)).toHaveCount(0);
  });

  test('returns a real 404 for an unpublished opportunity slug', async ({ page }) => {
    const response = await page.goto(`/opportunities/${FIXTURE.draftSlug}`);
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
  });

  test('shows the full record with eligibility, source and official link', async ({ page }) => {
    await page.goto(`/opportunities/${FIXTURE.publishedSlug}`);

    await expect(
      page.getByRole('heading', { level: 1, name: FIXTURE.publishedTitle }),
    ).toBeVisible();
    await expect(page.getByText('CAC registration')).toBeVisible();
    await expect(page.getByText('E2E fixture source')).toBeVisible();
    await expect(page.getByText('Registered SMEs operating in Nigeria.')).toBeVisible();
    await expect(page.getByText(/First paragraph of the fixture description/)).toBeVisible();
    await expect(page.getByText(/Second paragraph of the fixture description/)).toBeVisible();

    const applyLink = page.getByRole('link', { name: 'Open official application page' });
    await expect(applyLink).toHaveAttribute('href', FIXTURE.officialUrl);
    await expect(applyLink).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(applyLink).toHaveAttribute('target', '_blank');

    await expect(page.getByText(/CARAVAN does not submit applications/i).first()).toBeVisible();
  });

  test('filters by funding type using real records', async ({ page }) => {
    await page.goto('/opportunities?type=grant');
    await expect(page.getByText(FIXTURE.publishedTitle)).toBeVisible();

    // Scoped to this fixture's title so other spec files' records cannot satisfy it.
    await page.goto('/opportunities?q=E2E%20Fixture&type=loan');
    await expect(
      page.getByRole('heading', { name: 'No opportunities match these filters' }),
    ).toBeVisible();
  });

  test('search matches the record and ignores SQL wildcards', async ({ page }) => {
    await page.goto('/opportunities?q=Fixture');
    await expect(page.getByText(FIXTURE.publishedTitle)).toBeVisible();

    await page.goto('/opportunities?q=%25');
    await expect(page.getByText(FIXTURE.publishedTitle)).toHaveCount(0);
  });
});
