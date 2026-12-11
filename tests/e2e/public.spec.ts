import { expect, test } from '@playwright/test';

test.describe('public discovery', () => {
  test('home page presents the product without invented metrics', async ({ page }) => {
    await page.goto('/');

    await expect(
      page.getByRole('heading', { level: 1, name: /Find the funding your work deserves/i }),
    ).toBeVisible();
    await expect(page.getByRole('banner').getByText('CARAVAN')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'What is actually available today' }),
    ).toBeVisible();

    // Availability is stated honestly rather than presented as live functionality.
    // AURIELA has no provider in this suite, so it must not read as working.
    await expect(page.getByText('Accounts and sign-in')).toBeVisible();
    await expect(page.getByText('Unavailable in this environment').first()).toBeVisible();
  });

  test('skip link is the first focusable element and targets main content', async ({ page }) => {
    await page.goto('/');

    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: 'Skip to content' });
    await expect(skipLink).toBeFocused();
    await expect(skipLink).toHaveAttribute('href', '#main');
    await expect(page.locator('main#main')).toBeVisible();
  });

  test('primary navigation reaches the catalogue', async ({ page }) => {
    await page.goto('/');
    await page
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('link', { name: 'Opportunities' })
      .click();

    await expect(page).toHaveURL(/\/opportunities$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Funding opportunities' }),
    ).toBeVisible();
  });

  test('invalid filters are reported instead of silently ignored', async ({ page }) => {
    await page.goto('/opportunities?type=bribe&country=NGA');

    await expect(page.getByRole('status')).toContainText(
      'These filters were ignored because their values were not valid',
    );
    await expect(page.getByRole('status')).toContainText('funding type');
    await expect(page.getByRole('status')).toContainText('country');
  });

  test('filter form exposes labelled controls', async ({ page }) => {
    await page.goto('/opportunities');

    const form = page.getByRole('form', { name: 'Filter opportunities' });
    await expect(
      page.getByRole('search').getByRole('searchbox', { name: 'Search funding opportunities' }),
    ).toBeVisible();
    await expect(form.getByRole('group', { name: 'Funding type' })).toBeVisible();
    await expect(form.getByRole('group', { name: 'Applicant type' })).toBeVisible();
    await expect(form.getByRole('group', { name: 'Country' })).toBeVisible();
    await expect(form.getByRole('button', { name: 'Apply filters' })).toBeVisible();
  });

  test('mobile layout does not overflow horizontally', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('the densest public screens do not overflow a phone viewport', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    for (const path of ['/opportunities', '/sign-in', '/register']) {
      await page.goto(path);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${path} overflows horizontally`).toBeLessThanOrEqual(1);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    }
  });

  test('security headers are sent with the document', async ({ page }) => {
    const response = await page.goto('/');
    const headers = response?.headers() ?? {};

    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });
});
