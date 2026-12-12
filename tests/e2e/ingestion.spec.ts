import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * Source registry and ingestion review, end to end. Retrieval is exercised
 * against an unreachable host on purpose: the suite asserts that a failed
 * fetch is reported honestly and that nothing is queued from it. Records that
 * reach the review queue are seeded directly so the suite never depends on a
 * third-party site being online.
 *
 * Runs only when E2E_DATABASE_URL is set.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

let client: Client;
let runId = '';
let providerId = '';
let sourceId = '';
let promotedCandidateId = '';
let rejectedCandidateId = '';

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  await client.query(`delete from ingestion_candidates where title like 'E2E %'`);
  await client.query(
    `delete from ingestion_jobs where source_id in (select id from opportunity_sources where name like 'E2E %')`,
  );
  await client.query(
    `delete from source_retrievals where source_id in (select id from opportunity_sources where name like 'E2E %')`,
  );
  // Scoped to this spec's own rows; another spec's fixtures share the e2e prefix.
  await client.query(
    `delete from opportunities where provider_id in (select id from funding_providers where slug like 'e2e-ingest%')`,
  );
  await client.query(
    `delete from opportunity_sources where provider_id in (select id from funding_providers where slug like 'e2e-ingest%')`,
  );
  await client.query(
    `delete from opportunity_sources where provider_id in (select id from funding_providers where slug like 'e2e-ingest%')`,
  );
  await client.query(`delete from funding_providers where slug like 'e2e-ingest%'`);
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

async function promoteToAdmin(address: string): Promise<void> {
  await client.query(`update users set platform_role = 'admin' where email = $1`, [address]);
}

