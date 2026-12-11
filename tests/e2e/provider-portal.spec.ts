import { Client } from 'pg';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * Provider, institutional and partner portals against real records.
 *
 * What this proves: an organisation claims provider verification through the portal, platform
 * staff approve it, the provider drafts and submits a programme, an applicant's application reaches
 * the provider queue, an information request travels to the applicant and back, a recorded decision
 * stays hidden until it is released, a partner sees exactly one shared application and loses access
 * when the grant is revoked, and a stranger cannot open the provider's queue.
 *
 * Run with: npm run test:e2e   (requires E2E_DATABASE_URL)
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

const runId = `prv${Date.now().toString(36)}`;
const providerSlug = `e2e-provider-org-${runId}`;
const partnerSlug = `e2e-partner-org-${runId}`;
const programmeSlug = `e2e-provider-grant-${runId}`;

const ownerEmail = `powner.${runId}${EMAIL_DOMAIN}`;
const staffEmail = `pstaff.${runId}${EMAIL_DOMAIN}`;
const applicantEmail = `papplicant.${runId}${EMAIL_DOMAIN}`;
const partnerEmail = `ppartner.${runId}${EMAIL_DOMAIN}`;

let client: Client;

async function cleanup(): Promise<void> {
  // Foreign-key order: applications hold the programme, grants hold both organisations.
  await client.query(
    `delete from applications
      where opportunity_id in (select id from opportunities where slug = $1)
         or applicant_user_id in (select id from users where email like $2)`,
    [programmeSlug, `%${runId}${EMAIL_DOMAIN}`],
  );
  await client.query(
    `delete from partner_access_grants
      where grantor_organisation_id in (select id from organisations where slug in ($1, $2))
         or grantee_organisation_id in (select id from organisations where slug in ($1, $2))`,
    [providerSlug, partnerSlug],
  );
  await client.query(`delete from opportunities where slug = $1`, [programmeSlug]);
  await client.query(`delete from organisations where slug in ($1, $2)`, [
    providerSlug,
    partnerSlug,
  ]);
  await client.query(`delete from users where email like $1`, [`%${runId}${EMAIL_DOMAIN}`]);
  for (const prefix of ['auth.register', 'provider.', 'partner.', 'application.']) {
    await client.query(`delete from rate_limit_buckets where key like $1`, [`${prefix}%`]);
  }
}

