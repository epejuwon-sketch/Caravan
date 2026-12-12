import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * AURIELA with no provider configured.
 *
 * This suite proves the honest failure mode: the assistant reports that it is
 * unavailable, the question box is disabled, and no assistant message is ever
 * rendered. The configured-provider flow lives in auriela-provider.spec.ts.
 *
 * Runs only when E2E_DATABASE_URL is set.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

let client: Client;
const runId = `aur${Date.now().toString(36)}`;

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  // Scoped to this run so a parallel spec's accounts are never removed.
  await client.query(`delete from users where email like '%${runId}${EMAIL_DOMAIN}'`);
  await client.query(`delete from rate_limit_buckets where key like 'auriela.%'`);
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

  test('says the provider is unavailable instead of answering', async ({ page }) => {
    await register(page, 'AURIELA Tester', email('auriela'));

    await page.goto('/auriela');
    await expect(page.getByRole('heading', { name: 'AURIELA', exact: true })).toBeVisible();

    await expect(page.getByText('AURIELA unavailable')).toBeVisible();
    await expect(page.getByText('No AI provider configured')).toBeVisible();

    const question = page.getByLabel('Your question');
    await expect(question).toBeDisabled();

    // No assistant content exists, because no answer was ever generated.
    await expect(page.getByText('Verified on CARAVAN')).toHaveCount(0);
    await expect(page.getByText('AURIELA explanation')).toHaveCount(0);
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

  test('reports the provider state in the floating panel instead of answering', async ({
    page,
  }) => {
    await register(page, 'AURIELA Float', email('auriela-float'));

    await page.goto('/opportunities');
    await page.getByRole('button', { name: 'Ask AURIELA' }).click();

    const panel = page.getByRole('dialog');
    await expect(panel.getByText('AURIELA is unavailable')).toBeVisible();
    await expect(
      panel.getByText('No AI provider is configured in this environment.'),
    ).toBeVisible();
    await expect(panel.getByText('Nothing is simulated.')).toBeVisible();
    await expect(panel.getByRole('link', { name: /Search the catalogue instead/ })).toHaveAttribute(
      'href',
      '/opportunities',
    );

    // Nothing pretends to answer, and no example opportunity is invented.
    await expect(panel.getByLabel('Your question')).toHaveCount(0);
    await expect(panel.getByText('Verified on CARAVAN')).toHaveCount(0);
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
    await expect(page.getByRole('button', { name: 'Ask AURIELA' })).toHaveCount(0);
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
