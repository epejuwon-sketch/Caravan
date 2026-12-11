import { createHash, randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { hashPassword } from '@/modules/identity/password';
import { expect, test, type Page } from '@playwright/test';

/**
 * The A.E. integration boundary, driven through the real browser and the real API.
 *
 * What this proves: the console is closed to everyone but the platform owner, a
 * principal with a token is described as "configured, not yet verified" until a
 * real request succeeds, a genuine token makes the API answer, the kill switch
 * refuses traffic before authentication, and nothing is applied without a human
 * decision.
 *
 * What this cannot prove: that A.E. itself is connected. No A.E. deployment
 * exists in this environment, and CARAVAN must not claim otherwise.
 */
const databaseUrl = process.env.E2E_DATABASE_URL;
const PASSWORD = 'e2e-passphrase-2026';
const EMAIL_DOMAIN = '@e2e.test';

const runId = `int${Date.now().toString(36)}`;
const ownerEmail = `intowner.${runId}${EMAIL_DOMAIN}`;
const adminEmail = `intadmin.${runId}${EMAIL_DOMAIN}`;
const slug = `e2e-integration-${runId}`;

const prefix = randomBytes(6).toString('hex');
const secret = randomBytes(32).toString('base64url');
const token = `cvn_${prefix}_${secret}`;
const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');

const payload = { title: 'E2E proposed draft' };
const payloadHash = createHash('sha256')
  .update(JSON.stringify({ title: payload.title }), 'utf8')
  .digest('hex');

let client: Client;
let clientId: string;

async function cleanup(): Promise<void> {
  await client.query(`delete from integration_clients where slug = $1`, [slug]);
  await client.query(`delete from users where email like $1`, [`%${runId}${EMAIL_DOMAIN}`]);
  await client.query(
    `update integration_controls set kill_switch_engaged = false, engaged_at = null, reason = null where id = 'platform'`,
  );
}

async function signIn(page: Page, address: string): Promise<void> {
  // The suite signs in several times from one address; the sign-in bucket is shared.
  await client.query(`delete from rate_limit_buckets where key like 'auth.sign_in%'`);
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/account/);
}

function signedRequest(): { headers: Record<string, string> } {
  return {
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Caravan-Timestamp': new Date().toISOString(),
      'X-Caravan-Nonce': randomBytes(12).toString('hex'),
    },
  };
}

