import { Client } from 'pg';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * The organisation security console against real records.
 *
 * What this proves: an owner reads the organisation's own findings, events and
 * report; an ordinary member gets the summary the organisation chose; a member
 * cannot change the preferences but an owner can, and the change is visible on
 * the console; the CSV download returns this organisation's aggregates only; and
 * someone who is not a member gets a 404 rather than a redirection hint.
 *
 * The whole flow runs as one test because every step depends on records the
 * previous step produced, and Playwright may give each test its own worker.
 *
 * Run with: npm run test:e2e   (requires E2E_DATABASE_URL)
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

const runId = `sec${Date.now().toString(36)}`;
const orgSlug = `e2e-security-org-${runId}`;
const otherOrgSlug = `e2e-security-other-${runId}`;

const ownerEmail = `owner.${runId}${EMAIL_DOMAIN}`;
const memberEmail = `member.${runId}${EMAIL_DOMAIN}`;
const outsiderEmail = `outsider.${runId}${EMAIL_DOMAIN}`;

let client: Client;

async function cleanup(): Promise<void> {
  for (const slug of [orgSlug, otherOrgSlug]) {
    const result = await client.query<{ id: string }>(
      `select id from organisations where slug = $1`,
      [slug],
    );
    const id = result.rows[0]?.id;
    if (!id) continue;
    await client.query(`delete from security_events where organisation_id = $1`, [id]);
    await client.query(`delete from risk_findings where subject_organisation_id = $1`, [id]);
    await client.query(`delete from audit_events where organisation_id = $1`, [id]);
    await client.query(`delete from subscriptions where organisation_id = $1`, [id]);
    await client.query(`delete from organisations where id = $1`, [id]);
  }
  await client.query(`delete from users where email like $1`, [`%${runId}${EMAIL_DOMAIN}`]);
  for (const prefix of ['auth.register', 'organisation.']) {
    await client.query(`delete from rate_limit_buckets where key like $1`, [`${prefix}%`]);
  }
}

async function register(page: Page, name: string, address: string): Promise<void> {
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function newSession(
  browser: Browser,
  name: string,
  address: string,
): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await register(page, name, address);
  await expect(page.getByText(address)).toBeVisible();
  return { page, close: () => context.close() };
}

async function userId(address: string): Promise<string> {
  const result = await client.query<{ id: string }>(`select id from users where email = $1`, [
    address,
  ]);
  const row = result.rows[0];
  if (!row) throw new Error(`No user row for ${address}`);
  return row.id;
}

