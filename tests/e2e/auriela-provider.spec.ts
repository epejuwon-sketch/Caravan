import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * AURIELA with a provider configured against a local stub of the provider API.
 *
 * The point of this suite is that the browser sees a real answer produced by the
 * real adapter from a real database record: facts labelled as verified, the
 * citation linked to the opportunity, suggestions labelled as suggestions, and
 * the whole exchange stored and reloadable.
 *
 * Run with: npm run test:e2e:auriela   (requires E2E_DATABASE_URL)
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';
const SLUG = 'e2e-auriela-solar-grant';

let client: Client;
const runId = `aup${Date.now().toString(36)}`;

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  // Scoped to this run so a parallel spec's accounts are never removed.
  await client.query(`delete from users where email like '%${runId}${EMAIL_DOMAIN}'`);
  await client.query(`delete from rate_limit_buckets where key like 'auriela.%'`);
  await client.query(`delete from opportunities where slug like 'e2e-auriela-%'`);
  await client.query(`delete from opportunity_sources where name like 'E2E AURIELA%'`);
  await client.query(`delete from funding_providers where slug like 'e2e-auriela-%'`);
}

async function seedOpportunity(): Promise<void> {
  const provider = await client.query<{ id: string }>(
    `insert into funding_providers (name, slug, type, country_code)
     values ('E2E AURIELA Foundation', 'e2e-auriela-foundation', 'foundation', 'NG')
     returning id`,
  );
  const providerId = provider.rows[0]!.id;

  const source = await client.query<{ id: string }>(
    `insert into opportunity_sources (provider_id, name, kind, url, country_code, is_official, verification_status, verified_at)
     values ($1, 'E2E AURIELA source', 'official_website', 'https://e2e-auriela.example.org/funding', 'NG', true, 'verified', now())
     returning id`,
    [providerId],
  );

  await client.query(
    `insert into opportunities (
       slug, title, summary, description, funding_type, provider_id, source_id,
       currency_code, amount_fixed, geographic_scope, country_code, region_code,
       applicant_types, closes_at, official_url, verification_status,
       publication_status, last_verified_at, published_at, reviewed_at, submitted_at
     ) values (
       $1, 'E2E Solar Grant for SMEs', 'Solar equipment grant for Nigerian SMEs.',
       'Covers solar equipment for registered small businesses in Nigeria.',
       'grant', $2, $3, 'NGN', 2500000.00, 'national', 'NG', 'africa',
       array['sme']::applicant_type[], now() + interval '60 days',
       'https://e2e-auriela.example.org/apply', 'verified',
       'published', now(), now(), now(), now()
     )`,
    [SLUG, providerId, source.rows[0]!.id],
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

test.describe('AURIELA with a configured provider', () => {
  test.skip(!databaseUrl, 'Set E2E_DATABASE_URL to run the data-backed suite.');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await cleanup();
    await seedOpportunity();
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('answers from a verified record, cites it, and stores the conversation', async ({
    page,
  }) => {
    await register(page, 'AURIELA Live', email('auriela-live'));

    await page.goto('/auriela');
    await expect(page.getByText('Provider connected')).toBeVisible();

    await page.getByLabel('Your question').fill('solar equipment grants for SMEs in Nigeria');
    await page.getByRole('button', { name: 'Ask AURIELA' }).click();

    // The question is answered into a new conversation route.
    await expect(page).toHaveURL(/\/auriela\/[0-9a-f-]{36}/);

    // Verified facts are labelled and linked to the CARAVAN record.
    await expect(page.getByRole('heading', { name: 'Verified on CARAVAN' })).toBeVisible();
    await expect(
      page.getByText('E2E Solar Grant for SMEs is published with a verified record.'),
    ).toBeVisible();

    const recordLink = page.getByRole('link', { name: 'E2E Solar Grant for SMEs' }).first();
    await expect(recordLink).toHaveAttribute('href', `/opportunities/${SLUG}`);

    // Suggestions are labelled as advice, not facts.
    await expect(page.getByRole('heading', { name: 'Suggestions' })).toBeVisible();
    await expect(
      page.getByText(
        'This is not a funding commitment, an eligibility decision or a deadline guarantee.',
      ),
    ).toBeVisible();

    // The provider is credited, and its credential is never shown.
    await expect(page.getByText(/stub-gemini-1/).first()).toBeVisible();
    await expect(page.getByText('e2e-stub-key')).toHaveCount(0);

    // The exchange survives a reload.
    await page.reload();
    await expect(
      page.getByText('E2E Solar Grant for SMEs is published with a verified record.'),
    ).toBeVisible();
    await expect(
      page
        .getByRole('list', { name: 'Conversation' })
        .getByText('solar equipment grants for SMEs in Nigeria'),
    ).toBeVisible();
  });

  test('explains a stored eligibility evaluation without changing it', async ({ page }) => {
    await register(page, 'AURIELA Match', email('auriela-match'));

    await page.goto('/profile');
    await page.getByLabel('Applicant type').selectOption('sme');
    await page.getByLabel('Country').selectOption('NG');
    await page.getByRole('button', { name: 'Create profile' }).click();
    await expect(page.getByText('Profile saved.')).toBeVisible();

    await page.goto(`/matches/${SLUG}`);
    await expect(page.getByRole('heading', { name: 'E2E Solar Grant for SMEs' })).toBeVisible();
    await page.getByRole('button', { name: 'Ask AURIELA to explain' }).click();

    await expect(page).toHaveURL(/\/auriela\/[0-9a-f-]{36}/);
    await expect(page.getByRole('heading', { name: 'Verified on CARAVAN' })).toBeVisible();
    await expect(
      page.getByText('One CARAVAN record matches: E2E Solar Grant for SMEs.'),
    ).toBeVisible();

    // The provider received the deterministic evaluation, not a free-text guess.
    const stubPort = process.env.STUB_GEMINI_PORT ?? '3999';
    const captured = await page.request.get(`http://127.0.0.1:${stubPort}/last-prompt`);
    const { prompt } = (await captured.json()) as { prompt: string };
    expect(prompt).toContain('ELIGIBILITY EVALUATION');
    expect(prompt).toContain('"outcome": "meets"');
    expect(prompt).toContain('do not recalculate, contradict or override it');
    // The credential never travels to the browser or into the prompt.
    expect(prompt).not.toContain('e2e-stub-key');
  });

  test('deletes a conversation and its messages', async ({ page }) => {
    await register(page, 'AURIELA Delete', email('auriela-delete'));

    await page.goto('/auriela');
    await page.getByLabel('Your question').fill('solar equipment grants for SMEs in Nigeria');
    await page.getByRole('button', { name: 'Ask AURIELA' }).click();
    await expect(page).toHaveURL(/\/auriela\/[0-9a-f-]{36}/);

    await page.getByRole('button', { name: 'Delete conversation' }).click();

    await expect(page).toHaveURL(/\/auriela\?deleted=1/);
    await expect(
      page.getByText('Conversation deleted. Its messages were removed with it.'),
    ).toBeVisible();
    await expect(page.getByText('No conversations yet.')).toBeVisible();
  });

  test('says so plainly when no record matches', async ({ page }) => {
    await register(page, 'AURIELA Empty', email('auriela-empty'));

    await page.goto('/auriela');
    await page.getByLabel('Your question').fill('quantum tunnelling microscopes in Antarctica');
    await page.getByRole('button', { name: 'Ask AURIELA' }).click();
    await expect(page).toHaveURL(/\/auriela\/[0-9a-f-]{36}/);

    await expect(
      page.getByText(/No published, verified, non-expired CARAVAN record matched/),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Verified on CARAVAN' })).toBeVisible();
    await expect(
      page.getByText('No verified statement from a CARAVAN record supports this answer.'),
    ).toBeVisible();
  });

  test('answers from the catalogue page without leaving it, and links to the record', async ({
    page,
  }) => {
    await register(page, 'AURIELA Float Live', email('auriela-float-live'));

    await page.goto('/opportunities');
    await page.getByRole('button', { name: 'Ask AURIELA' }).click();

    const panel = page.getByRole('dialog');
    await expect(panel).toBeVisible();

    await panel.getByLabel('Your question').fill('solar equipment grants for SMEs in Nigeria');
    await panel.getByRole('button', { name: 'Ask', exact: true }).click();

    // The answer arrives in the panel: the page the visitor was reading stays put.
    await expect(panel.getByRole('heading', { name: 'Verified on CARAVAN' })).toBeVisible();
    await expect(
      panel.getByText('E2E Solar Grant for SMEs is published with a verified record.'),
    ).toBeVisible();
    await expect(page).toHaveURL(/\/opportunities/);

    // The citation is the real CARAVAN record, not a generated one.
    await expect(
      panel.getByRole('link', { name: 'E2E Solar Grant for SMEs' }).first(),
    ).toHaveAttribute('href', `/opportunities/${SLUG}`);

    // Advice is labelled as advice.
    await expect(panel.getByRole('heading', { name: 'Suggestions' })).toBeVisible();

    // The turn was stored, so the full conversation is one click away.
    const fullConversation = panel.getByRole('link', { name: 'Open full conversation' });
    await expect(fullConversation).toHaveAttribute('href', /\/auriela\/[0-9a-f-]{36}/);

    // Remaining allowance is reported from the counter that charged the turn.
    await expect(panel.getByText(/\d+ of \d+ turns left/)).toBeVisible();
  });
});