async function seedCandidate(input: {
  title: string;
  url: string;
  amount?: string;
}): Promise<string> {
  const inserted = await client.query<{ id: string }>(
    `insert into ingestion_candidates
       (source_id, provider_id, title, source_url, external_id, provider_name,
        funding_type_guess, currency_code, amount_text, deadline_text, extracted,
        missing_fields, confidence, status, fingerprint)
     values ($1, $2, $3, $4, $5, 'E2E Development Bank', 'grant', 'NGN', $6,
             '2027-03-31', '{"title": "seeded"}', '{}', 'low', 'pending_review', $7)
     returning id`,
    [
      sourceId,
      providerId,
      input.title,
      input.url,
      `e2e-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      input.amount ?? 'NGN 5,000,000',
      `e2e-fingerprint-${Math.random().toString(36).slice(2, 12)}`,
    ],
  );
  const id = inserted.rows[0]?.id;
  if (!id) throw new Error('seeded candidate was not created');
  return id;
}

test.describe('source registry and ingestion review', () => {
  test.describe.configure({ mode: 'serial', timeout: 120_000 });
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping ingestion tests');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    runId = Date.now().toString(36);
    await cleanup();

    const provider = await client.query<{ id: string }>(
      `insert into funding_providers (name, slug, type)
       values ('E2E Development Bank', 'e2e-ingest-development-bank', 'bank')
       returning id`,
    );
    providerId = provider.rows[0]?.id ?? '';

    const source = await client.query<{ id: string }>(
      `insert into opportunity_sources (provider_id, name, kind, url, country_code, access_method)
       values ($1, 'E2E development bank feed', 'official_portal', 'https://e2e.invalid/feed.json', 'NG', 'json_feed')
       returning id`,
      [providerId],
    );
    sourceId = source.rows[0]?.id ?? '';

    promotedCandidateId = await seedCandidate({
      title: 'E2E imported SME grant',
      url: 'https://e2e.invalid/grants/sme',
    });
    rejectedCandidateId = await seedCandidate({
      title: 'E2E unusable page fragment',
      url: 'https://e2e.invalid/about',
    });
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('denies the registry and the review queue to ordinary members', async ({ page }) => {
    const address = email('member');
    await register(page, 'Musa Member', address);

    await page.goto('/admin/sources');
    await expect(page.getByRole('heading', { name: 'You do not have access' })).toBeVisible();

    await page.goto('/admin/ingestion');
    await expect(page.getByRole('heading', { name: 'You do not have access' })).toBeVisible();
  });

  test('creates a source through the form and records a verification', async ({ page }) => {
    const address = email('admin');
    await register(page, 'Ada Admin', address);
    await promoteToAdmin(address);
    await page.context().clearCookies();
    await signIn(page, address);

    await page.getByRole('link', { name: 'Sources' }).click();
    await expect(page.getByRole('heading', { name: 'Sources' })).toBeVisible();

    await page.getByRole('link', { name: 'Add a source' }).click();
    await page.getByLabel('Source name').fill(`E2E created source ${runId}`);
    await page.getByLabel('Source URL').fill(`https://e2e.invalid/${runId}/grants`);
    await page.getByLabel('Funding provider').selectOption(providerId);
    await page.getByLabel('Access method').selectOption('http_page');
    await page.getByRole('button', { name: 'Create source' }).click();

    await expect(page.getByRole('heading', { name: `E2E created source ${runId}` })).toBeVisible();
    await expect(page.getByText('Unverified', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Record verification' }).click();
    await expect(page.getByText('Verification recorded.')).toBeVisible();
    await expect(page.getByText('Verified', { exact: true })).toBeVisible();

    const row = await client.query<{ verification_status: string }>(
      `select verification_status from opportunity_sources where name = $1`,
      [`E2E created source ${runId}`],
    );
    expect(row.rows[0]?.verification_status).toBe('verified');
  });

  test('reports an unreachable source honestly and queues nothing', async ({ page }) => {
    const address = email('admin');
    await signIn(page, address);

    await page.goto(`/admin/sources/${sourceId}`);
    await expect(page.getByRole('heading', { name: 'E2E development bank feed' })).toBeVisible();

    await page.getByLabel('Run even if the minimum interval has not passed').check();
    await page.getByRole('button', { name: 'Run this source now' }).click();

    // The failure must be stated plainly; nothing is invented to fill the gap.
    await expect(page.getByText('The hostname could not be resolved.').first()).toBeVisible();

    const candidates = await client.query<{ count: string }>(
      `select count(*)::text as count from ingestion_candidates where source_id = $1 and title like 'E2E %' and status = 'pending_review'`,
      [sourceId],
    );
    // Only the two seeded candidates exist; the failed run added none.
    expect(Number(candidates.rows[0]?.count)).toBe(2);

    const retrievals = await client.query<{ outcome: string }>(
      `select outcome from source_retrievals where source_id = $1 order by created_at desc limit 1`,
      [sourceId],
    );
    expect(['failed', 'blocked']).toContain(retrievals.rows[0]?.outcome);
  });

  test('imports a discovered record as an unpublished draft', async ({ page }) => {
    const address = email('admin');
    await signIn(page, address);

    await page.getByRole('link', { name: 'Ingestion' }).click();
    await expect(page.getByRole('heading', { name: 'Ingestion review' })).toBeVisible();
    await page.getByRole('link', { name: 'E2E imported SME grant' }).click();

    await page.getByLabel('Title').fill('E2E imported SME grant');
    await page.getByLabel('Country').selectOption('NG');
    await page
      .getByLabel('Public summary')
      .fill('An imported grant used by the end-to-end suite to exercise review.');
    await page.getByLabel('Currency').selectOption('NGN');
    await page.getByLabel('Fixed award amount').fill('5000000');
    await page.getByLabel('Closing date and time').fill('2027-03-31T17:00');
    await page.getByLabel('Deadline timezone').fill('Africa/Lagos');

    await page.getByRole('button', { name: 'Create draft from this record' }).click();
    await expect(page).toHaveURL(/\/admin\/opportunities\/[0-9a-f-]{36}/);

    const candidate = await client.query<{
      status: string;
      promoted_opportunity_id: string | null;
    }>(`select status, promoted_opportunity_id from ingestion_candidates where id = $1`, [
      promotedCandidateId,
    ]);
    expect(candidate.rows[0]?.status).toBe('promoted');
    expect(candidate.rows[0]?.promoted_opportunity_id).toBeTruthy();

    const opportunity = await client.query<{ publication_status: string }>(
      `select publication_status from opportunities where id = $1`,
      [candidate.rows[0]?.promoted_opportunity_id],
    );
    // An import never publishes: the record still needs eligibility, verification and review.
    expect(opportunity.rows[0]?.publication_status).toBe('draft');
  });

  test('rejects a record with a stated reason', async ({ page }) => {
    const address = email('admin');
    await signIn(page, address);

    await page.goto(`/admin/ingestion/${rejectedCandidateId}`);
    await page.getByLabel('Why is it not usable?').fill('A navigation page, not a funding call.');
    await page.getByRole('button', { name: 'Reject record' }).click();
    await expect(
      page.getByText('The record was rejected and kept for the audit trail.'),
    ).toBeVisible();

    const candidate = await client.query<{ status: string; review_notes: string | null }>(
      `select status, review_notes from ingestion_candidates where id = $1`,
      [rejectedCandidateId],
    );
    expect(candidate.rows[0]?.status).toBe('rejected');
    expect(candidate.rows[0]?.review_notes).toBe('A navigation page, not a funding call.');
  });
});
