import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';
import { lockSecurityQueue, unlockSecurityQueue } from './support/security-queue-lock';

/**
 * OLAJI milestone 3 end to end: a finding becomes an alert, the alert is
 * delivered in-app, and a reviewer acknowledges, escalates and resolves it —
 * with the routing decision, the delivery history and every reason on screen.
 *
 * Runs only when E2E_DATABASE_URL is set. Assertions are scoped to this run's
 * own fixtures, because every spec shares one database.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';
// Deliberately not the 21 used by `olaji.spec.ts`: both specs share one database
// and run in parallel, and the finding explanation quotes the count. A distinct
// count keeps each spec's text unique when both findings are on screen.
const FAILED_ATTEMPTS = 20;

let client: Client;
let runId = '';

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  const scope = `%${runId}${EMAIL_DOMAIN}`;
  await client.query(
    `delete from security_alert_activity where alert_id in (
       select a.id from security_alerts a
       join risk_findings f on f.id = a.finding_id
       where f.subject_user_id in (select id from users where email like $1)
     )`,
    [scope],
  );
  await client.query(
    `delete from notifications where entity_type = 'security_alert' and entity_id in (
       select a.id from security_alerts a
       join risk_findings f on f.id = a.finding_id
       where f.subject_user_id in (select id from users where email like $1)
     )`,
    [scope],
  );
  await client.query(
    `delete from security_alerts where finding_id in (
       select id from risk_findings where subject_user_id in (select id from users where email like $1)
     )`,
    [scope],
  );
  await client.query(
    `delete from risk_finding_evidence where finding_id in (
       select id from risk_findings where subject_user_id in (select id from users where email like $1)
     )`,
    [scope],
  );
  await client.query(
    `delete from risk_findings where subject_user_id in (select id from users where email like $1)`,
    [scope],
  );
  await client.query(
    `delete from security_event_processing where event_id in (
       select id from security_events where actor_user_id in (select id from users where email like $1)
     )`,
    [scope],
  );
  await client.query(
    `delete from security_events where actor_user_id in (select id from users where email like $1)`,
    [scope],
  );
  await client.query(
    `delete from security_case_activity where case_id in (select id from security_cases where title like $1)`,
    [`%${runId}%`],
  );
  await client.query(`delete from security_cases where title like $1`, [`%${runId}%`]);
  await client.query(
    `delete from audit_events where actor_user_id in (select id from users where email like $1)`,
    [scope],
  );
  await client.query(`delete from users where email like $1`, [scope]);
  await client.query('delete from rate_limit_buckets');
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

/**
 * The register page redirects a signed-in visitor to their account, so the
 * second registration in a test needs the first session ended.
 */
async function signOut(page: Page): Promise<void> {
  await page.goto('/account');
  const button = page.getByRole('button', { name: 'Sign out' });
  if ((await button.count()) > 0) {
    await button.first().click();
    await expect(page).toHaveURL(/signedOut=1|\/sign-in/);
  }
}

async function signIn(page: Page, address: string): Promise<void> {
  await client.query(`delete from rate_limit_buckets where key like 'auth.sign_in%'`);
  await page.goto('/sign-in');
  await page.locator('input[name="email"]').fill(address);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function userId(address: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>('select id from users where email = $1', [
    address,
  ]);
  return rows[0]!.id;
}

async function seedFailedSignIns(subjectId: string, label: string): Promise<void> {
  for (let index = 0; index < FAILED_ATTEMPTS; index += 1) {
    await client.query(
      `insert into audit_events (actor_type, actor_user_id, action, entity_type, entity_id, ip_hash, created_at)
       values ('user', $1, 'identity.sign_in.failed', 'user', $1, $2, now() - ($3 || ' seconds')::interval)`,
      [subjectId, `e2e-hash-${label}-${index}`, String(index * 5)],
    );
  }
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping OLAJI alert tests');
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
  await lockSecurityQueue(client);
  runId = Date.now().toString(36);
});

test.afterAll(async () => {
  if (!client) return;
  await cleanup();
  await unlockSecurityQueue(client);
  await client.end();
});

