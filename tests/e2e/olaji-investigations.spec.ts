import { Client } from 'pg';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * OLAJI milestone 7 end to end: correlation proposes a link, a person confirms
 * it, and the console reports deadlines from real clock rows.
 *
 * The assertions read the database after the click. A page that says
 * "confirmed" while the row still says "suggested" would fail here.
 *
 * Runs only when E2E_DATABASE_URL is set.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

let client: Client;
let runId = '';
/** Six-digit reference range owned by this run; the schema constrains OLAJI-######. */
let referenceBase = 0;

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

/**
 * Two cases whose findings name the same account, plus a clock on the first one
 * that is already past its acknowledgement deadline. Written directly because
 * the point of the test is the governance surface, not the intake pipeline that
 * milestone 5 already covers.
 */
async function seedCases(subjectUserId: string): Promise<{ left: string; right: string }> {
  let serial = referenceBase;
  const makeCase = async (suffix: string, severity: string, openedMinutesAgo: number) => {
    serial += 1;
    const reference = `OLAJI-${String(serial).padStart(6, '0')}`;
    const result = await client.query<{ id: string }>(
      `insert into security_cases (reference, title, status, severity, opened_at)
       values ($1, $2, 'investigating', $3, now() - ($4 || ' minutes')::interval)
       returning id`,
      [
        reference,
        `Investigation ${suffix} for the end-to-end run`,
        severity,
        String(openedMinutesAgo),
      ],
    );
    const id = result.rows[0]!.id;

    await client.query(
      `insert into risk_findings
         (finding_key, signal_type, level, severity, confidence, explanation,
          subject_user_id, case_id, policy_key, policy_version, evaluated_at)
       values ($1, 'repeated_failed_sign_in', $2, 4, 88,
               'Twelve failed sign-in attempts were recorded against one account inside ten minutes.',
               $3, $4, 'olaji.repeated_failed_sign_in', 1, now())`,
      [`e2e-inv:${runId}:${suffix}`, severity, subjectUserId, id],
    );

    return id;
  };

  const left = await makeCase('left', 'critical', 60);
  const right = await makeCase('right', 'high', 30);

  // A real clock row for the left case, already past acknowledgement.
  await client.query(
    `insert into security_case_sla_clocks
       (case_id, priority, policy_version, policy_key, started_at,
        acknowledge_due_at, assign_due_at, first_update_due_at,
        review_due_at, escalate_due_at, resolve_due_at, state)
     values ($1, 'urgent', 1, 'olaji.investigation.sla', now() - interval '60 minutes',
             now() - interval '30 minutes', now() + interval '1 hour',
             now() + interval '2 hours', now() + interval '4 hours',
             now() + interval '1 hour', now() + interval '8 hours', 'running')`,
    [left],
  );

  return { left, right };
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set; skipping OLAJI investigation tests');
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
  runId = Date.now().toString(36);
  referenceBase = ((Date.now() % 8000) + 1000) * 100;
});

test.afterAll(async () => {
  if (!client) return;
  const scope = `%${runId}${EMAIL_DOMAIN}`;
  // Children first. The cases this run created are identified by their serial
  // range, which is unique to the run.
  const caseScope = `OLAJI-${String(referenceBase).padStart(6, '0')}%`;
  const statements: [string, string | null][] = [
    [
      `delete from notifications where user_id in (select id from users where email like $1)`,
      scope,
    ],
    [
      `delete from security_case_sla_events where clock_id in (
         select id from security_case_sla_clocks where case_id in (
           select id from security_cases where reference like $1))`,
      caseScope,
    ],
    [
      `delete from security_case_escalations where case_id in (
         select id from security_cases where reference like $1)`,
      caseScope,
    ],
    [
      `delete from security_case_relationships where source_case_id in (
         select id from security_cases where reference like $1)`,
      caseScope,
    ],
    [
      `delete from security_case_sla_clocks where case_id in (
         select id from security_cases where reference like $1)`,
      caseScope,
    ],
    [
      `delete from security_case_activity where case_id in (
         select id from security_cases where reference like $1)`,
      caseScope,
    ],
    [
      `delete from risk_findings where case_id in (
         select id from security_cases where reference like $1)`,
      caseScope,
    ],
    [`delete from security_cases where reference like $1`, caseScope],
    [
      `delete from audit_events where actor_user_id in (select id from users where email like $1)`,
      scope,
    ],
    [`delete from sessions where user_id in (select id from users where email like $1)`, scope],
    [`delete from users where email like $1`, scope],
    [`delete from rate_limit_buckets`, null],
  ];
  for (const [statement, parameter] of statements) {
    await client.query(statement, parameter === null ? undefined : [parameter]);
  }
  await client.end();
});

