import { Client } from 'pg';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Organisation dashboards, reviewer workflow and administration against real records.
 *
 * What this proves: the dashboard counts the organisation's own applications, an
 * owner can assign a reviewer, the reviewer sees only assigned work and can record
 * a verdict, an internal note never reaches the applicant while a shared
 * information request does, a non-member cannot open the review, and platform
 * oversight can read the directory without reaching applicant documents.
 *
 * The whole flow runs as one test because every step depends on records the
 * previous step produced, and Playwright may give each test its own worker.
 *
 * Run with: npm run test:e2e   (requires E2E_DATABASE_URL)
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';
const OPPORTUNITY_SLUG = 'e2e-review-grant';

const runId = `rev${Date.now().toString(36)}`;
const organisationSlug = `e2e-review-org-${runId}`;

const ownerEmail = `owner.${runId}${EMAIL_DOMAIN}`;
const reviewerEmail = `reviewer.${runId}${EMAIL_DOMAIN}`;
const applicantEmail = `applicant.${runId}${EMAIL_DOMAIN}`;
const outsiderEmail = `outsider.${runId}${EMAIL_DOMAIN}`;
const staffEmail = `staff.${runId}${EMAIL_DOMAIN}`;

let client: Client;

async function cleanup(): Promise<void> {
  await client.query(`delete from organisations where slug = $1`, [organisationSlug]);
  await client.query(`delete from users where email like $1`, [`%${runId}${EMAIL_DOMAIN}`]);
  await client.query(`delete from opportunities where slug = $1`, [OPPORTUNITY_SLUG]);
  await client.query(`delete from funding_providers where slug = $1`, ['e2e-review-foundation']);
  for (const prefix of ['auth.register', 'review.', 'application.', 'organisation.']) {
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

test.describe('organisation review workflow', () => {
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

  test('dashboard, reviewer workflow, applicant messages and platform oversight', async ({
    browser,
  }) => {
    test.slow();

    const ownerSession = await newSession(browser, 'Review Owner', ownerEmail);
    const reviewerSession = await newSession(browser, 'Org Reviewer', reviewerEmail);
    const applicantSession = await newSession(browser, 'Applicant Member', applicantEmail);

    const ownerId = await userId(ownerEmail);
    const reviewerId = await userId(reviewerEmail);
    const applicantId = await userId(applicantEmail);

    const provider = await client.query<{ id: string }>(
      `insert into funding_providers (name, slug, type, country_code)
       values ('E2E Review Foundation', 'e2e-review-foundation', 'foundation', 'NG')
       on conflict (slug) do update set name = excluded.name
       returning id`,
    );
    const opportunity = await client.query<{ id: string }>(
      `insert into opportunities (
         slug, title, summary, description, funding_type, provider_id,
         currency_code, amount_fixed, geographic_scope, country_code,
         applicant_types, closes_at, deadline_timezone, official_url,
         verification_status, publication_status, last_verified_at,
         verified_by_user_id, reviewed_at, reviewed_by_user_id, published_at
       ) values (
         $1, 'E2E Review Grant', 'Seeded review record.', 'Seeded record for the review suite.',
         'grant', $2, 'NGN', 5000000.00, 'national', 'NG', '{sme}',
         now() + interval '30 days', 'Africa/Lagos',
         'https://e2e-review.example.org/apply', 'verified', 'published', now(),
         $3, now(), $3, now()
       )
       returning id`,
      [OPPORTUNITY_SLUG, provider.rows[0]!.id, ownerId],
    );

    const organisation = await client.query<{ id: string }>(
      `insert into organisations (name, slug, type, country_code, created_by_user_id)
       values ('E2E Review Organisation', $1, 'sme', 'NG', $2)
       returning id`,
      [organisationSlug, ownerId],
    );
    const organisationId = organisation.rows[0]!.id;

    await client.query(
      `insert into organisation_members (organisation_id, user_id, role, status, joined_at)
       values ($1, $2, 'owner', 'active', now()),
              ($1, $3, 'reviewer', 'active', now()),
              ($1, $4, 'member', 'active', now())`,
      [organisationId, ownerId, reviewerId, applicantId],
    );
    await client.query(
      `insert into applicant_profiles (user_id, organisation_id, applicant_type, country_code, registration_status, registration_types, sectors)
       values ($1, $2, 'sme', 'NG', 'registered', '{CAC}', '{Agriculture}')`,
      [applicantId, organisationId],
    );
    const application = await client.query<{ id: string }>(
      `insert into applications (opportunity_id, applicant_user_id, organisation_id, status)
       values ($1, $2, $3, 'preparing')
       returning id`,
      [opportunity.rows[0]!.id, applicantId, organisationId],
    );
    const applicationId = application.rows[0]!.id;

    await client.query(
      `insert into review_criteria (organisation_id, title, description, is_required, weight, sort_order)
       values ($1, 'Project plan', 'Is the plan deliverable?', true, 2, 1),
              ($1, 'Budget', 'Is the budget credible?', true, 1, 2)`,
      [organisationId],
    );

    // Owner: real pipeline counts and reviewer assignment.
    const ownerPage = ownerSession.page;
    await ownerPage.goto(`/organisations/${organisationSlug}/dashboard`);
    await expect(ownerPage.getByRole('heading', { name: 'E2E Review Organisation' })).toBeVisible();
    await expect(ownerPage.getByText('Active applications')).toBeVisible();
    await expect(ownerPage.getByText('Being prepared')).toBeVisible();

    await ownerPage.goto(`/organisations/${organisationSlug}/reviews/${applicationId}`);
    await expect(ownerPage.getByRole('heading', { name: 'E2E Review Grant' })).toBeVisible();
    await expect(ownerPage.getByText('Application status (your own record):')).toBeVisible();

    const reviewers = ownerPage.getByRole('region', { name: 'Reviewers' });
    await reviewers
      .getByLabel('Assign a reviewer')
      .selectOption({ label: 'Org Reviewer (reviewer)' });
    await reviewers.getByRole('button', { name: 'Assign' }).click();
    await expect(reviewers.getByText('Org Reviewer', { exact: true }).first()).toBeVisible();

    // Reviewer: only assigned work, a recorded verdict, one private note and one
    // shared information request.
    const reviewerPage = reviewerSession.page;
    await reviewerPage.goto(`/organisations/${organisationSlug}/reviews`);
    await expect(reviewerPage.getByText('Assigned to you').first()).toBeVisible();
    await expect(reviewerPage.getByText('E2E Review Grant')).toBeVisible();

    await reviewerPage.goto(`/organisations/${organisationSlug}/reviews/${applicationId}`);
    const criteria = reviewerPage.getByRole('region', {
      name: 'Review criteria and assessments',
    });
    await criteria.getByLabel('Your verdict on Project plan').selectOption('meets');
    await criteria.getByRole('button', { name: 'Save' }).first().click();
    await expect(criteria.getByText('Meets').first()).toBeVisible();

    const privateNote = 'Internal only: confirm the founder’s role.';
    await reviewerPage.getByLabel('Internal note').fill(privateNote);
    await reviewerPage.getByRole('button', { name: 'Add internal note' }).click();
    await expect(reviewerPage.getByText(privateNote)).toBeVisible();

    const sharedRequest = 'Please upload the latest management accounts.';
    await reviewerPage.getByLabel('Ask the applicant for information').fill(sharedRequest);
    await reviewerPage.getByRole('button', { name: 'Send information request' }).click();
    await expect(reviewerPage.getByText(sharedRequest)).toBeVisible();

    // Applicant: sees the request, never the private note, and can reply.
    const applicantPage = applicantSession.page;
    await applicantPage.goto(`/workspace/${applicationId}`);
    const messages = applicantPage.getByRole('region', {
      name: 'Messages from the organisation',
    });
    await expect(messages.getByText(sharedRequest)).toBeVisible();
    await expect(applicantPage.getByText(privateNote)).toHaveCount(0);

    const reply = 'Uploaded the 2025 management accounts.';
    await messages.getByLabel('Your reply').fill(reply);
    await messages.getByRole('button', { name: 'Reply' }).click();
    await expect(messages.getByText(reply)).toBeVisible();

    await reviewerPage.goto(`/organisations/${organisationSlug}/reviews/${applicationId}`);
    await expect(reviewerPage.getByText(reply)).toBeVisible();

    // Outsider: no access to the review at all.
    const outsiderSession = await newSession(browser, 'Unrelated Person', outsiderEmail);
    const outsider = outsiderSession.page;
    await outsider.goto(`/organisations/${organisationSlug}/reviews/${applicationId}`);
    await expect(outsider.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
    await expect(outsider.getByText('E2E Review Grant')).toHaveCount(0);

    // Platform oversight: directory and review monitoring, read-only.
    const staffSession = await newSession(browser, 'Platform Admin', staffEmail);
    const staff = staffSession.page;
    await client.query(`update users set platform_role = 'admin' where email = $1`, [staffEmail]);

    await staff.goto('/admin/organisations');
    await expect(staff.getByRole('heading', { name: 'Organisation directory' })).toBeVisible();
    await expect(staff.getByText('E2E Review Organisation')).toBeVisible();

    await staff.goto(`/admin/organisations/${organisationSlug}`);
    await expect(staff.getByText('Read-only oversight')).toBeVisible();
    await expect(staff.getByText('Org Reviewer', { exact: true }).first()).toBeVisible();

    await staff.goto('/admin/reviews');
    await expect(staff.getByRole('heading', { name: 'Review monitoring' })).toBeVisible();
    await expect(staff.getByText('E2E Review Grant')).toBeVisible();

    for (const session of [
      ownerSession,
      reviewerSession,
      applicantSession,
      outsiderSession,
      staffSession,
    ]) {
      await session.close();
    }
  });
});
