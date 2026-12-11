import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';
import { lockSecurityQueue, unlockSecurityQueue } from './support/security-queue-lock';

/**
 * OLAJI milestone 4 end to end: an account with weeks of quiet history, then a
 * burst. The baseline rule notices the deviation, a person records a conclusion,
 * and an operator pauses a rule — each step visible on a real page.
 *
 * Runs only when E2E_DATABASE_URL is set. Assertions are scoped to this run's
 * own fixtures, because every spec shares one database.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';
const HISTORY_DAYS = 28;
const BURST = 7;

let client: Client;
let runId = '';

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  await client.query(
    `delete from risk_finding_evidence where finding_id in (
       select id from risk_findings where subject_user_id in (select id from users where email like $1)
     )`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  await client.query(
    `delete from risk_findings where subject_user_id in (select id from users where email like $1)`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  await client.query(
    `delete from security_event_processing where event_id in (
       select id from security_events where actor_user_id in (select id from users where email like $1)
     )`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  await client.query(
    `delete from security_events where actor_user_id in (select id from users where email like $1)`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  await client.query(
    `delete from security_rule_settings where updated_by_user_id in (select id from users where email like $1)`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  await client.query(
    `delete from audit_events where actor_user_id in (select id from users where email like $1)`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  await client.query(`delete from users where email like $1`, [`%${runId}${EMAIL_DOMAIN}`]);
  await client.query('delete from rate_limit_buckets');
}

/** The register and sign-in pages redirect a signed-in visitor, so leave first. */
async function signOutIfNeeded(page: Page): Promise<void> {
  await page.goto('/account');
  const signOut = page.getByRole('button', { name: 'Sign out' });
  if ((await signOut.count()) > 0) {
    await signOut.first().click();
    await expect(page).toHaveURL(/signedOut=1|\/sign-in/);
  }
}

async function register(page: Page, name: string, address: string): Promise<void> {
  await signOutIfNeeded(page);
  await client.query(`delete from rate_limit_buckets where key like 'auth.register%'`);
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function signIn(page: Page, address: string): Promise<void> {
  await signOutIfNeeded(page);
  await client.query(`delete from rate_limit_buckets where key like 'auth.sign_in%'`);
  await page.goto('/sign-in');
  const emailInput = page.locator('input[name="email"]');
  await expect(emailInput).toBeVisible();
  await emailInput.fill(address);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function userId(address: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>(`select id from users where email = $1`, [
    address,
  ]);
  return rows[0]!.id;
}

/** Stores a security event directly, the way the intake service would. */
async function event(
  subjectId: string,
  minutesAgo: number,
  label: string,
  daysAgo = 0,
): Promise<void> {
  await client.query(
    `insert into security_events (event_key, category, type, occurred_at, actor_user_id, source_module, trust, retain_until)
     values ($1, 'identity', 'identity.sign_in_failed',
             now() - ($2 || ' days')::interval - ($3 || ' minutes')::interval,
             $4, 'e2e', 'authoritative', now() + interval '400 days')`,
    [`e2e:baseline:${label}:${runId}`, String(daysAgo), String(minutesAgo), subjectId],
  );
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping OLAJI baseline tests');
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
  // Several OLAJI specs drive the same queue action over one database.
  await lockSecurityQueue(client);
  runId = Date.now().toString(36);
});

test.afterAll(async () => {
  if (!client) return;
  await cleanup();
  await unlockSecurityQueue(client);
  await client.end();
});

test('the rule registry is closed to anonymous visitors and members', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  await page.goto('/admin/security/rules');
  await expect(page).toHaveURL(/\/sign-in/);

  const address = email('rules-member');
  await register(page, 'Rules Member', address);
  await page.goto('/admin/security/rules');
  await expect(
    page.getByText('The rule registry is limited to platform security staff.'),
  ).toBeVisible();
});

test('a quiet account that suddenly bursts is reported, then reviewed as benign', async ({
  page,
}) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const staffAddress = email('baseline-staff');
  await register(page, 'Baseline Staff', staffAddress);
  const staffId = await userId(staffAddress);
  await client.query(`update users set platform_role = 'admin' where id = $1`, [staffId]);

  const subjectAddress = email('baseline-subject');
  await register(page, 'Baseline Subject', subjectAddress);
  const subjectId = await userId(subjectAddress);

  // Four weeks of one failed sign-in a day, then a burst inside the last hour.
  for (let day = HISTORY_DAYS; day >= 1; day -= 1) {
    await event(subjectId, 0, `history-${day}`, day);
  }
  for (let index = 0; index < BURST; index += 1) {
    await event(subjectId, index * 3 + 1, `burst-${index}`);
  }

  await signIn(page, staffAddress);
  await page.goto('/admin/security');
  await page.getByRole('button', { name: 'Process security queue' }).click();
  await expect(page.getByText(/Baseline rules: \d+ evaluated/)).toBeVisible();
  await expect(page.getByText(/finding\(s\) created/)).toBeVisible();

  // The rules page lists the rule with its version, evidence and running state.
  await page.goto('/admin/security/rules');
  await expect(page.getByRole('heading', { name: 'Detection rules', level: 1 })).toBeVisible();
  const baselineRule = page.locator('section', {
    has: page.getByRole('heading', { name: "Failed sign-ins above this account's normal" }),
  });
  await expect(baselineRule.getByText('olaji.baseline.auth_failure_spike')).toBeVisible();
  await expect(baselineRule.getByText(/version \d+/)).toBeVisible();
  await expect(baselineRule.getByText('Running')).toBeVisible();

  // The report counts what was raised and withholds a breakdown from a
  // single reviewed finding.
  await page.goto('/admin/security/intelligence');
  await expect(
    page.getByRole('heading', { name: 'Security intelligence', level: 1 }),
  ).toBeVisible();
  await expect(page.getByText('Findings and conclusions')).toBeVisible();

  await page.goto('/admin/security');
  await page.getByRole('link', { name: 'Open finding' }).first().click();
  await expect(
    page.getByText(/Ordinary activity for this subject sits at or below/, { exact: false }),
  ).toBeVisible();

  // The section is labelled "Outcome" too, so the control is selected by role.
  await page.getByRole('combobox', { name: 'Outcome' }).selectOption('benign');
  await page
    .getByRole('textbox', { name: 'Reason' })
    .fill('Confirmed with the account holder: a forgotten password on a new phone.');
  await page.getByRole('button', { name: 'Record outcome' }).click();
  await expect(page.getByText(/Outcome recorded/)).toBeVisible();

  // The conclusion and the review state move together.
  await expect(page.getByText('Dismissed').first()).toBeVisible();
});

test('an operator pauses a noisy rule and the change is recorded', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const staffAddress = email('baseline-staff');
  await signIn(page, staffAddress);

  await page.goto('/admin/security/rules');
  const rule = page.locator('section', {
    has: page.getByRole('heading', { name: "Failed sign-ins above this account's normal" }),
  });

  await rule
    .getByLabel('Reason')
    .fill('The whole office shares one address; pausing while the network is confirmed.');
  await rule.getByRole('button', { name: 'Pause rule' }).click();
  await expect(page.getByText(/Rule paused\./)).toBeVisible();
  await expect(page.getByText('Paused', { exact: true }).first()).toBeVisible();
  // The reason appears both as the rule's paused state and in its history.
  await expect(
    rule.getByText(/The whole office shares one address/, { exact: false }).first(),
  ).toBeVisible();

  // A paused rule is stated plainly on the report rather than silently ignored.
  await page.goto('/admin/security/intelligence');
  await expect(page.getByText('Rule quality')).toBeVisible();
});
