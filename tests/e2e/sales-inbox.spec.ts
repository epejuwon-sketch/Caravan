import { Client } from 'pg';
import { expect, test, type Browser, type Page } from '@playwright/test';

/**
 * The sales inbox against real records.
 *
 * What this proves: a member of the public can submit the Contact Sales form and
 * sees an honest confirmation; an ordinary signed-in user cannot open the inbox;
 * staff can open it, read the enquiry, assign it, move its status and add a note;
 * and the history records each of those moves.
 *
 * Run with: npm run test:e2e   (requires E2E_DATABASE_URL)
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

const runId = `sales${Date.now().toString(36)}`;
const senderEmail = `sender.${runId}${EMAIL_DOMAIN}`;
const memberEmail = `member.${runId}${EMAIL_DOMAIN}`;
const staffEmail = `staff.${runId}${EMAIL_DOMAIN}`;

let client: Client;

async function cleanup(): Promise<void> {
  const ids = await client.query<{ id: string }>(
    `select id from sales_enquiries where email = $1`,
    [senderEmail],
  );
  for (const row of ids.rows) {
    await client.query(`delete from sales_enquiry_events where enquiry_id = $1`, [row.id]);
    await client.query(`delete from sales_enquiry_notes where enquiry_id = $1`, [row.id]);
    await client.query(`delete from notifications where entity_id = $1`, [row.id]);
    await client.query(`delete from audit_events where entity_id = $1`, [row.id]);
    await client.query(`delete from sales_enquiries where id = $1`, [row.id]);
  }
  await client.query(`delete from users where email like $1`, [`%${runId}${EMAIL_DOMAIN}`]);
  await client.query(`delete from rate_limit_buckets where key like 'sales.enquiry%'`);
}

async function register(page: Page, name: string, address: string): Promise<void> {
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/account/);
}

async function newSession(browser: Browser): Promise<{ page: Page; close: () => Promise<void> }> {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { page, close: () => context.close() };
}

test.skip(!databaseUrl, 'E2E_DATABASE_URL is not set');

test.beforeAll(async () => {
  client = new Client({ connectionString: databaseUrl });
  await client.connect();
  // A previous run may have spent the registration allowance for this address.
  await client.query(`delete from rate_limit_buckets where key like 'auth.register%'`);
  await client.query(`delete from rate_limit_buckets where key like 'auth.sign_in%'`);
});

test.afterAll(async () => {
  await cleanup();
  await client.end();
});

test('a public enquiry reaches the inbox and moves through the lifecycle', async ({ browser }) => {
  const sender = await newSession(browser);
  const member = await newSession(browser);
  const staff = await newSession(browser);

  // The public form: no account, no session.
  await sender.page.goto('/pricing#contact-sales');
  await sender.page.getByLabel('Your name').fill('E2E Sender');
  await sender.page.getByLabel('Work email').fill(senderEmail);
  await sender.page.getByLabel('Organisation', { exact: true }).fill('Sender Health');
  await sender.page.getByLabel('Country code').fill('NG');
  await sender.page.getByLabel('Seats needed').fill('8');
  await sender.page
    .getByLabel('What do you need?')
    .fill('We need a shared workspace for three hospital sites.');
  await sender.page.getByRole('button', { name: 'Send enquiry' }).click();
  await expect(sender.page.getByText('Thank you. Your enquiry is recorded.')).toBeVisible();

  // An ordinary member cannot open the inbox.
  await register(member.page, 'Ordinary Member', memberEmail);
  const refused = await member.page.goto('/admin/billing/enquiries');
  expect(refused?.status()).toBe(200);
  await expect(member.page.getByText('You do not have access')).toBeVisible();

  // Staff can.
  await register(staff.page, 'Sales Staff', staffEmail);
  await client.query(`update users set platform_role = 'owner' where email = $1`, [staffEmail]);

  await staff.page.goto('/admin/billing/enquiries');
  await expect(
    staff.page.getByRole('heading', { name: 'Sales enquiries', level: 1 }),
  ).toBeVisible();
  await staff.page.getByRole('link', { name: 'E2E Sender' }).click();

  await expect(staff.page.getByRole('heading', { name: 'E2E Sender', level: 1 })).toBeVisible();
  await expect(staff.page.getByText('Sender Health')).toBeVisible();
  await expect(
    staff.page.getByText('We need a shared workspace for three hospital sites.'),
  ).toBeVisible();

  // Assign to self.
  await staff.page.getByRole('combobox', { name: 'Owner' }).selectOption({ label: 'Sales Staff' });
  await staff.page.getByRole('button', { name: 'Save owner' }).click();
  await expect(staff.page.getByText('Assigned to Sales Staff.')).toBeVisible();

  // Move the status.
  await staff.page.getByRole('combobox', { name: 'Move to' }).selectOption('reviewing');
  await staff.page.getByRole('button', { name: 'Update status' }).click();
  await expect(staff.page.getByText('Moved from New to Reviewing.')).toBeVisible();

  // Add a note.
  await staff.page
    .getByRole('textbox', { name: 'Internal note' })
    .fill('Called on Tuesday; wants a quote for eight seats.');
  await staff.page.getByRole('button', { name: 'Add note' }).click();
  await expect(
    staff.page.getByText('Called on Tuesday; wants a quote for eight seats.'),
  ).toBeVisible();

  // The history shows every move, append-only. Exact matches avoid the
  // confirmation notices above, which use the same words.
  const history = staff.page.getByRole('region', { name: 'History' });
  await expect(history.getByText('status changed', { exact: true })).toBeVisible();
  await expect(history.getByText('note added', { exact: true })).toBeVisible();
  await expect(history.getByText('assigned', { exact: true })).toBeVisible();

  // The list reflects the new status.
  await staff.page.goto('/admin/billing/enquiries?status=reviewing');
  await expect(staff.page.getByRole('link', { name: 'E2E Sender' })).toBeVisible();
  await expect(staff.page.getByText(senderEmail)).toBeVisible();

  await sender.close();
  await member.close();
  await staff.close();
});