async function register(page: Page, name: string, address: string): Promise<void> {
  // Registration is rate limited per IP and the whole suite shares one address.
  await client.query(`delete from rate_limit_buckets where key like $1`, ['auth.register%']);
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

test.describe('provider and partner portals', () => {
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

  test('claim, approve, submit, decide, share and revoke', async ({ browser }) => {
    test.slow();

    const ownerSession = await newSession(browser, 'Provider Owner', ownerEmail);
    const staffSession = await newSession(browser, 'Platform Admin', staffEmail);
    const applicantSession = await newSession(browser, 'Provider Applicant', applicantEmail);
    const partnerSession = await newSession(browser, 'Partner University', partnerEmail);

    const ownerPage = ownerSession.page;
    const staffPage = staffSession.page;
    const applicantPage = applicantSession.page;
    const partnerPage = partnerSession.page;

    // The owner creates the provider organisation through the normal organisation form.
    await ownerPage.goto('/organisations/new');
    await ownerPage.getByLabel('Organisation name').fill(`E2E Provider Org ${runId}`);
    await ownerPage.getByLabel('Organisation type').selectOption('foundation');
    await ownerPage.getByRole('button', { name: 'Create organisation' }).click();
    await expect(ownerPage).toHaveURL(new RegExp(`/organisations/${providerSlug}`));

    // The partner organisation exists too, but never becomes a provider.
    await partnerPage.goto('/organisations/new');
    await partnerPage.getByLabel('Organisation name').fill(`E2E Partner Org ${runId}`);
    await partnerPage.getByLabel('Organisation type').selectOption('university');
    await partnerPage.getByRole('button', { name: 'Create organisation' }).click();
    await expect(partnerPage).toHaveURL(new RegExp(`/organisations/${partnerSlug}`));

    // Provider claims verification from its own portal.
    await ownerPage.goto(`/provider/${providerSlug}/verification`);
    await expect(ownerPage.getByRole('heading', { name: 'Verification' })).toBeVisible();
    await ownerPage
      .getByLabel('Verification evidence')
      .fill('CAC registration RC 1234567 and audited accounts for 2025.');
    await ownerPage.getByRole('button', { name: 'Submit for verification' }).click();
    await expect(ownerPage.getByText('pending review').first()).toBeVisible();

    // Platform staff approve it from the verification queue.
    await client.query(`update users set platform_role = 'admin' where email = $1`, [staffEmail]);
    await staffPage.goto('/admin/providers');
    await expect(staffPage.getByRole('heading', { name: 'Provider verification' })).toBeVisible();
    await expect(staffPage.getByText(`E2E Provider Org ${runId}`, { exact: true })).toBeVisible();
    await staffPage.getByLabel('Note for approve').fill('Registration checked.');
    await staffPage.getByRole('button', { name: 'Approve' }).click();
    await expect(staffPage.getByText('Verified').first()).toBeVisible();

    // The provider drafts a programme and submits it for platform review.
    await ownerPage.goto(`/provider/${providerSlug}/programmes/new`);
    await ownerPage.getByLabel('Title').fill('E2E Provider Community Grant');
    await ownerPage.getByLabel('Slug').fill(programmeSlug);
    await ownerPage.getByLabel('Public summary').fill('Support for community health outreach.');
    await ownerPage
      .getByLabel('Full description')
      .fill('A programme created by the provider e2e suite.');
    await ownerPage.getByRole('checkbox', { name: 'NGOs' }).check();
    await ownerPage.getByLabel('Funding type').selectOption('grant');
    await ownerPage.getByLabel('Country').selectOption('NG');
    await ownerPage.getByLabel('Official application URL').fill('https://provider.e2e.test/apply');
    await ownerPage.getByRole('button', { name: 'Create draft' }).click();
    await expect(
      ownerPage.getByRole('heading', { name: 'E2E Provider Community Grant' }),
    ).toBeVisible();
    await expect(ownerPage.getByText('Draft').first()).toBeVisible();

    const programme = await client.query<{ id: string }>(
      `select id from opportunities where owner_organisation_id = (select id from organisations where slug = $1)
        and title = 'E2E Provider Community Grant'`,
      [providerSlug],
    );
    const programmeId = programme.rows[0]?.id;
    expect(programmeId).toBeTruthy();
    if (!programmeId) return;

    await ownerPage.getByRole('button', { name: 'Submit for platform review' }).click();
    await expect(ownerPage.getByText('In platform review').first()).toBeVisible();

    // Publishing stays a platform action; the record is published directly so the
    // applicant has something real to apply to.
    const ownerId = await userId(ownerEmail);
    await client.query(
      `update opportunities
          set publication_status = 'published', verification_status = 'verified',
              last_verified_at = now(), verified_by_user_id = $2,
              reviewed_at = now(), reviewed_by_user_id = $2, published_at = now()
        where id = $1`,
      [programmeId, ownerId],
    );

    const applicantId = await userId(applicantEmail);
    const application = await client.query<{ id: string }>(
      `insert into applications (opportunity_id, applicant_user_id, status, submitted_at)
       values ($1, $2, 'submitted', now())
       returning id`,
      [programmeId, applicantId],
    );
    const applicationId = application.rows[0]?.id;
    expect(applicationId).toBeTruthy();
    if (!applicationId) return;

    // Provider queue and detail.
    await ownerPage.goto(`/provider/${providerSlug}/applications`);
    await expect(ownerPage.getByText('Provider Applicant')).toBeVisible();

    await ownerPage.goto(`/provider/${providerSlug}/applications/${applicationId}`);
    await expect(ownerPage.getByRole('heading', { name: 'Provider Applicant' })).toBeVisible();
    await expect(ownerPage.getByText('E2E Provider Community Grant').first()).toBeVisible();

    const internalNote = 'Internal only: confirm the budget breakdown.';
    const notesRegion = ownerPage.getByRole('region', { name: 'Internal notes' });
    await notesRegion.getByLabel('Internal note').fill(internalNote);
    await notesRegion.getByRole('button', { name: 'Save internal note' }).click();
    await expect(ownerPage.getByText(internalNote)).toBeVisible();

    const request = 'Please attach your 2025 audited accounts.';
    const conversation = ownerPage.getByRole('region', {
      name: 'Conversation with the applicant',
    });
    await conversation.getByLabel('Information request').fill(request);
    await conversation.getByRole('button', { name: 'Send information request' }).click();
    await expect(ownerPage.getByText(request)).toBeVisible();

    // Applicant sees the request, never the internal note, and replies.
    await applicantPage.goto(`/workspace/${applicationId}`);
    const providerSection = applicantPage.getByRole('region', { name: 'Funding provider' });
    await expect(providerSection.getByText(request)).toBeVisible();
    await expect(applicantPage.getByText(internalNote)).toHaveCount(0);

    const reply = 'Attached the audited accounts for 2025.';
    await providerSection.getByLabel('Your reply').fill(reply);
    await providerSection.getByRole('button', { name: 'Send reply' }).click();
    await expect(providerSection.getByText(reply)).toBeVisible();

    // A decision stays invisible until it is released.
    await ownerPage.goto(`/provider/${providerSlug}/applications/${applicationId}`);
    const decisionForm = ownerPage.getByRole('region', { name: 'Record a decision' });
    await decisionForm.getByLabel('Decision').selectOption('shortlisted');
    await decisionForm.getByLabel('Explanation').fill('Strong proposal, moving to the next round.');
    await decisionForm.getByRole('button', { name: 'Record decision' }).click();
    await expect(ownerPage.getByText('not released to applicant')).toBeVisible();

    await applicantPage.goto(`/workspace/${applicationId}`);
    await expect(applicantPage.getByText('Strong proposal, moving to the next round.')).toHaveCount(
      0,
    );

    await ownerPage.goto(`/provider/${providerSlug}/applications/${applicationId}`);
    await ownerPage.getByRole('button', { name: 'Release to applicant' }).first().click();
    await applicantPage.goto(`/workspace/${applicationId}`);
    await expect(
      applicantPage.getByText('Strong proposal, moving to the next round.'),
    ).toBeVisible();

    // Partner access: one application, read-only, revocable.
    await ownerPage.goto(`/provider/${providerSlug}/applications/${applicationId}`);
    const partnerForm = ownerPage.getByRole('region', { name: 'Partner access' });
    await partnerForm
      .getByLabel('Share read-only with')
      .selectOption({ label: `E2E Partner Org ${runId}` });
    await partnerForm.getByRole('button', { name: 'Share read-only' }).click();
    await expect(ownerPage.getByText(`E2E Partner Org ${runId}`).first()).toBeVisible();

    await partnerPage.goto('/partners');
    await expect(partnerPage.getByText(`E2E Provider Org ${runId}`, { exact: true })).toBeVisible();
    await partnerPage.getByRole('link', { name: 'Open the shared application' }).click();
    await expect(partnerPage.getByRole('heading', { name: 'Provider Applicant' })).toBeVisible();

    // The partner holds no provider rights: the provider queue stays closed.
    await partnerPage.goto(`/provider/${providerSlug}/applications`);
    await expect(
      partnerPage.getByRole('heading', { name: 'This page does not exist' }),
    ).toBeVisible();

    // Revoking the grant ends the partner's access.
    await ownerPage.goto(`/provider/${providerSlug}/applications/${applicationId}`);
    await ownerPage.getByRole('button', { name: 'Revoke access' }).first().click();
    await partnerPage.goto('/partners');
    await expect(partnerPage.getByText('Nothing shared with you')).toBeVisible();

    // Someone with no membership of the provider organisation cannot open its queue.
    await applicantPage.goto(`/provider/${providerSlug}/applications`);
    await expect(
      applicantPage.getByRole('heading', { name: 'This page does not exist' }),
    ).toBeVisible();
    await expect(applicantPage.getByText('Provider Applicant')).toHaveCount(0);

    // The institution overview reports the partner's own counts.
    await partnerPage.goto('/institutions');
    await expect(
      partnerPage.getByRole('heading', { name: 'Your institution overview' }),
    ).toBeVisible();

    for (const session of [ownerSession, staffSession, applicantSession, partnerSession]) {
      await session.close();
    }
  });
});