test.describe('organisation security console', () => {
  test.skip(!databaseUrl, 'Set E2E_DATABASE_URL to run the data-backed suite.');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await cleanup();
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('owner console, member summary, settings and export', async ({ browser }) => {
    test.slow();

    const ownerSession = await newSession(browser, 'Security Owner', ownerEmail);
    const memberSession = await newSession(browser, 'Security Member', memberEmail);
    const outsiderSession = await newSession(browser, 'Security Outsider', outsiderEmail);

    const ownerId = await userId(ownerEmail);
    const memberId = await userId(memberEmail);
    const outsiderId = await userId(outsiderEmail);

    const organisation = await client.query<{ id: string }>(
      `insert into organisations (name, slug, type, country_code, created_by_user_id)
       values ('E2E Security Organisation', $1, 'sme', 'NG', $2)
       returning id`,
      [orgSlug, ownerId],
    );
    const organisationId = organisation.rows[0]!.id;

    const other = await client.query<{ id: string }>(
      `insert into organisations (name, slug, type, country_code, created_by_user_id)
       values ('E2E Other Tenant', $1, 'sme', 'NG', $2)
       returning id`,
      [otherOrgSlug, outsiderId],
    );
    const otherOrganisationId = other.rows[0]!.id;

    await client.query(
      `insert into organisation_members (organisation_id, user_id, role, status, joined_at)
       values ($1, $2, 'owner', 'active', now()),
              ($1, $3, 'member', 'active', now()),
              ($4, $5, 'owner', 'active', now())`,
      [organisationId, ownerId, memberId, otherOrganisationId, outsiderId],
    );

    await client.query(
      `insert into security_events (event_key, category, type, occurred_at, organisation_id, source_module, retain_until)
       values ($1, 'account', 'account.organisation_updated', now(), $2, 'e2e', now() + interval '365 days')`,
      [`e2e-security-event-${runId}`, organisationId],
    );
    await client.query(
      `insert into security_events (event_key, category, type, occurred_at, organisation_id, source_module, retain_until)
       values ($1, 'account', 'account.member_left', now(), $2, 'e2e', now() + interval '365 days')`,
      [`e2e-security-other-event-${runId}`, otherOrganisationId],
    );

    const finding = await client.query<{ id: string }>(
      `insert into risk_findings (
         finding_key, signal_type, level, severity, confidence, explanation,
         subject_organisation_id, policy_key, policy_version, evaluated_at
       ) values ($1, 'repeated_organisation_privilege_change', 'high', 3, 80,
         'Twelve role changes were recorded for this organisation inside one hour.',
         $2, 'olaji.organisation.privilege_churn', 1, now())
       returning id`,
      [`e2e-security-finding-${runId}`, organisationId],
    );
    expect(finding.rows[0]!.id).toBeTruthy();

    await client.query(
      `insert into risk_findings (
         finding_key, signal_type, level, severity, confidence, explanation,
         subject_organisation_id, policy_key, policy_version, evaluated_at
       ) values ($1, 'repeated_organisation_privilege_change', 'critical', 4, 90,
         'Other tenant only: nine role changes inside one hour.', $2,
         'olaji.organisation.privilege_churn', 1, now())`,
      [`e2e-security-other-finding-${runId}`, otherOrganisationId],
    );

    // Owner: real counts and the organisation's own records.
    const ownerPage = ownerSession.page;
    const consoleResponse = await ownerPage.goto(`/organisations/${orgSlug}/security`);
    expect(consoleResponse?.status()).toBe(200);
    await expect(ownerPage.getByRole('heading', { name: 'Security', level: 1 })).toBeVisible();
    await expect(ownerPage.getByText('Repeated organisation role changes')).toHaveCount(1);
    await expect(
      ownerPage.getByText(
        'Twelve role changes were recorded for this organisation inside one hour.',
      ),
    ).toBeVisible();
    await expect(ownerPage.getByText('Organisation updated')).toBeVisible();
    // Nothing from the other tenant appears.
    await expect(ownerPage.getByText('Other tenant only')).toHaveCount(0);
    await expect(ownerPage.getByText('Member left')).toHaveCount(0);

    // Member: summary by default, and no settings form.
    const memberPage = memberSession.page;
    await memberPage.goto(`/organisations/${orgSlug}/security`);
    await expect(memberPage.getByText('Repeated organisation role changes')).toHaveCount(1);
    await expect(memberPage.getByText('This organisation shows members a summary.')).toBeVisible();
    await expect(
      memberPage.getByText(
        'Twelve role changes were recorded for this organisation inside one hour.',
      ),
    ).toHaveCount(0);
    await memberPage.goto(`/organisations/${orgSlug}/security/settings`);
    await expect(memberPage.getByText('You can view, not change')).toBeVisible();
    await expect(memberPage.getByRole('button', { name: 'Save security preferences' })).toHaveCount(
      0,
    );

    // Owner: save the preferences.
    await ownerPage.goto(`/organisations/${orgSlug}/security/settings`);
    await ownerPage
      .getByRole('combobox', { name: 'Security contact' })
      .selectOption({ label: 'Security Member (member)' });
    await ownerPage.getByRole('combobox', { name: 'Member detail' }).selectOption('detailed');
    await ownerPage.getByRole('button', { name: 'Save security preferences' }).click();
    await expect(ownerPage.getByText('Security preferences saved.')).toBeVisible();

    // The organisation's own audit trail records the change.
    await ownerPage.goto(`/organisations/${orgSlug}/security`);
    await expect(ownerPage.getByText('Security preferences changed')).toBeVisible();

    // Member: the organisation has widened the summary, and the member now sees
    // the finding text. This is the organisation's own choice, not a platform
    // setting.
    await memberPage.goto(`/organisations/${orgSlug}/security`);
    await expect(
      memberPage.getByText(
        'Twelve role changes were recorded for this organisation inside one hour.',
      ),
    ).toBeVisible();

    // Export is the paid capability: an organisation with no subscription is
    // refused, and the refusal is honest rather than a generic error.
    const refused = await ownerPage.request.get(`/organisations/${orgSlug}/security/export`);
    expect(refused.status()).toBe(402);

    // With an Enterprise subscription in force, the same request returns this
    // organisation's aggregates only.
    await client.query(
      `insert into subscriptions
         (scope, organisation_id, plan_id, status, interval, currency_code, price_minor,
          current_period_start, current_period_end, created_at, updated_at)
       select 'organisation', $1, id, 'active', 'month', 'NGN', 7500000,
              now() - interval '1 day', now() + interval '29 days', now(), now()
       from subscription_plans where code = 'enterprise'`,
      [organisationId],
    );

    const csv = await ownerPage.request.get(`/organisations/${orgSlug}/security/export`);
    expect(csv.status()).toBe(200);
    expect(csv.headers()['content-type']).toContain('text/csv');
    const body = await csv.text();
    expect(body).toContain('findings_by_level');
    expect(body).toContain('"high","1"');
    expect(body).not.toContain(otherOrganisationId);

    // Outsider: a 404, with no hint that the organisation exists.
    const outsiderResponse = await outsiderSession.page.goto(`/organisations/${orgSlug}/security`);
    expect(outsiderResponse?.status()).toBe(404);
    await expect(
      outsiderSession.page.getByRole('heading', { name: 'Security', level: 1 }),
    ).toHaveCount(0);
  });
});
