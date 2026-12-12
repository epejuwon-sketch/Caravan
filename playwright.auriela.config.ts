import { defineConfig, devices } from '@playwright/test';

/**
 * AURIELA with a configured provider.
 *
 * The default suite runs with no provider so it can prove the honest
 * "unavailable" state. This config runs the same application against a local
 * stub of the provider's HTTP API, which lets the browser suite exercise the
 * real adapter, citation validation and rendering end to end.
 *
 * Run with: npm run test:e2e:auriela   (requires E2E_DATABASE_URL)
 */
const PORT = Number(process.env.E2E_AURIELA_PORT ?? 3101);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const STUB_PORT = Number(process.env.STUB_GEMINI_PORT ?? 3999);
const STUB_URL = `http://127.0.0.1:${STUB_PORT}`;
const STUB_KEY = 'e2e-stub-key';

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: 'auriela-provider.spec.ts',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: BASE_URL, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: `node tests/e2e/support/stub-gemini.mjs`,
      url: `${STUB_URL}/health`,
      reuseExistingServer: false,
      env: { STUB_GEMINI_PORT: String(STUB_PORT), STUB_GEMINI_KEY: STUB_KEY },
      timeout: 30_000,
    },
    {
      command: `npm run build && npm run start -- -p ${PORT}`,
      url: BASE_URL,
      reuseExistingServer: false,
      env: {
        DATABASE_URL: process.env.E2E_DATABASE_URL ?? '',
        EMAIL_PROVIDER: 'outbox',
        ALLOW_EMAIL_OUTBOX: 'true',
        NEXT_PUBLIC_APP_URL: BASE_URL,
        IP_HASH_SALT: 'playwright-e2e-salt',
        AURIELA_PROVIDER: 'gemini',
        AURIELA_API_KEY: STUB_KEY,
        AURIELA_MODEL: 'stub-gemini-1',
        AURIELA_BASE_URL: STUB_URL,
        AURIELA_MAX_RETRIES: '0',
      },
      timeout: 300_000,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
});
