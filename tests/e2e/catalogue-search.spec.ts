import { Client } from 'pg';
import { expect, test } from '@playwright/test';

/**
 * Browser coverage for the public catalogue's search, filters, sorting and detail
 * pages. Runs only when E2E_DATABASE_URL points at a migrated CARAVAN database.
 * Fixtures are clearly named test records and are removed afterwards.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;

const PREFIX = 'e2e-search';
const PROVIDER_SLUG = `${PREFIX}-provider`;

const FIXTURES = {
  solar: {
    slug: `${PREFIX}-solar-grant`,
    title: 'E2E Search Solar Grant',
  },
  loan: {
    slug: `${PREFIX}-health-loan`,
    title: 'E2E Search Health Loan',
  },
  scholarship: {
    slug: `${PREFIX}-study-scholarship`,
    title: 'E2E Search Study Scholarship',
  },
  draft: {
    slug: `${PREFIX}-draft-grant`,
    title: 'E2E Search Draft Grant',
  },
};

let client: Client;

async function cleanup(): Promise<void> {
  await client.query(`delete from opportunities where slug like $1`, [`${PREFIX}%`]);
  await client.query('delete from opportunity_sources where name like $1', [`${PREFIX}%`]);
  await client.query('delete from funding_providers where slug = $1', [PROVIDER_SLUG]);
}

async function seed(): Promise<void> {
  await cleanup();

  const provider = await client.query<{ id: string }>(
    `insert into funding_providers (name, slug, type, country_code, website_url, description)
     values ('E2E Search Foundation', $1, 'foundation', 'NG',
             'https://e2e-search.example.org', 'A clearly labelled test provider for browser tests.')
     returning id`,
    [PROVIDER_SLUG],
  );
  const providerId = provider.rows[0]!.id;

  const source = await client.query<{ id: string }>(
    `insert into opportunity_sources (provider_id, name, kind, url)
     values ($1, '${PREFIX} source', 'official_website', 'https://e2e-search.example.org/source')
     returning id`,
    [providerId],
  );
  const sourceId = source.rows[0]!.id;

  const category = await client.query<{ id: string }>(
    `select id from opportunity_categories where slug = 'infrastructure'`,
  );
  const categoryId = category.rows[0]?.id ?? null;

  const insert = (values: {
    slug: string;
    title: string;
    summary: string;
    fundingType: string;
    currencyCode: string | null;
    amountFixed?: string;
    amountMin?: string;
    amountMax?: string;
    applicantTypes: string[];
    countryCode: string;
    closesAt: string | null;
    publicationStatus: string;
    verificationStatus: string;
  }) => {
    const now = new Date().toISOString();
    const verifiedAt = values.verificationStatus === 'verified' ? now : null;
    const publishedAt = values.publicationStatus === 'published' ? now : null;

    return client.query(
      `insert into opportunities (
         slug, title, summary, description, funding_type, category_id, provider_id, source_id,
         currency_code, amount_fixed, amount_min, amount_max, funding_certainty, funding_model,
         geographic_scope, country_code, region_code, applicant_types, eligibility_summary,
         closes_at, deadline_timezone, official_url, verification_status, publication_status,
         last_verified_at, published_at, submitted_at, reviewed_at
       ) values (
         $1, $2, $3, 'First paragraph of the test description.\n\nSecond paragraph.',
         $4, $5, $6, $7, $8, $9, $10, $11, 'confirmed', 'non_repayable_grant',
         'national', $12, 'africa', $13, 'Registered entities operating in the test market.',
         $14::timestamptz, 'Africa/Lagos', $15, $16, $17,
         $18::timestamptz, $18::timestamptz, $18::timestamptz, $18::timestamptz
       )`,
      [
        values.slug,
        values.title,
        values.summary,
        values.fundingType,
        categoryId,
        providerId,
        sourceId,
        values.currencyCode,
        values.amountFixed ?? null,
        values.amountMin ?? null,
        values.amountMax ?? null,
        values.countryCode,
        values.applicantTypes,
        values.closesAt,
        `https://e2e-search.example.org/apply/${values.slug}`,
        values.verificationStatus,
        values.publicationStatus,
        publishedAt ?? verifiedAt,
      ],
    );
  };

  await insert({
    slug: FIXTURES.solar.slug,
    title: FIXTURES.solar.title,
    summary: 'Capital grant for solar mini-grid developers in the test market.',
    fundingType: 'grant',
    currencyCode: 'NGN',
    amountFixed: '5000000.00',
    applicantTypes: ['sme', 'startup'],
    countryCode: 'NG',
    closesAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
    publicationStatus: 'published',
    verificationStatus: 'verified',
  });

  await insert({
    slug: FIXTURES.loan.slug,
    title: FIXTURES.loan.title,
    summary: 'Working capital loans for hospitals modernising equipment.',
    fundingType: 'loan',
    currencyCode: 'NGN',
    amountMin: '2000000.00',
    amountMax: '12000000.00',
    applicantTypes: ['hospital'],
    countryCode: 'NG',
    closesAt: new Date(Date.now() + 40 * 86_400_000).toISOString(),
    publicationStatus: 'published',
    verificationStatus: 'verified',
  });

  await insert({
    slug: FIXTURES.scholarship.slug,
    title: FIXTURES.scholarship.title,
    summary: 'Tuition support for postgraduate students. Award not yet confirmed.',
    fundingType: 'scholarship',
    currencyCode: null,
    applicantTypes: ['student'],
    countryCode: 'KE',
    closesAt: null,
    publicationStatus: 'published',
    verificationStatus: 'verified',
  });

  await insert({
    slug: FIXTURES.draft.slug,
    title: FIXTURES.draft.title,
    summary: 'A draft record that must never appear in the public catalogue.',
    fundingType: 'grant',
    currencyCode: 'NGN',
    amountFixed: '1000000.00',
    applicantTypes: ['sme'],
    countryCode: 'NG',
    closesAt: new Date(Date.now() + 20 * 86_400_000).toISOString(),
    publicationStatus: 'draft',
    verificationStatus: 'unverified',
  });

  const solar = await client.query<{ id: string }>(`select id from opportunities where slug = $1`, [
    FIXTURES.solar.slug,
  ]);

  await client.query(
    `insert into eligibility_requirements (opportunity_id, kind, label, description, is_mandatory)
     values ($1, 'required_document', 'CAC registration certificate',
             'Upload a current CAC certificate.', true),
            ($1, 'registration', 'Registered in Nigeria',
             'The applicant must be registered in Nigeria.', true)`,
    [solar.rows[0]!.id],
  );
}

test.describe('catalogue search and discovery', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping data-backed catalogue tests');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await seed();
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('lists published fixtures and hides drafts', async ({ page }) => {
    await page.goto('/opportunities?q=E2E%20Search');

    await expect(page.getByRole('heading', { name: FIXTURES.solar.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: FIXTURES.loan.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: FIXTURES.draft.title })).toHaveCount(0);
    await expect(page.getByText(/Showing 1–3 of 3 published opportunities/)).toBeVisible();
  });

  test('narrows results with the search box', async ({ page }) => {
    await page.goto('/opportunities');
    await page
      .getByRole('searchbox', { name: 'Search funding opportunities' })
      .fill('E2E Search Solar');
    await page.getByRole('button', { name: 'Search' }).click();

    await expect(page).toHaveURL(/q=E2E\+Search\+Solar|q=E2E%20Search%20Solar/);
    await expect(page.getByRole('heading', { name: FIXTURES.solar.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: FIXTURES.loan.title })).toHaveCount(0);
  });

  test('does not treat wildcard characters as patterns', async ({ page }) => {
    await page.goto('/opportunities?q=%25olar%20E2E');

    await expect(page.getByText('No opportunities match these filters')).toBeVisible();
    await expect(page.getByRole('heading', { name: FIXTURES.solar.title })).toHaveCount(0);
  });

  test('combines a search term with a funding type filter', async ({ page }) => {
    await page.goto('/opportunities?q=E2E%20Search&type=loan');

    await expect(page.getByRole('heading', { name: FIXTURES.loan.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: FIXTURES.solar.title })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Remove filter: Loan$/i })).toBeVisible();
  });

  test('filters by country and shows the active filter chip', async ({ page }) => {
    await page.goto('/opportunities?q=E2E%20Search&country=KE');

    await expect(page.getByRole('heading', { name: FIXTURES.scholarship.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: FIXTURES.solar.title })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /Remove filter: Kenya/i })).toBeVisible();
  });

  test('excludes records with no stated amount from an award filter', async ({ page }) => {
    await page.goto('/opportunities?q=E2E%20Search&currency=NGN&min=10000000');

    await expect(page.getByRole('heading', { name: FIXTURES.loan.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: FIXTURES.scholarship.title })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: FIXTURES.solar.title })).toHaveCount(0);
  });

  test('sorts by highest award and keeps unknown amounts last', async ({ page }) => {
    await page.goto('/opportunities?q=E2E%20Search&sort=award_desc');

    const cards = page.getByRole('heading', { level: 3 });
    await expect(cards.first()).toHaveText(FIXTURES.loan.title);
    await expect(cards.last()).toHaveText(FIXTURES.scholarship.title);
  });

  test('reports invalid filters instead of silently ignoring them', async ({ page }) => {
    await page.goto('/opportunities?q=E2E%20Search&type=bribe&min=500');

    await expect(page.getByRole('status')).toContainText(
      'These filters were ignored because their values were not valid',
    );
    await expect(page.getByRole('status')).toContainText('funding type');
  });

  test('marks filtered views as non-indexable but keeps a canonical URL', async ({ page }) => {
    await page.goto('/opportunities?q=E2E%20Search');

    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/opportunities$/);
  });

  test('shows a full opportunity record on the detail page', async ({ page }) => {
    await page.goto(`/opportunities/${FIXTURES.solar.slug}`);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(FIXTURES.solar.title);
    await expect(page.getByRole('heading', { name: 'Funding overview' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Eligibility' })).toBeVisible();
    await expect(page.getByText('CAC registration certificate')).toBeVisible();
    await expect(page.getByText('Eligible locations')).toBeVisible();
    await expect(page.getByText('Africa/Lagos')).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Open official application page' }),
    ).toHaveAttribute('href', `https://e2e-search.example.org/apply/${FIXTURES.solar.slug}`);
    await expect(page.getByText('CARAVAN does not submit applications').first()).toBeVisible();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      new RegExp(`/opportunities/${FIXTURES.solar.slug}$`),
    );
  });

  test('states clearly which facts are not recorded', async ({ page }) => {
    await page.goto(`/opportunities/${FIXTURES.scholarship.slug}`);

    await expect(page.getByRole('heading', { name: 'Not stated in this record' })).toBeVisible();
    await expect(page.getByText(/does not state: the award amount/)).toBeVisible();
  });

  test('returns a real 404 for an unpublished opportunity', async ({ page }) => {
    const response = await page.goto(`/opportunities/${FIXTURES.draft.slug}`);

    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('This page does not exist');
  });

  test('keeps the empty state honest when nothing matches', async ({ page }) => {
    await page.goto('/opportunities?q=zzz-no-such-funding-programme');

    await expect(page.getByText('No opportunities match these filters')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Clear all filters' }).first()).toBeVisible();
  });
});
