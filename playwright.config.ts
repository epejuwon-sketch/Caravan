import { defineConfig, devices } from '@playwright/test';

const PORT = 3100;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: true,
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
    },
    timeout: 300_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
