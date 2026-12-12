import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * AURIELA with no provider configured.
 *
 * This suite proves the honest reduced mode: the assistant says no AI explanation
 * can be generated, a question still returns real published records from the
 * catalogue, and every answer states that it is a search rather than generated
 * text. The configured-provider flow lives in auriela-provider.spec.ts.
 *
 * Runs only when E2E_DATABASE_URL is set.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';
const SLUG = 'e2e-auriela-catalogue-grant';

let client: Client;
const runId = `aur${Date.now().toString(36)}`;

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  // Scoped to this run so a parallel spec's accounts are never removed.
  await client.query(`delete from users where email like '%${runId}${EMAIL_DOMAIN}'`);
  await client.query(`delete from rate_limit_buckets where key like 'auriela.%'`);
  await client.query(`delete from opportunities where slug = '${SLUG}'`);
  await client.query(`delete from opportunity_sources where name like 'E2E Catalogue%'`);
  await client.query(`delete from funding_providers where slug = 'e2e-catalogue-provider'`);
}

/** One published, verified record with a stated award, so a card has something real to show. */
async function seedOpportunity(): Promise<void> {
  const provider = await client.query<{ id: string }>(
    `insert into funding_providers (name, slug, type, country_code)
     values ('E2E Catalogue Foundation', 'e2e-catalogue-provider', 'foundation', 'NG')
     returning id`,
  );
  const source = await client.query<{ id: string }>(
    `insert into opportunity_sources (provider_id, name, kind, url, country_code, is_official, verification_status, verified_at)
     values ($1, 'E2E Catalogue source', 'official_website', 'https://e2e-catalogue.example.org/funding', 'NG', true, 'verified', now())
     returning id`,
    [provider.rows[0]!.id],
  );

  await client.query(
    `insert into opportunities (
       slug, title, summary, description, funding_type, provider_id, source_id,
       currency_code, amount_fixed, geographic_scope, country_code, region_code,
       applicant_types, closes_at, official_url, verification_status,
       publication_status, last_verified_at, published_at, reviewed_at, submitted_at
     ) values (
       $1, 'E2E Catalogue Solar Grant', 'Solar equipment grant for Nigerian SMEs.',
       'Covers solar equipment for registered small businesses in Nigeria.',
       'grant', $2, $3, 'NGN', 1800000.00, 'national', 'NG', 'africa',
       array['sme']::applicant_type[], now() + interval '45 days',
       'https://e2e-catalogue.example.org/apply', 'verified',
       'published', now(), now(), now(), now()
     )`,
    [SLUG, provider.rows[0]!.id, source.rows[0]!.id],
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

test.describe('AURIELA without a provider', () => {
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

  test('sends a signed-out visitor to sign in', async ({ page }) => {
    await page.goto('/auriela');
    await expect(page).toHaveURL(/\/sign-in\?next=(%2F|\/)auriela/);
  });

  test('says no AI explanation is available, then answers from the catalogue', async ({ page }) => {
    await register(page, 'AURIELA Tester', email('auriela'));

    await page.goto('/auriela');
    await expect(page.getByRole('heading', { name: 'AURIELA', exact: true })).toBeVisible();

    await expect(page.getByText('AI explanation unavailable')).toBeVisible();
    await expect(page.getByText('No AI provider configured')).toBeVisible();

    // Reduced mode is still usable: a search does not need a model.
    const question = page.getByLabel('Your question');
    await expect(question).toBeEnabled();

    await question.fill('solar equipment grants for SMEs in Nigeria');
    await page.getByRole('button', { name: 'Ask AURIELA' }).click();
    await expect(page).toHaveURL(/\/auriela\/[0-9a-f-]{36}/);

    // The answer is labelled as a search, not as generated text.
    await expect(page.getByRole('heading', { name: 'Catalogue search' })).toBeVisible();
    await expect(page.getByText(/no AI provider is configured/).first()).toBeVisible();
    await expect(page.getByText('AURIELA explanation')).toHaveCount(0);

    // A real published record, linked, with the award the record states.
    await expect(
      page.getByRole('link', { name: 'E2E Catalogue Solar Grant' }).first(),
    ).toHaveAttribute('href', `/opportunities/${SLUG}`);
    await expect(page.getByText('₦1,800,000').first()).toBeVisible();

    // No profile exists, so no eligibility verdict may be claimed.
    await expect(page.getByText('Not assessed').first()).toBeVisible();
  });

  test('shows the assistant entry point in the signed-in navigation', async ({ page }) => {
    await register(page, 'AURIELA Nav', email('auriela-nav'));
    await expect(page.getByRole('link', { name: 'AURIELA' }).first()).toBeVisible();
  });

  test('offers the floating launcher to a signed-out visitor and asks them to sign in', async ({
    page,
  }) => {
    await page.goto('/opportunities');

    const launcher = page.getByRole('button', { name: 'Ask AURIELA' });
    await expect(launcher).toBeVisible();
    await expect(launcher).toHaveAttribute('aria-expanded', 'false');

    await launcher.click();

    const panel = page.getByRole('dialog');
    await expect(panel).toBeVisible();
    await expect(panel.getByText('Sign in to ask AURIELA.')).toBeVisible();
    await expect(
      panel.getByText('Searching the verified catalogue is free and needs no account.'),
    ).toBeVisible();

    // No composer is offered to someone who has no plan to charge a turn to.
    await expect(panel.getByLabel('Your question')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Ask', exact: true })).toHaveCount(0);
  });

  test('answers in the floating panel from the catalogue, and says the AI is off', async ({
    page,
  }) => {
    await register(page, 'AURIELA Float', email('auriela-float'));

    await page.goto('/opportunities');
    await page.getByRole('button', { name: 'Ask AURIELA' }).click();

    const panel = page.getByRole('dialog');
    await expect(panel.getByText('Catalogue search only — no AI explanation')).toBeVisible();
    await expect(
      panel.getByText('No AI provider is configured in this environment.'),
    ).toBeVisible();
    await expect(panel.getByText(/Nothing is simulated\./)).toBeVisible();
    await expect(panel.getByRole('link', { name: /Browse the catalogue instead/ })).toHaveAttribute(
      'href',
      '/opportunities',
    );

    await panel.getByLabel('Your question').fill('solar equipment grants for SMEs in Nigeria');
    await panel.getByRole('button', { name: 'Ask', exact: true }).click();

    // The answer arrives in the panel, labelled as a search, with a real record.
    await expect(panel.getByRole('heading', { name: 'Catalogue search' })).toBeVisible();
    await expect(
      panel.getByRole('link', { name: 'E2E Catalogue Solar Grant' }).first(),
    ).toHaveAttribute('href', `/opportunities/${SLUG}`);
    await expect(page).toHaveURL(/\/opportunities/);
    // Nothing is credited to a model.
    await expect(panel.getByText('AURIELA explanation')).toHaveCount(0);
  });

  test('closes the floating panel with Escape and returns focus to the launcher', async ({
    page,
  }) => {
    await register(page, 'AURIELA Keys', email('auriela-keys'));

    await page.goto('/opportunities');
    const launcher = page.getByRole('button', { name: 'Ask AURIELA' });
    await launcher.click();
    await expect(page.getByRole('dialog')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(launcher).toBeFocused();
  });

  test('does not stack a second assistant on the AURIELA page', async ({ page }) => {
    await register(page, 'AURIELA One', email('auriela-one'));
    await page.goto('/auriela');
    await expect(page.getByRole('heading', { name: 'AURIELA', exact: true })).toBeVisible();
    // The page has its own composer, so the floating launcher must not also be here.
    await expect(page.locator('button[aria-expanded]')).toHaveCount(0);
  });
});

test.describe('floating assistant on a phone', () => {
  test.skip(!databaseUrl, 'Set E2E_DATABASE_URL to run the data-backed suite.');
  test.use({ viewport: { width: 390, height: 844 } });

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

  test('opens as a full-width sheet that stays inside the viewport', async ({ page }) => {
    await page.goto('/opportunities');

    const launcher = page.getByRole('button', { name: 'Ask AURIELA' });
    await expect(launcher).toBeVisible();
    const launcherBox = await launcher.boundingBox();
    expect(launcherBox).not.toBeNull();
    // Above the bottom edge, so a device safe area cannot cover it.
    expect(launcherBox!.y + launcherBox!.height).toBeLessThanOrEqual(844);

    await launcher.click();
    const panel = page.getByRole('dialog');
    await expect(panel).toBeVisible();
    const panelBox = await panel.boundingBox();
    expect(panelBox).not.toBeNull();
    expect(panelBox!.width).toBe(390);
    expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(844);
  });
});