test('a suggestion is proposed, then confirmed by a person, and the database agrees', async ({
  browser,
}) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const ownerAddress = `investigator.${runId}${EMAIL_DOMAIN}`;
  const owner = await register(browser, 'Investigation Owner', ownerAddress);
  await promoteToOwner(ownerAddress);

  const subjectAddress = `correlation.subject.${runId}${EMAIL_DOMAIN}`;
  const subject = await register(browser, 'Correlation Subject', subjectAddress);
  const subjectId = await promoteToOwner(subjectAddress);
  await subject.context.close();

  const { left, right } = await seedCases(subjectId);

  // The console loads and states plainly that nothing is estimated.
  await owner.page.goto('/admin/security/investigations');
  await expect(
    owner.page.getByRole('heading', { level: 1, name: 'Investigations', exact: true }),
  ).toBeVisible();
  await expect(owner.page.getByText(/nothing is estimated/i)).toBeVisible();

  // The left case is overdue on acknowledgement, and the page says so.
  await owner.page.goto(`/admin/security/cases/${left}`);
  const sla = owner.page.getByRole('region', { name: 'Investigation SLA' });
  await expect(sla).toBeVisible();
  await expect(sla.getByText(/late/).first()).toBeVisible();

  // Correlation runs from the case page and proposes the right-hand case.
  await owner.page.getByRole('button', { name: 'Look for related cases' }).click();
  await expect(owner.page.getByText(/candidate\(s\) examined|No candidates found/i)).toBeVisible();

  const suggestions = await client.query<{ id: string; status: string }>(
    `select id, status from security_case_relationships
      where source_case_id = $1 or related_case_id = $1`,
    [left],
  );
  expect(suggestions.rows.length).toBeGreaterThan(0);
  expect(suggestions.rows.every((row) => row.status === 'suggested')).toBe(true);

  // The dashboard shows the suggestion, and confirming it changes the row.
  await owner.page.goto('/admin/security/investigations');
  const suggestionCard = owner.page.getByTestId('suggested-relationship').first();
  await expect(suggestionCard).toBeVisible();
  await suggestionCard.getByRole('button', { name: 'Confirm relationship' }).click();
  // Confirming removes the card from the review queue: the page re-renders from
  // the stored row, and a confirmed link is no longer a suggestion.
  await expect(owner.page.getByTestId('suggested-relationship')).toHaveCount(0);

  const confirmed = await client.query<{ status: string; confirmed_by_user_id: string | null }>(
    `select status, confirmed_by_user_id from security_case_relationships
      where source_case_id = $1 or related_case_id = $1`,
    [left],
  );
  expect(confirmed.rows.every((row) => row.status === 'confirmed')).toBe(true);
  expect(confirmed.rows.every((row) => row.confirmed_by_user_id !== null)).toBe(true);

  // The other case shows the link from its own side.
  await owner.page.goto(`/admin/security/cases/${right}`);
  await expect(owner.page.getByTestId('case-relationship').first()).toBeVisible();

  await owner.context.close();
});

test('a member without the security permission is told so, and sees nothing', async ({
  browser,
}) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const memberAddress = `plain.member.${runId}${EMAIL_DOMAIN}`;
  const member = await register(browser, 'Plain Member', memberAddress);

  await member.page.goto('/admin/security/investigations');
  await expect(member.page.getByText('You do not have access')).toBeVisible();
  await expect(member.page.getByText(/limited to platform security staff/i)).toBeVisible();

  await member.context.close();
});

test('the dashboard does not overflow a phone-width screen', async ({ browser }) => {
  test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

  const ownerAddress = `mobile.owner.${runId}${EMAIL_DOMAIN}`;
  const owner = await register(browser, 'Mobile Owner', ownerAddress);
  await promoteToOwner(ownerAddress);

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await signIn(page, ownerAddress);

  await page.goto('/admin/security/investigations');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Investigations', exact: true }),
  ).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);

  await context.close();
  await owner.context.close();
});

async function signIn(page: Page, address: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/account/);
}
