import { randomBytes } from "node:crypto";
import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

import "./scripts/load-env";

/**
 * Authentication browser tests.
 *
 * The database is the disposable test database, never a development or
 * production one. A fresh auth secret is generated per run and is never written
 * to disk, and the mail outbox directory is ignored by git.
 */

const PORT = Number(process.env.E2E_AUTH_PORT ?? 3200);
const baseURL = `http://127.0.0.1:${PORT}`;
const outboxDir = ".dev-mail-e2e";

export default defineConfig({
  testDir: path.join(process.cwd(), "tests/e2e-auth"),
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  retries: 0,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // A production build is served because the development server's HMR socket
    // is blocked in this environment, which prevents client hydration. The
    // server still runs with NODE_ENV=development so the mail outbox transport
    // is permitted; production refuses it by design.
    command: `npm run db:migrate && E2E_FIXTURES_ALLOWED=1 npm run e2e:fixtures && NODE_ENV=production npm run build && NODE_ENV=development npx next start --port ${PORT}`,
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 420_000,
    env: {
      AUTH_SECRET: randomBytes(48).toString("base64"),
      AUTH_TRUST_HOST: "true",
      AUTH_EMAIL_TRANSPORT: "outbox",
      AUTH_MAIL_OUTBOX_DIR: outboxDir,
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
      APP_URL: baseURL,
      LOG_LEVEL: "silent",
    },
  },
});