test('a reviewer takes an alert from raised to resolved', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const subjectAddress = email('alert-subject');
  await register(page, 'Alert Subject', subjectAddress);
  const subjectId = await userId(subjectAddress);
  await seedFailedSignIns(subjectId, 'main');

  await signOut(page);
  const staffAddress = email('alert-staff');
  await register(page, 'Alert Staff', staffAddress);
  const staffId = await userId(staffAddress);
  await client.query(`update users set platform_role = 'admin' where id = $1`, [staffId]);

  // Processing the queue evaluates the burst and delivers the alert it raises.
  await page.goto('/admin/security');
  await expect(
    page.getByRole('heading', { name: 'Security intelligence', level: 1 }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Process security queue' }).click();
  // The action evaluates every pending event in the shared database, so it can
  // take longer than the default assertion timeout while another spec runs.
  await expect(page.getByText(/Examined \d+ pending event/)).toBeVisible({ timeout: 30_000 });

  // The dashboard counts the alert it just delivered.
  await expect(page.getByText('Active alerts')).toBeVisible();
  await page.getByRole('link', { name: 'Open the alert queue' }).click();
  await expect(page.getByRole('heading', { name: 'Security alerts', level: 1 })).toBeVisible();

  // This run's own alert, read directly so the test cannot open another spec's.
  const alertRows = await client.query<{ reference: string }>(
    `select a.reference from security_alerts a
       join risk_findings f on f.id = a.finding_id
       join users u on u.id = f.subject_user_id
      where u.email like $1`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  expect(alertRows.rows.length).toBe(1);
  const reference = alertRows.rows[0]!.reference;

  await page.getByRole('link', { name: reference }).click();

  // The alert states what it knows and how it routed, and does not overclaim.
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByText('Routing decision').first()).toBeVisible();
  await expect(page.getByText(/routes to/)).toBeVisible();
  const header = page.locator('header');
  await expect(header.getByText('Delivered', { exact: true })).toBeVisible();
  await expect(header.getByText(/priority$/)).toBeVisible();
  await expect(page.getByText(/External channels appear under outbound messages/i)).toBeVisible();
  // No outbound channel is configured in the test environment, so the section
  // says so instead of showing a message that was never sent.
  await expect(page.getByRole('heading', { name: 'Outbound messages' })).toBeVisible();
  await expect(page.getByText(/No outbound message was planned for this alert/i)).toBeVisible();

  // Acknowledge with a note.
  await page.getByLabel('Acknowledgement note').fill('Reading the sign-in trail before deciding.');
  await page.getByRole('button', { name: 'Acknowledge alert' }).click();
  await expect(header.getByText('Acknowledged', { exact: true })).toBeVisible();

  // Escalate; the header badge and the recorded reason both change.
  await page
    .getByLabel('Why escalate')
    .fill('Two devices on the same address; a second pair of eyes is needed.');
  await page.getByRole('button', { name: 'Escalate alert' }).click();
  await expect(header.getByText('Escalated', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Two devices on the same address; a second pair of eyes is needed.').last(),
  ).toBeVisible();

  // Resolve with the conclusion that closes the loop.
  await page
    .getByLabel('Resolution')
    .fill('Account owner confirmed a password manager change. No further action.');
  await page.getByRole('button', { name: 'Resolve alert' }).click();
  await expect(header.getByText('Resolved', { exact: true })).toBeVisible();
  await expect(
    page.getByText(/Account owner confirmed a password manager change/).last(),
  ).toBeVisible();

  // The timeline keeps every step.
  await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible();
  await expect(page.getByText('Reading the sign-in trail before deciding.').last()).toBeVisible();
});

test('the alert queue filters by state', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  await signIn(page, email('alert-staff'));

  await page.goto('/admin/security/alerts');
  await page.getByRole('link', { name: 'Resolved' }).first().click();
  await expect(page).toHaveURL(/state=resolved/);
  await expect(page.getByRole('row').filter({ hasText: 'ALERT-' }).first()).toBeVisible();

  await page.getByRole('link', { name: 'Escalated' }).first().click();
  await expect(page).toHaveURL(/state=escalated/);
  await expect(page.getByRole('row').filter({ hasText: 'ALERT-' })).toHaveCount(0);
});

test('the finding points at its alert', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  // The finding behind this run's alert, read directly so the test cannot land
  // on another spec's finding.
  const { rows } = await client.query<{ id: string }>(
    `select f.id from risk_findings f
       join security_alerts a on a.finding_id = f.id
       join users u on u.id = f.subject_user_id
      where u.email like $1
      limit 1`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  expect(rows.length).toBe(1);

  await signIn(page, email('alert-staff'));
  await page.goto(`/admin/security/findings/${rows[0]!.id}`);
  await expect(page.getByRole('heading', { name: 'Operational alert' })).toBeVisible();
  await expect(page.getByText(/Alert ALERT-\d+/)).toBeVisible();
});

test('the alert queue is usable on a phone', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, email('alert-staff'));
  await page.goto('/admin/security/alerts');
  await expect(page.getByRole('heading', { name: 'Security alerts', level: 1 })).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  expect(overflow).toBe(false);
});
