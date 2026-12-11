import { Client } from 'pg';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * OLAJI milestone 6 end to end: a security response is proposed, approved by
 * somebody else, executed against a real session, and the console says what
 * actually happened.
 *
 * The assertions follow the record, not the wording of a success message: after
 * execution the session row is read straight from the database, and the page is
 * checked for the difference between "approved" and "executed".
 *
 * Runs only when E2E_DATABASE_URL is set.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

let client: Client;
let runId = '';

async function register(browser: Browser, name: string, address: string) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await client.query(`delete from rate_limit_buckets where key like 'auth.register%'`);
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account/);
  return { context, page };
}

async function promoteToOwner(address: string): Promise<string> {
  const result = await client.query<{ id: string }>(
    `update users set platform_role = 'owner' where email = $1 returning id`,
    [address],
  );
  return result.rows[0]!.id;
}

/** A live session and a high finding for one account, written directly. */
async function seedFinding(
  subjectUserId: string,
): Promise<{ findingId: string; sessionId: string }> {
  const session = await client.query<{ id: string }>(
    `insert into sessions (user_id, token_hash, created_at, expires_at, absolute_expires_at)
     values ($1, $2, now() - interval '10 minutes', now() + interval '1 day', now() + interval '2 days')
     returning id`,
    [subjectUserId, `e2e-session-${runId}-${Date.now()}`],
  );

  const finding = await client.query<{ id: string }>(
    `insert into risk_findings
       (finding_key, signal_type, level, severity, confidence, explanation,
        subject_user_id, policy_key, policy_version, evaluated_at)
     values ($1, 'repeated_failed_sign_in', 'high', 3, 85,
             'Twelve failed sign-in attempts were recorded against one account inside ten minutes.',
             $2, 'olaji.repeated_failed_sign_in', 1, now())
     returning id`,
    [`e2e:${runId}:${Date.now()}`, subjectUserId],
  );

  return { findingId: finding.rows[0]!.id, sessionId: session.rows[0]!.id };
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping OLAJI response tests');
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
  runId = Date.now().toString(36);
});

test.afterAll(async () => {
  if (!client) return;
  const scope = `%${runId}${EMAIL_DOMAIN}`;
  await client.query(
    `delete from security_recovery_tasks where proposal_id in (
       select id from security_response_proposals where requested_by_user_id in
       (select id from users where email like $1))`,
    [scope],
  );
  await client.query(
    `delete from security_response_activity where proposal_id in (
       select id from security_response_proposals where requested_by_user_id in
       (select id from users where email like $1))`,
    [scope],
  );
  await client.query(
    `delete from security_response_approvals where proposal_id in (
       select id from security_response_proposals where requested_by_user_id in
       (select id from users where email like $1))`,
    [scope],
  );
  await client.query(
    `delete from security_response_proposals where requested_by_user_id in
       (select id from users where email like $1)`,
    [scope],
  );
  await client.query(
    `delete from risk_findings where subject_user_id in (select id from users where email like $1)`,
    [scope],
  );
  await client.query(
    `delete from audit_events where actor_user_id in (select id from users where email like $1)`,
    [scope],
  );
  await client.query(
    `delete from sessions where user_id in (select id from users where email like $1)`,
    [scope],
  );
  await client.query(`delete from users where email like $1`, [scope]);
  await client.query('delete from rate_limit_buckets');
  await client.end();
});

