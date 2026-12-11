import { defineConfig, devices } from '@playwright/test';

// Overridable so a machine where 3100 is taken can still run the suite.
const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './tests/e2e',
  // The configured-provider suite needs its own stub server and env; it runs
  // from playwright.auriela.config.ts (npm run test:e2e:auriela).
  testIgnore: 'auriela-provider.spec.ts',
  // Several specs share database fixtures and organisation state, so tests inside a
  // file run in order. Files still run in parallel because each owns its own records.
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: [['list']],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run build && npm run start -- -p ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: process.env.E2E_DATABASE_URL ?? '',
      EMAIL_PROVIDER: 'outbox',
      ALLOW_EMAIL_OUTBOX: 'true',
      NEXT_PUBLIC_APP_URL: BASE_URL,
      IP_HASH_SALT: 'playwright-e2e-salt',
      // Uploads must land outside public/ and outside the repository's own storage.
      DOCUMENT_STORAGE_DIR: '.storage/e2e-documents',
    },
    timeout: 300_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
