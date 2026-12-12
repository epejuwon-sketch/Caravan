import { Client } from 'pg';
import { expect, test, type Page } from '@playwright/test';
import { lockSecurityQueue, unlockSecurityQueue } from './support/security-queue-lock';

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
    `delete from security_case_activity where case_id in (
       select id from security_cases where title like $1
     )`,
    [`%${runId}%`],
  );
  await client.query(`delete from security_cases where title like $1`, [`%${runId}%`]);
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

async function signIn(page: Page, address: string): Promise<void> {
  await client.query(`delete from rate_limit_buckets where key like 'auth.sign_in%'`);

  // A previous step in this test may have left the browser signed in, and the
  // sign-in page redirects an authenticated visitor away.
  await page.goto('/account');
  const signOut = page.getByRole('button', { name: 'Sign out' });
  if ((await signOut.count()) > 0) {
    await signOut.first().click();
    await expect(page).toHaveURL(/signedOut=1|\/sign-in/);
  }

  await page.goto('/sign-in');
  // Selected by name rather than label: the account page and the sign-in page
  // both contain a region labelled "Email address".
  const emailInput = page.locator('input[name="email"]');
  await expect(emailInput).toBeVisible();
  await emailInput.fill(address);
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

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping OLAJI security tests');
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
  // Both OLAJI specs drive the global queue action over one database.
  await lockSecurityQueue(client);
  runId = Date.now().toString(36);
});

test.afterAll(async () => {
  if (!client) return;
  await cleanup();
  await unlockSecurityQueue(client);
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

test('an investigator works a case from finding to closure', async ({ page, browser }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  // This investigation gets its own subject, so it does not depend on the
  // finding the previous test reviewed and dismissed.
  const subjectAddress = email('olaji-subject');
  await register(page, 'OLAJI Subject', subjectAddress);
  const subjectId = await userId(subjectAddress);
  for (let index = 0; index < FAILED_ATTEMPTS; index += 1) {
    await client.query(
      `insert into audit_events (actor_type, actor_user_id, action, entity_type, entity_id, ip_hash, created_at)
       values ('user', $1, 'identity.sign_in.failed', 'user', $1, $2, now() - ($3 || ' seconds')::interval)`,
      [subjectId, `e2e-hash-case-${index}`, String(index * 5)],
    );
  }

  // Staff work in their own browser context, so the member session used to
  // register the subject above cannot interfere with it.
  const staffContext = await browser.newContext();
  const staffPage = await staffContext.newPage();
  const staffAddress = email('olaji-staff');
  await signIn(staffPage, staffAddress);

  await staffPage.goto('/admin/security');
  await staffPage.getByRole('button', { name: 'Process security queue' }).click();
  await expect(staffPage.getByText(/Examined \d+ pending event/)).toBeVisible();

  await staffPage.getByRole('link', { name: 'Open finding' }).first().click();
  await staffPage.getByLabel('Case title').fill(`Investigate failed sign-ins ${runId}`);
  await staffPage.getByLabel('Summary').fill('Repeated failed sign-ins on one account.');
  await staffPage.getByRole('button', { name: 'Open investigation case' }).click();
  // The finding is attached to the new case, so the open-case form is replaced
  // by a link to it rather than a status message.
  await expect(staffPage.getByText(/This finding is part of case OLAJI-\d+/)).toBeVisible();

  await staffPage
    .getByRole('link', { name: /OLAJI-\d+/ })
    .first()
    .click();
  await expect(
    staffPage.getByRole('heading', { name: /Investigate failed sign-ins/ }),
  ).toBeVisible();
  await expect(staffPage.getByText('Unassigned').first()).toBeVisible();

  // The header badge is the durable record of who holds the case; the form
  // message is transient and disappears when the page revalidates.
  const header = staffPage.locator('header');
  await staffPage.getByLabel('Assignee').selectOption({ label: staffAddress });
  await staffPage.getByLabel('Assignment reason').fill('Taking this investigation myself.');
  await staffPage.getByRole('button', { name: 'Update assignment' }).click();
  await expect(header.getByText(`Assigned to ${staffAddress}`)).toBeVisible();

  // The note form sits in a section with the same name, so the textbox is
  // selected by role rather than by label.
  await staffPage
    .getByRole('textbox', { name: 'Investigation note' })
    .fill('Called the account holder; no answer yet.');
  await staffPage.getByRole('button', { name: 'Add note' }).click();
  await expect(
    staffPage.getByText('Called the account holder; no answer yet.').last(),
  ).toBeVisible();

  for (const [status, label, reason] of [
    ['triaged', 'Triaged', 'Triage: read the evidence in the trail.'],
    ['investigating', 'Investigating', 'Speaking to the account holder today.'],
    ['resolved', 'Resolved', 'Account holder confirmed they were locked out.'],
  ] as const) {
    await staffPage.getByLabel('Move to').selectOption(status);
    await staffPage.getByLabel('Status change reason').fill(reason);
    await staffPage.getByRole('button', { name: 'Record status change' }).click();
    await expect(header.getByText(label, { exact: true })).toBeVisible();
  }

  // Resolving asks for the conclusion that closes the loop.
  await expect(staffPage.getByText('Resolution', { exact: true })).toBeVisible();

  await staffPage.getByLabel('Move to').selectOption('closed');
  await staffPage.getByLabel('Status change reason').fill('No further action needed.');
  await staffPage.getByRole('button', { name: 'Record status change' }).click();
  await expect(header.getByText('Closed', { exact: true })).toBeVisible();

  // A closed case offers one move only: reopening it.
  await expect(staffPage.getByLabel('Move to').locator('option')).toHaveCount(1);
  await staffPage.getByLabel('Move to').selectOption('investigating');
  await staffPage.getByLabel('Status change reason').fill('New provider evidence arrived.');
  await staffPage.getByRole('button', { name: 'Record status change' }).click();
  await expect(header.getByText('Investigating', { exact: true })).toBeVisible();

  // The timeline keeps the whole history, including the first resolution.
  await expect(staffPage.getByRole('heading', { name: 'Timeline' })).toBeVisible();
  await expect(staffPage.getByText('Resolved → Closed')).toBeVisible();
  await expect(
    staffPage.getByText('Called the account holder; no answer yet.').last(),
  ).toBeVisible();

  await staffContext.close();
});

test('the case queue filters by status', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');
  await signIn(page, email('olaji-staff'));

  await page.goto('/admin/security/cases');
  await expect(page.getByRole('heading', { name: 'Investigation cases', level: 1 })).toBeVisible();

  await page.getByRole('link', { name: 'Investigating' }).first().click();
  await expect(page).toHaveURL(/status=investigating/);
  await expect(page.getByText(/Investigate failed sign-ins/).first()).toBeVisible();

  await page.getByRole('link', { name: 'Closed' }).first().click();
  await expect(page).toHaveURL(/status=closed/);
  await expect(page.getByText(/Investigate failed sign-ins/)).toHaveCount(0);
});

test('the case workflow is usable on a phone', async ({ page }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page, email('olaji-staff'));

  await page.goto('/admin/security/cases');
  await page
    .getByText(/Investigate failed sign-ins/)
    .first()
    .click();

  await expect(page.getByRole('heading', { name: /Investigate failed sign-ins/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  );
  expect(overflow).toBe(false);
});
