import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';

/**
 * OLAJI end to end: a burst of failed sign-ins in the audit trail is translated
 * into security events, evaluated into a finding, and shown to platform staff —
 * while a member and an anonymous visitor are refused.
 *
 * Runs only when E2E_DATABASE_URL is set. Assertions are scoped to this run's
 * own fixtures, because every spec shares one database.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';
const FAILED_ATTEMPTS = 21;

let client: Client;
let runId = '';

function email(label: string): string {
  return `${label}.${runId}${EMAIL_DOMAIN}`;
}

async function cleanup(): Promise<void> {
  // Security rows are keyed on the subject, so they can be removed by fixture.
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
    `delete from audit_events where actor_user_id in (select id from users where email like $1)`,
    [`%${runId}${EMAIL_DOMAIN}`],
  );
  await client.query(`delete from users where email like $1`, [`%${runId}${EMAIL_DOMAIN}`]);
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

async function userId(address: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>('select id from users where email = $1', [
    address,
  ]);
  return rows[0]!.id;
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping OLAJI security tests');
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
  runId = Date.now().toString(36);
});

test.afterAll(async () => {
  if (!client) return;
  await cleanup();
  await client.end();
});

test('anonymous visitors are sent to sign in', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');
  await page.goto('/admin/security');
  await expect(page).toHaveURL(/\/sign-in/);
});

test('a member is refused the security console', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');
  const address = email('olaji-member');
  await register(page, 'OLAJI Member', address);

  await page.goto('/admin/security');
  await expect(page.getByRole('heading', { name: 'You do not have access' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Security intelligence', level: 1 })).toHaveCount(
    0,
  );
});

test('staff see a real finding raised from the audit trail', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');
  const address = email('olaji-staff');
  await register(page, 'OLAJI Staff', address);

  const subjectId = await userId(address);
  // Twelve minutes of failed sign-ins, recorded the way the sign-in flow does.
  for (let index = 0; index < FAILED_ATTEMPTS; index += 1) {
    await client.query(
      `insert into audit_events (actor_type, actor_user_id, action, entity_type, entity_id, ip_hash, created_at)
       values ('user', $1, 'identity.sign_in.failed', 'user', $1, $2, now() - ($3 || ' seconds')::interval)`,
      [subjectId, `e2e-hash-${index}`, String(index * 5)],
    );
  }
  await client.query(`update users set platform_role = 'admin' where id = $1`, [subjectId]);

  // Re-sign-in is not needed: the session re-reads the platform role per request.
  await page.goto('/admin/security');
  await expect(
    page.getByRole('heading', { name: 'Security intelligence', level: 1 }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Process security queue' }).click();
  await expect(page.getByText(/Examined \d+ pending event/)).toBeVisible();

  // The finding states the observation, not a verdict.
  await expect(
    page.getByText(`${FAILED_ATTEMPTS} failed sign-in attempts were recorded`, { exact: false }),
  ).toBeVisible();
  await expect(page.getByText(/not proof of intent/)).toBeVisible();
  await expect(page.getByText('olaji.auth.failed_sign_in_pressure')).toBeVisible();

  await page.getByRole('link', { name: 'Open finding' }).first().click();
  await expect(page.getByRole('heading', { name: 'How this was reached' })).toBeVisible();
  await expect(page.getByText(/It has not changed anyone's access/)).toBeVisible();

  await page
    .getByLabel('Review note')
    .fill('Checked the trail; the account owner confirmed the attempts.');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(page.getByText(/Finding dismissed/)).toBeVisible();
});
