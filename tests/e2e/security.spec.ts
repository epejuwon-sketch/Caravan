import { expect, test } from '@playwright/test';

test.describe('transport and browser hardening', () => {
  test('health endpoint answers a probe without leaking internals', async ({ request }) => {
    const response = await request.get('/api/health');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('no-store');
    const body = (await response.json()) as { status: string; checks: { database: string } };
    expect(body.status).toBe('ok');
    expect(['ok', 'unconfigured']).toContain(body.checks.database);
    const raw = JSON.stringify(body).toLowerCase();
    for (const leak of ['password', 'postgres://', 'postgresql://', 'secret', 'token']) {
      expect(raw).not.toContain(leak);
    }
  });

  test('serves a nonce-based policy and the usual security headers', async ({ request }) => {
    const response = await request.get('/');
    expect(response.status()).toBe(200);

    const headers = response.headers();
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy']).toContain('camera=()');
    expect(headers['x-powered-by']).toBeUndefined();

    const csp = headers['content-security-policy'] ?? '';
    const scriptSrc = csp
      .split(';')
      .map((directive) => directive.trim())
      .find((directive) => directive.startsWith('script-src'));
    expect(scriptSrc).toMatch(/'nonce-[A-Za-z0-9_-]+'/);
    expect(scriptSrc).not.toContain('unsafe-inline');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toContain('upgrade-insecure-requests');
  });

  test('stamps every script tag with the request nonce and never reuses it', async ({
    request,
  }) => {
    const first = await request.get('/');
    const firstCsp = first.headers()['content-security-policy'] ?? '';
    const firstNonce = /'nonce-([A-Za-z0-9_-]+)'/.exec(firstCsp)?.[1];
    expect(firstNonce).toBeTruthy();

    const html = await first.text();
    const scriptTags = html.match(/<script[^>]*>/g) ?? [];
    expect(scriptTags.length).toBeGreaterThan(0);
    for (const tag of scriptTags) {
      expect(tag).toContain(`nonce="${firstNonce}"`);
    }

    const second = await request.get('/');
    const secondNonce = /'nonce-([A-Za-z0-9_-]+)'/.exec(
      second.headers()['content-security-policy'] ?? '',
    )?.[1];
    expect(secondNonce).toBeTruthy();
    expect(secondNonce).not.toBe(firstNonce);
  });

  test('hydrates and accepts a form submission without a CSP violation', async ({ page }) => {
    const violations: string[] = [];
    page.on('console', (message) => {
      const text = message.text();
      if (/content security policy|refused to (execute|load|apply)/i.test(text)) {
        violations.push(text);
      }
    });
    page.on('pageerror', (error) => violations.push(error.message));

    await page.goto('/sign-in');
    await expect(page.getByRole('heading', { name: /sign in/i }).first()).toBeVisible();

    // A wrong password still proves the action round-trip works under the policy.
    await page.getByLabel(/email/i).fill('nobody@example.com');
    await page.getByLabel(/password/i).fill('not-the-right-password');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page.getByText(/email or password is incorrect|invalid/i).first()).toBeVisible({
      timeout: 15_000,
    });

    expect(violations).toEqual([]);
  });
});
