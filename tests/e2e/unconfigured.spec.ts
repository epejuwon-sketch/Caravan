import { expect, test } from '@playwright/test';

/**
 * Honest-state tests for a deployment with no database configured. They are
 * skipped when E2E_DATABASE_URL is present, because the states differ.
 */
test.describe('catalogue without a configured database', () => {
  test.skip(
    Boolean(process.env.E2E_DATABASE_URL),
    'E2E_DATABASE_URL is set; unconfigured-state tests do not apply',
  );

  test('reports the real configuration state instead of an empty catalogue', async ({ page }) => {
    await page.goto('/opportunities');

    await expect(
      page.getByRole('heading', { level: 1, name: 'Funding opportunities' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'The catalogue is not connected in this environment' }),
    ).toBeVisible();
    await expect(
      page.getByText(/This is a configuration issue, not an empty catalogue/i),
    ).toBeVisible();
  });

  test('does not guess whether an unknown slug exists', async ({ page }) => {
    await page.goto('/opportunities/this-opportunity-does-not-exist');

    await expect(
      page.getByRole('heading', { name: 'This environment has no database configured' }),
    ).toBeVisible();
    await expect(page.getByText(/No unverified fallback content is shown/i)).toBeVisible();
  });
});