test.describe('A.E. integration boundary', () => {
  test.skip(!databaseUrl, 'Set E2E_DATABASE_URL to run the data-backed suite.');

  test.beforeAll(async () => {
    client = new Client({ connectionString: databaseUrl });
    await client.connect();
    await cleanup();

    const passwordHash = await hashPassword(PASSWORD);

    const owner = await client.query<{ id: string }>(
      `insert into users (email, display_name, password_hash, status, platform_role, email_verified_at)
       values ($1, 'Integration Owner', $2, 'active', 'owner', now()) returning id`,
      [ownerEmail, passwordHash],
    );
    const ownerId = owner.rows[0]?.id;

    await client.query(
      `insert into users (email, display_name, password_hash, status, platform_role, email_verified_at)
       values ($1, 'Integration Admin', $2, 'active', 'admin', now())`,
      [adminEmail, passwordHash],
    );

    const created = await client.query<{ id: string }>(
      `insert into integration_clients (slug, name, description, status, owner_user_id, scopes, created_by_user_id)
       values ($1, 'A.E. evaluation principal', 'Created by the browser suite.', 'active', $2, '{health:read}', $2)
       returning id`,
      [slug, ownerId],
    );
    clientId = created.rows[0]?.id as string;

    await client.query(
      `insert into integration_tokens (client_id, name, token_prefix, token_hash, scopes, expires_at, created_by_user_id)
       values ($1, 'e2e token', $2, $3, '{health:read}', now() + interval '30 days', $4)`,
      [clientId, prefix, tokenHash, ownerId],
    );

    await client.query<{ id: string }>(
      `insert into integration_proposed_actions
         (client_id, idempotency_key, capability, target_type, target_id, payload, payload_hash, justification, status, expires_at)
       values ($1, $2, 'opportunity.draft.create', 'none', null, $3, $4,
         'Create a draft for review. Nothing is published by proposing it.', 'pending', now() + interval '2 days')
       returning id`,
      [clientId, `e2e-${runId}`, JSON.stringify(payload), payloadHash],
    );
  });

  test.afterAll(async () => {
    if (!client) return;
    await cleanup();
    await client.end();
  });

  test('sends an anonymous visitor to sign in', async ({ page }) => {
    await page.goto('/admin/integrations');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fadmin%2Fintegrations/);
  });

  test('refuses an administrator who is not the platform owner', async ({ page }) => {
    await signIn(page, adminEmail);
    await page.goto('/admin/integrations');
    await expect(page.getByRole('heading', { name: 'You do not have access' })).toBeVisible();
    await expect(
      page.getByText('Integration management needs the platform owner role.'),
    ).toBeVisible();
  });

  test('describes a stored token as configured, never as connected', async ({ page }) => {
    await signIn(page, ownerEmail);
    await page.goto('/admin/integrations');

    await expect(page.getByRole('heading', { name: 'Integrations' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'A.E. evaluation principal' })).toBeVisible();
    await expect(page.getByText('Configured, not yet verified')).toBeVisible();
    await expect(page.getByText('No successful request yet')).toBeVisible();
    await expect(page.getByText(/Verified, read-only/)).toHaveCount(0);
    await expect(page.getByText('Released')).toBeVisible();
  });

  test('answers a real token and then reports the success it actually had', async ({
    page,
    request,
  }) => {
    const anonymous = await request.get('/api/v1/health');
    expect(anonymous.status()).toBe(401);
    const body = (await anonymous.json()) as { error?: { code?: string; requestId?: string } };
    expect(body.error?.code).toBe('unauthorized');
    expect(body.error?.requestId).toBeTruthy();

    const authorised = await request.get('/api/v1/health', signedRequest());
    expect(authorised.status()).toBe(200);
    const health = (await authorised.json()) as { status?: string; database?: string };
    expect(health.status).toBe('ok');
    expect(health.database).toBe('ok');

    await signIn(page, ownerEmail);
    await page.goto('/admin/integrations');
    await expect(page.getByText('Verified, read-only')).toBeVisible();
    await expect(page.getByText(/^Last success /)).toBeVisible();
  });

  test('shows the proposed change and the decision it needs', async ({ page }) => {
    await signIn(page, ownerEmail);
    await page.goto('/admin/integrations');

    const link = page.getByRole('link', { name: /opportunity\.draft\.create on a new draft/ });
    await expect(link).toBeVisible();
    await link.click();

    await expect(page.getByRole('heading', { level: 1 })).toContainText('opportunity.draft.create');
    await expect(page.getByText('E2E proposed draft')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve and apply' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Reject' })).toBeEnabled();
    await expect(page.getByText('A draft is never published by this action.')).toBeVisible();
  });

  test('refuses every request while the kill switch is engaged', async ({ page, request }) => {
    await signIn(page, ownerEmail);
    await page.goto('/admin/integrations');

    await page.getByLabel('Reason for engaging the switch').fill('e2e containment drill');
    await page.getByRole('button', { name: 'Engage kill switch' }).click();
    await expect(page.getByText('Engaged', { exact: true })).toBeVisible();
    await expect(
      page.getByText('The platform kill switch is engaged. Every integration request is refused.'),
    ).toBeVisible();

    const blocked = await request.get('/api/v1/health', signedRequest());
    expect(blocked.status()).toBe(503);
    const body = (await blocked.json()) as { error?: { code?: string } };
    expect(body.error?.code).toBe('integration_suspended');

    await page.getByLabel('Reason for releasing the switch').fill('e2e drill complete');
    await page.getByRole('button', { name: 'Release kill switch' }).click();
    await expect(page.getByText('Released', { exact: true })).toBeVisible();

    const allowed = await request.get('/api/v1/health', signedRequest());
    expect(allowed.status()).toBe(200);
  });
});