test('a response is proposed, approved by somebody else, and executed', async ({ browser }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const subjectAddress = `subject.${runId}${EMAIL_DOMAIN}`;
  const requesterAddress = `requester.${runId}${EMAIL_DOMAIN}`;
  const approverAddress = `approver.${runId}${EMAIL_DOMAIN}`;

  const subject = await register(browser, 'Subject Account', subjectAddress);
  const subjectId = await promoteToOwner(subjectAddress);
  const { findingId } = await seedFinding(subjectId);

  const requester = await register(browser, 'Response Requester', requesterAddress);
  await promoteToOwner(requesterAddress);

  const approver = await register(browser, 'Second Approver', approverAddress);
  await promoteToOwner(approverAddress);

  // The finding page offers only the targets that belong to its own subject.
  await requester.page.goto(`/admin/security/findings/${findingId}`);
  const responseSection = requester.page.getByRole('region', { name: 'Security response' });
  await expect(responseSection).toBeVisible();
  await expect(
    responseSection.getByText(/only the targets that belong to this finding/i),
  ).toBeVisible();

  // A registered account already has a live session, so several targets exist.
  // The first one is used, and the assertion later reads back the target the
  // proposal actually bound rather than assuming which it was.
  await responseSection.getByLabel('Response action').first().selectOption('session_revoke');
  await responseSection
    .getByLabel('Why this action')
    .first()
    .fill('The session is being used from an address the account holder does not recognise.');
  await responseSection.getByRole('button', { name: 'Create draft proposal' }).first().click();
  await expect(requester.page.getByText(/nothing has been approved or executed/i)).toBeVisible();

  const created = await client.query<{ id: string; target_id: string }>(
    `select id, target_id from security_response_proposals
     where requested_by_user_id = (select id from users where email = $1)
     order by created_at desc limit 1`,
    [requesterAddress],
  );
  const proposalId = created.rows[0]!.id;
  const targetSessionId = created.rows[0]!.target_id;

  // Drafts are inert, and the page says so.
  await requester.page.goto(`/admin/security/responses/${proposalId}`);
  await expect(requester.page.getByText('Draft', { exact: true })).toBeVisible();
  await expect(requester.page.getByText(/approval is not execution/i)).toBeVisible();
  await expect(requester.page.getByText(/not executed/i).first()).toBeVisible();

  await requester.page.getByRole('button', { name: 'Submit for approval' }).click();
  await expect(requester.page.getByText('Awaiting approval', { exact: true })).toBeVisible();

  // The requester cannot decide their own proposal, and is told why.
  await requester.page.reload();
  await expect(
    requester.page.getByText(/you requested this response, so you cannot approve or reject it/i),
  ).toBeVisible();
  await expect(requester.page.getByRole('button', { name: 'Approve' })).toBeDisabled();

  // A second owner approves.
  await approver.page.goto(`/admin/security/responses/${proposalId}`);
  await approver.page
    .getByLabel('Reason for this decision')
    .fill('I read the finding and agree the session should end.');
  await approver.page.getByRole('button', { name: 'Approve' }).click();
  await expect(approver.page.getByText('Approved, not executed', { exact: true })).toBeVisible();
  await expect(
    approver.page.getByText(/the target is re-read immediately before anything runs/i),
  ).toBeVisible();

  // The session is still live: approval alone changed nothing.
  const before = await client.query<{ revoked_at: string | null }>(
    `select revoked_at from sessions where id = $1`,
    [targetSessionId],
  );
  expect(before.rows[0]!.revoked_at).toBeNull();

  // The approver executes it.
  await approver.page.reload();
  await approver.page.getByRole('button', { name: 'Execute permanently' }).click();
  await expect(approver.page.getByText('Executed', { exact: true }).first()).toBeVisible();

  const after = await client.query<{ revoked_at: string | null; revoke_reason: string | null }>(
    `select revoked_at, revoke_reason from sessions where id = $1`,
    [targetSessionId],
  );
  expect(after.rows[0]!.revoked_at).not.toBeNull();
  expect(after.rows[0]!.revoke_reason).toBe('admin_revoked');

  await approver.page.reload();
  await expect(approver.page.getByText(/payload intact/i)).toBeVisible();
  await expect(approver.page.getByText('Executed', { exact: true }).first()).toBeVisible();

  await subject.context.close();
  await requester.context.close();
  await approver.context.close();
});

test('the console explains what it cannot do and offers no shortcut', async ({ browser }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const address = `reader.${runId}${EMAIL_DOMAIN}`;
  const reader = await register(browser, 'Console Reader', address);
  await promoteToOwner(address);

  await reader.page.goto('/admin/security');
  await reader.page.getByRole('link', { name: 'Security responses' }).click();
  await expect(page_heading(reader.page, 'Security responses')).toBeVisible();

  await expect(
    reader.page.getByText(/no response may suspend an account, move money or change billing/i),
  ).toBeVisible();
  await expect(
    reader.page.getByText(/not available, and not planned as part of a security response/i),
  ).toBeVisible();

  // The catalogue is on the page with its costs, so nobody has to guess.
  const catalogue = reader.page.getByRole('region', { name: 'Action catalogue' });
  await expect(catalogue.getByText('Revoke one session')).toBeVisible();
  await expect(catalogue.getByText('Suspend an integration principal')).toBeVisible();

  await reader.context.close();
});

test('a member who is not security staff cannot read the console', async ({ browser }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const address = `member.${runId}${EMAIL_DOMAIN}`;
  const member = await register(browser, 'Ordinary Member', address);

  await member.page.goto('/admin/security/responses');
  await expect(
    member.page.getByText(/proposed security responses are limited to platform security staff/i),
  ).toBeVisible();

  await member.context.close();
});

test('the response console is usable on a phone', async ({ browser }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const address = `mobile.${runId}${EMAIL_DOMAIN}`;
  const mobile = await register(browser, 'Mobile Responder', address);
  await promoteToOwner(address);

  await mobile.page.setViewportSize({ width: 390, height: 844 });
  await mobile.page.goto('/admin/security/responses');
  await expect(page_heading(mobile.page, 'Security responses')).toBeVisible();

  const overflow = await mobile.page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  await mobile.context.close();
});

function page_heading(page: Page, name: string) {
  return page.getByRole('heading', { name, level: 1 });
}
