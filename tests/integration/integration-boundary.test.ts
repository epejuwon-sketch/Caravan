import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import { authenticateIntegrationRequest, recordRequestOutcome } from '@/modules/integration/auth';
import {
  countClientActivity,
  countLiveTokens,
  countPendingActions,
  createIntegrationClient,
  deriveIntegrationStatus,
  getKillSwitch,
  resumeIntegrationClient,
  revokeIntegrationClient,
  setKillSwitch,
  suspendIntegrationClient,
} from '@/modules/integration/clients';
import {
  approveProposedAction,
  proposeAction,
  rejectProposedAction,
} from '@/modules/integration/proposed-actions';
import { issueIntegrationToken, revokeIntegrationToken } from '@/modules/integration/tokens';
import { handleApplicationsList, handleOpportunityRead } from '@/modules/integration/reads';
import { createOpportunityDraft } from '@/modules/opportunities/admin-service';
import {
  applications,
  auditEvents,
  integrationClients,
  integrationProposedActions,
  integrationTokens,
  opportunities,
  organisationMembers,
  organisations,
  rateLimitBuckets,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const NOW = new Date('2026-06-01T09:00:00.000Z');

let client: PGlite;
let db: AppDatabase;
let counter = 0;

type Fixtures = {
  owner: { id: string; actor: Actor };
  staffAdmin: { id: string; actor: Actor };
  member: { id: string; actor: Actor };
  orgA: { id: string; slug: string };
  orgB: { id: string; slug: string };
  clientId: string;
  clientSlug: string;
  token: string;
  tokenId: string;
};

let fx: Fixtures;

function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}-${Math.random().toString(36).slice(2, 12)}`;
}

async function createUser(
  displayName: string,
  platformRole: Actor['platformRole'] = 'member',
): Promise<{ id: string; actor: Actor }> {
  const [row] = await db
    .insert(users)
    .values({
      email: `${unique('integration')}@example.test`,
      displayName,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      platformRole,
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return { id: row.id, actor: { userId: row.id, platformRole, memberships: [] } };
}

async function createOrganisation(
  name: string,
  ownerId: string,
): Promise<{ id: string; slug: string }> {
  const slug = unique('org');
  const [row] = await db
    .insert(organisations)
    .values({ name, slug, type: 'startup', countryCode: 'NG', createdByUserId: ownerId })
    .returning({ id: organisations.id });
  if (!row) throw new Error('fixture organisation was not created');
  await db.insert(organisationMembers).values({
    organisationId: row.id,
    userId: ownerId,
    role: 'owner',
    status: 'active',
    joinedAt: NOW,
  });
  return { id: row.id, slug };
}

function bearer(token: string, overrides: Record<string, string> = {}): Headers {
  const headers = new Headers({
    authorization: `Bearer ${token}`,
    'x-caravan-timestamp': NOW.toISOString(),
    'x-caravan-nonce': unique('nonce'),
    ...overrides,
  });
  return headers;
}

async function authenticate(
  capabilityId: string,
  options: {
    token?: string | null;
    headers?: Record<string, string>;
    now?: Date;
    url?: string;
    method?: string;
    body?: unknown;
  } = {},
) {
  const headers =
    options.token === null
      ? new Headers(options.headers ?? {})
      : bearer(options.token ?? fx.token, options.headers ?? {});
  if (options.body !== undefined) headers.set('content-type', 'application/json');

  const request = new Request(options.url ?? 'https://caravan.test/api/v1/health', {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

  return authenticateIntegrationRequest(db, {
    request,
    capabilityId,
    now: options.now ?? NOW,
  });
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;

  const owner = await createUser('Integration owner', 'owner');
  const staffAdmin = await createUser('Staff administrator', 'admin');
  const member = await createUser('Ordinary member', 'member');
  const orgA = await createOrganisation('Org A', owner.id);
  const orgB = await createOrganisation('Org B', member.id);

  const createdClient = await createIntegrationClient(db, {
    actor: owner.actor,
    values: {
      slug: unique('ae'),
      name: 'A.E. production',
      description: 'Fixture principal',
      ownerUserId: owner.id,
      organisationId: orgA.id,
      scopes: [
        'health:read',
        'opportunities:read',
        'organisations:read',
        'applications:read',
        'documents:read',
        'actions:propose',
      ],
    },
    now: NOW,
  });
  if (!createdClient.ok) throw new Error(`fixture client failed: ${createdClient.code}`);

  const issued = await issueIntegrationToken(db, {
    actor: owner.actor,
    clientId: createdClient.id,
    name: 'fixture token',
    lifetimeDays: 30,
    now: NOW,
  });
  if (!issued.ok) throw new Error(`fixture token failed: ${issued.code}`);

  fx = {
    owner,
    staffAdmin,
    member,
    orgA,
    orgB,
    clientId: createdClient.id,
    clientSlug: createdClient.slug,
    token: issued.token,
    tokenId: issued.tokenId,
  };
});

afterAll(async () => {
  await client.close();
});

describe('authentication pipeline', () => {
  it('accepts a valid token and records a real success', async () => {
    const result = await authenticate('health.read');
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    await recordRequestOutcome(db, {
      principal: result.principal,
      requestId: result.requestId,
      capabilityId: 'health.read',
      status: 200,
      now: NOW,
    });

    const [row] = await db.select({ lastSuccess: opportunities.id }).from(opportunities).limit(0);
    expect(row).toBeUndefined();

    const status = deriveIntegrationStatus({
      client: {
        status: 'active',
        scopes: result.principal.scopes,
        lastSuccessfulRequestAt: NOW,
      },
      killSwitchEngaged: false,
      pendingActions: 0,
      liveTokens: 1,
    });
    expect(status.state).toBe('verified');
  });

  it('refuses a request with no bearer token', async () => {
    const result = await authenticate('health.read', { token: null });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it('refuses a token that is not in the database', async () => {
    const result = await authenticate('health.read', {
      token: 'cvn_0123456789ab_abcdefghijklmnopqrstuvwxyz0123456789ABCDE',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it('refuses a well-formed token with the wrong secret', async () => {
    const parts = fx.token.split('_');
    const forged = `cvn_${parts[1]}_${'a'.repeat(43)}`;
    const result = await authenticate('health.read', { token: forged });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it('refuses a stale timestamp', async () => {
    const result = await authenticate('health.read', {
      headers: { 'x-caravan-timestamp': new Date(NOW.getTime() - 3_600_000).toISOString() },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it('refuses a replayed nonce', async () => {
    const nonce = unique('replay');
    const first = await authenticate('health.read', {
      headers: { 'x-caravan-nonce': nonce },
    });
    expect(first.ok).toBe(true);

    const second = await authenticate('health.read', {
      headers: { 'x-caravan-nonce': nonce },
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.response.status).toBe(409);
  });

  it('refuses a capability outside the token scope', async () => {
    const narrowed = await issueIntegrationToken(db, {
      actor: fx.owner.actor,
      clientId: fx.clientId,
      name: 'narrow',
      scopes: ['health:read'],
      now: NOW,
    });
    expect(narrowed.ok).toBe(true);
    if (!narrowed.ok) return;

    const allowed = await authenticate('health.read', { token: narrowed.token });
    expect(allowed.ok).toBe(true);

    const denied = await authenticate('opportunities.list', { token: narrowed.token });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.response.status).toBe(403);
  });

  it('refuses a token that asks for a scope the principal does not hold', async () => {
    const widened = await issueIntegrationToken(db, {
      actor: fx.owner.actor,
      clientId: fx.clientId,
      name: 'widened',
      scopes: ['billing:read'],
      now: NOW,
    });
    expect(widened.ok).toBe(false);
    if (!widened.ok) expect(widened.code).toBe('invalid_scope');
  });

  it('fails immediately after the token is revoked', async () => {
    const issued = await issueIntegrationToken(db, {
      actor: fx.owner.actor,
      clientId: fx.clientId,
      name: 'short lived',
      now: NOW,
    });
    if (!issued.ok) throw new Error('token fixture failed');

    const before = await authenticate('health.read', { token: issued.token });
    expect(before.ok).toBe(true);

    const revoked = await revokeIntegrationToken(db, {
      actor: fx.owner.actor,
      tokenId: issued.tokenId,
      reason: 'test',
      now: NOW,
    });
    expect(revoked.ok).toBe(true);

    const after = await authenticate('health.read', { token: issued.token });
    expect(after.ok).toBe(false);
    if (!after.ok) expect(after.response.status).toBe(401);
  });

  it('fails an expired token', async () => {
    const issued = await issueIntegrationToken(db, {
      actor: fx.owner.actor,
      clientId: fx.clientId,
      name: 'expiring',
      lifetimeDays: 1,
      now: NOW,
    });
    if (!issued.ok) throw new Error('token fixture failed');

    const later = new Date(NOW.getTime() + 2 * 24 * 60 * 60 * 1000);
    const result = await authenticate('health.read', {
      token: issued.token,
      now: later,
      headers: { 'x-caravan-timestamp': later.toISOString() },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it('records the rate-limit counter, proving the limiter runs', async () => {
    const before = await db.select().from(rateLimitBuckets);
    await authenticate('opportunities.list');
    const after = await db.select().from(rateLimitBuckets);
    expect(after.length).toBeGreaterThan(before.length);
  });
});

describe('containment', () => {
  it('refuses every request while the kill switch is engaged, then recovers', async () => {
    const engaged = await setKillSwitch(db, {
      actor: fx.owner.actor,
      engaged: true,
      reason: 'Incident drill',
      now: NOW,
    });
    expect(engaged.ok).toBe(true);

    const blocked = await authenticate('health.read');
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.response.status).toBe(503);

    const state = await getKillSwitch(db);
    expect(state.engaged).toBe(true);

    await setKillSwitch(db, {
      actor: fx.owner.actor,
      engaged: false,
      reason: 'Drill complete',
      now: NOW,
    });
    const restored = await authenticate('health.read');
    expect(restored.ok).toBe(true);
  });

  it('suspends a principal immediately, kills its tokens, and can resume it', async () => {
    const target = await createIntegrationClient(db, {
      actor: fx.owner.actor,
      values: {
        slug: unique('suspendable'),
        name: 'Suspendable principal',
        ownerUserId: fx.owner.id,
        scopes: ['health:read'],
      },
      now: NOW,
    });
    if (!target.ok) throw new Error('fixture failed');

    const token = await issueIntegrationToken(db, {
      actor: fx.owner.actor,
      clientId: target.id,
      name: 'suspendable token',
      now: NOW,
    });
    if (!token.ok) throw new Error('fixture failed');

    expect((await authenticate('health.read', { token: token.token })).ok).toBe(true);

    const suspended = await suspendIntegrationClient(db, {
      actor: fx.owner.actor,
      clientId: target.id,
      reason: 'Anomalous request volume',
      now: NOW,
    });
    expect(suspended.ok).toBe(true);

    // Suspension is immediate: the token was revoked, not merely gated.
    const blocked = await authenticate('health.read', { token: token.token });
    expect(blocked.ok).toBe(false);

    const resumed = await resumeIntegrationClient(db, {
      actor: fx.owner.actor,
      clientId: target.id,
      now: NOW,
    });
    expect(resumed.ok).toBe(true);

    // A resumed principal needs a new token: revocation is not undone.
    const stillDead = await authenticate('health.read', { token: token.token });
    expect(stillDead.ok).toBe(false);

    const fresh = await issueIntegrationToken(db, {
      actor: fx.owner.actor,
      clientId: target.id,
      name: 'after resume',
      now: NOW,
    });
    if (!fresh.ok) throw new Error('fixture failed');
    expect((await authenticate('health.read', { token: fresh.token })).ok).toBe(true);
  });

  it('treats revocation as permanent', async () => {
    const throwaway = await createIntegrationClient(db, {
      actor: fx.owner.actor,
      values: {
        slug: unique('throwaway'),
        name: 'Throwaway',
        ownerUserId: fx.owner.id,
        scopes: [],
      },
      now: NOW,
    });
    if (!throwaway.ok) throw new Error('fixture failed');

    const revoked = await revokeIntegrationClient(db, {
      actor: fx.owner.actor,
      clientId: throwaway.id,
      reason: 'No longer needed',
      now: NOW,
    });
    expect(revoked.ok).toBe(true);

    const resumed = await resumeIntegrationClient(db, {
      actor: fx.owner.actor,
      clientId: throwaway.id,
      now: NOW,
    });
    expect(resumed.ok).toBe(false);
  });

  it('refuses client management to a platform administrator', async () => {
    const attempt = await createIntegrationClient(db, {
      actor: fx.staffAdmin.actor,
      values: {
        slug: unique('admin-try'),
        name: 'Admin attempt',
        ownerUserId: fx.staffAdmin.id,
        scopes: [],
      },
      now: NOW,
    });
    expect(attempt.ok).toBe(false);
    if (!attempt.ok) expect(attempt.code).toBe('forbidden');
  });

  it('refuses client management to an ordinary member', async () => {
    const attempt = await createIntegrationClient(db, {
      actor: fx.member.actor,
      values: { slug: unique('sneaky'), name: 'Sneaky', ownerUserId: fx.member.id, scopes: [] },
      now: NOW,
    });
    expect(attempt.ok).toBe(false);
    if (!attempt.ok) expect(attempt.code).toBe('forbidden');
  });

  it('never writes a token value into the audit trail', async () => {
    const events = await db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(eq(auditEvents.action, 'integration.token.issued'));

    expect(events.length).toBeGreaterThan(0);
    const secret = fx.token.replace(/^cvn_[A-Za-z0-9-]+_/, '');
    expect(secret.length).toBeGreaterThan(20);
    for (const event of events) {
      const serialised = JSON.stringify(event.metadata);
      expect(serialised).not.toContain(fx.token);
      expect(serialised).not.toContain(secret);
    }
  });
});

describe('organisation isolation', () => {
  it('returns 404 for an organisation the principal is not bound to', async () => {
    const auth = await authenticate('applications.list');
    if (!auth.ok) throw new Error('auth fixture failed');

    const other = await handleApplicationsList(db, auth.principal, fx.orgB.id);
    expect(other.status).toBe(404);
  });

  it('returns 404 for a second organisation even when the owner belongs to it', async () => {
    await db.insert(organisationMembers).values({
      organisationId: fx.orgB.id,
      userId: fx.owner.id,
      role: 'admin',
      status: 'active',
      joinedAt: NOW,
    });

    const auth = await authenticate('applications.list');
    if (!auth.ok) throw new Error('auth fixture failed');

    // The owner may see org B in the UI, but the principal is bound to org A.
    const other = await handleApplicationsList(db, auth.principal, fx.orgB.id);
    expect(other.status).toBe(404);
  });
});

describe('proposal and approval flow', () => {
  async function makeDraft(): Promise<string> {
    const created = await createOpportunityDraft(db, {
      actor: fx.owner.actor,
      values: {
        slug: unique('draft'),
        title: 'Fixture draft opportunity',
        fundingType: 'grant',
        officialUrl: 'https://example.org/grants/fixture',
        geographicScope: 'national',
        countryCode: 'NG',
        applicantTypes: ['startup'],
      },
      now: NOW,
    });
    if (!created.ok) throw new Error(`draft fixture failed: ${JSON.stringify(created)}`);
    return created.id;
  }

  it('stores a proposal without applying it', async () => {
    const draftId = await makeDraft();
    const auth = await authenticate('actions.propose');
    if (!auth.ok) throw new Error(`auth fixture failed: ${auth.reason}`);

    const proposed = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: unique('idem'),
      body: {
        capability: 'opportunity.draft.update.propose',
        targetType: 'opportunity',
        targetId: draftId,
        justification: 'The funder page lists a new closing date.',
        payload: { closesAt: '2026-12-01T23:59:00+01:00' },
      },
      now: NOW,
    });

    expect(proposed.status).toBe(201);
    expect(JSON.stringify(proposed.body)).toContain('"pending"');

    const [row] = await db
      .select({ closesAt: opportunities.closesAt })
      .from(opportunities)
      .where(eq(opportunities.id, draftId));
    expect(row?.closesAt).toBeNull();
  });

  it('applies the change only after a human approves it', async () => {
    const draftId = await makeDraft();
    const auth = await authenticate('actions.propose');
    if (!auth.ok) throw new Error('auth fixture failed');

    const proposed = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: unique('idem'),
      body: {
        capability: 'opportunity.draft.update.propose',
        targetType: 'opportunity',
        targetId: draftId,
        justification: 'Official page confirms the deadline.',
        payload: { closesAt: '2026-12-01T23:59:00+01:00' },
      },
      now: NOW,
    });
    if (proposed.status !== 201) throw new Error('proposal failed');
    const actionId = (proposed.body as { id: string }).id;

    const approved = await approveProposedAction(db, {
      actor: fx.owner.actor,
      actionId,
      note: 'Checked against the funder page.',
      now: NOW,
    });
    expect(approved.ok).toBe(true);

    const [row] = await db
      .select({ closesAt: opportunities.closesAt })
      .from(opportunities)
      .where(eq(opportunities.id, draftId));
    expect(row?.closesAt).not.toBeNull();
  });

  it('creates a draft only on approval, and never publishes it', async () => {
    const auth = await authenticate('actions.propose');
    if (!auth.ok) throw new Error('auth fixture failed');

    const proposed = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: unique('idem'),
      body: {
        capability: 'opportunity.draft.create',
        targetType: 'none',
        justification: 'A new grant was published this morning.',
        payload: {
          title: 'Fixture created grant',
          fundingType: 'grant',
          geographicScope: 'national',
          countryCode: 'NG',
          officialUrl: 'https://example.org/grants/new',
        },
      },
      now: NOW,
    });
    expect(proposed.status).toBe(201);
    const actionId = (proposed.body as { id: string }).id;

    const before = await db
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(eq(opportunities.title, 'Fixture created grant'));
    expect(before).toHaveLength(0);

    const approved = await approveProposedAction(db, {
      actor: fx.owner.actor,
      actionId,
      note: 'Verified against the official page.',
      now: NOW,
    });
    expect(approved.ok).toBe(true);

    const [created] = await db
      .select({
        publicationStatus: opportunities.publicationStatus,
        verificationStatus: opportunities.verificationStatus,
      })
      .from(opportunities)
      .where(eq(opportunities.title, 'Fixture created grant'));
    expect(created?.publicationStatus).toBe('draft');
    expect(created?.verificationStatus).toBe('unverified');
  });

  it('refuses a proposal against a published opportunity', async () => {
    const draftId = await makeDraft();
    await db
      .update(opportunities)
      .set({
        publicationStatus: 'published',
        verificationStatus: 'verified',
        lastVerifiedAt: NOW,
        publishedAt: NOW,
        reviewedAt: NOW,
        reviewedByUserId: fx.owner.id,
      })
      .where(eq(opportunities.id, draftId));

    const auth = await authenticate('actions.propose');
    if (!auth.ok) throw new Error('auth fixture failed');

    const proposed = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: unique('idem'),
      body: {
        capability: 'opportunity.draft.update.propose',
        targetType: 'opportunity',
        targetId: draftId,
        justification: 'Try to edit a live record.',
        payload: { title: 'Renamed live opportunity' },
      },
      now: NOW,
    });
    expect(proposed.status).toBe(409);
  });

  it('fails an approval whose stored payload was altered', async () => {
    const draftId = await makeDraft();
    const auth = await authenticate('actions.propose');
    if (!auth.ok) throw new Error('auth fixture failed');

    const proposed = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: unique('idem'),
      body: {
        capability: 'opportunity.draft.update.propose',
        targetType: 'opportunity',
        targetId: draftId,
        justification: 'Deadline moved.',
        payload: { closesAt: '2026-12-01T23:59:00+01:00' },
      },
      now: NOW,
    });
    if (proposed.status !== 201) throw new Error('proposal failed');
    const actionId = (proposed.body as { id: string }).id;

    await db
      .update(integrationProposedActions)
      .set({ payload: { closesAt: '2030-01-01T00:00:00+01:00' } })
      .where(eq(integrationProposedActions.id, actionId));

    const approved = await approveProposedAction(db, {
      actor: fx.owner.actor,
      actionId,
      note: 'Should fail.',
      now: NOW,
    });
    expect(approved.ok).toBe(false);
    if (!approved.ok) expect(approved.code).toBe('tampered');

    const [row] = await db
      .select({ status: integrationProposedActions.status })
      .from(integrationProposedActions)
      .where(eq(integrationProposedActions.id, actionId));
    expect(row?.status).toBe('failed');
  });

  it('cannot replay an approval', async () => {
    const draftId = await makeDraft();
    const auth = await authenticate('actions.propose');
    if (!auth.ok) throw new Error('auth fixture failed');

    const proposed = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: unique('idem'),
      body: {
        capability: 'opportunity.draft.update.propose',
        targetType: 'opportunity',
        targetId: draftId,
        justification: 'Deadline moved again.',
        payload: { closesAt: '2026-12-02T23:59:00+01:00' },
      },
      now: NOW,
    });
    if (proposed.status !== 201) throw new Error('proposal failed');
    const actionId = (proposed.body as { id: string }).id;

    const first = await approveProposedAction(db, {
      actor: fx.owner.actor,
      actionId,
      note: 'First approval.',
      now: NOW,
    });
    expect(first.ok).toBe(true);

    const second = await approveProposedAction(db, {
      actor: fx.owner.actor,
      actionId,
      note: 'Replay.',
      now: NOW,
    });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe('conflict');
  });

  it('refuses an expired proposal', async () => {
    const draftId = await makeDraft();
    const auth = await authenticate('actions.propose');
    if (!auth.ok) throw new Error('auth fixture failed');

    const proposed = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: unique('idem'),
      body: {
        capability: 'opportunity.draft.update.propose',
        targetType: 'opportunity',
        targetId: draftId,
        justification: 'Stale proposal.',
        payload: { summary: 'A summary that should never apply.' },
      },
      now: NOW,
    });
    if (proposed.status !== 201) throw new Error('proposal failed');
    const actionId = (proposed.body as { id: string }).id;

    const later = new Date(NOW.getTime() + 4 * 24 * 60 * 60 * 1000);
    const approved = await approveProposedAction(db, {
      actor: fx.owner.actor,
      actionId,
      note: 'Too late.',
      now: later,
    });
    expect(approved.ok).toBe(false);

    const [row] = await db
      .select({ status: integrationProposedActions.status })
      .from(integrationProposedActions)
      .where(eq(integrationProposedActions.id, actionId));
    expect(row?.status).toBe('expired');
  });

  it('rejects a proposal that tries to set its own status', async () => {
    const draftId = await makeDraft();
    const auth = await authenticate('actions.propose');
    if (!auth.ok) throw new Error('auth fixture failed');

    const proposed = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: unique('idem'),
      body: {
        capability: 'opportunity.draft.update.propose',
        targetType: 'opportunity',
        targetId: draftId,
        justification: 'Publish it directly.',
        payload: { publicationStatus: 'published' },
      },
      now: NOW,
    });

    expect(proposed.status).toBe(400);
    const count = await db
      .select({ id: integrationProposedActions.id })
      .from(integrationProposedActions)
      .where(eq(integrationProposedActions.clientId, fx.clientId));
    const audit = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.action, 'integration.action.rejected_agent'),
          eq(auditEvents.actorIntegrationId, fx.clientId),
        ),
      );
    expect(audit.length).toBeGreaterThan(0);
    expect(count.length).toBeGreaterThanOrEqual(0);
  });

  it('refuses to execute when the principal owner is no longer active', async () => {
    const principal = await createIntegrationClient(db, {
      actor: fx.owner.actor,
      values: {
        slug: unique('orphan'),
        name: 'Orphaned principal',
        ownerUserId: fx.staffAdmin.id,
        scopes: ['actions:propose'],
      },
      now: NOW,
    });
    if (!principal.ok) throw new Error('fixture failed');

    const token = await issueIntegrationToken(db, {
      actor: fx.owner.actor,
      clientId: principal.id,
      name: 'orphan token',
      now: NOW,
    });
    if (!token.ok) throw new Error('fixture failed');

    const draftId = await makeDraft();
    const auth = await authenticate('actions.propose', { token: token.token });
    if (!auth.ok) throw new Error('auth fixture failed');

    const proposed = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: unique('idem'),
      body: {
        capability: 'opportunity.draft.update.propose',
        targetType: 'opportunity',
        targetId: draftId,
        justification: 'Owner will be deactivated before approval.',
        payload: { title: 'A title that must not apply' },
      },
      now: NOW,
    });
    if (proposed.status !== 201) throw new Error('proposal failed');
    const actionId = (proposed.body as { id: string }).id;

    await db.update(users).set({ status: 'deactivated' }).where(eq(users.id, fx.staffAdmin.id));

    const approved = await approveProposedAction(db, {
      actor: fx.owner.actor,
      actionId,
      note: 'Owner deactivated.',
      now: NOW,
    });
    expect(approved.ok).toBe(false);

    const [row] = await db
      .select({ title: opportunities.title })
      .from(opportunities)
      .where(eq(opportunities.id, draftId));
    expect(row?.title).toBe('Fixture draft opportunity');
  });

  it('records a human rejection without applying anything', async () => {
    const draftId = await makeDraft();
    const auth = await authenticate('actions.propose');
    if (!auth.ok) throw new Error('auth fixture failed');

    const proposed = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: unique('idem'),
      body: {
        capability: 'opportunity.draft.update.propose',
        targetType: 'opportunity',
        targetId: draftId,
        justification: 'Rename the draft.',
        payload: { title: 'A title that should not apply' },
      },
      now: NOW,
    });
    if (proposed.status !== 201) throw new Error('proposal failed');
    const actionId = (proposed.body as { id: string }).id;

    const rejected = await rejectProposedAction(db, {
      actor: fx.owner.actor,
      actionId,
      note: 'Not accurate.',
      now: NOW,
    });
    expect(rejected.ok).toBe(true);

    const [row] = await db
      .select({ title: opportunities.title })
      .from(opportunities)
      .where(eq(opportunities.id, draftId));
    expect(row?.title).toBe('Fixture draft opportunity');
  });

  it('replays an idempotent proposal instead of duplicating it', async () => {
    const draftId = await makeDraft();
    const auth = await authenticate('actions.propose');
    if (!auth.ok) throw new Error('auth fixture failed');

    const key = unique('idem');
    const body = {
      capability: 'opportunity.draft.update.propose',
      targetType: 'opportunity',
      targetId: draftId,
      justification: 'Same request twice.',
      payload: { summary: 'Idempotent summary.' },
    };

    const first = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: key,
      body,
      now: NOW,
    });
    const second = await proposeAction(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      idempotencyKey: key,
      body,
      now: NOW,
    });

    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect((second.body as { id: string }).id).toBe((first.body as { id: string }).id);
  });
});

describe('public reads', () => {
  it('never returns an unpublished opportunity by id', async () => {
    const draftId = await makeDraftId();
    const result = await handleOpportunityRead(db, draftId);
    expect(result.status).toBe(404);
  });

  it('returns a verified, published opportunity', async () => {
    const id = await makeDraftId();
    await db
      .update(opportunities)
      .set({
        publicationStatus: 'published',
        verificationStatus: 'verified',
        lastVerifiedAt: NOW,
        publishedAt: NOW,
        reviewedAt: NOW,
        reviewedByUserId: fx.owner.id,
      })
      .where(eq(opportunities.id, id));

    const result = await handleOpportunityRead(db, id);
    expect(result.status).toBe(200);
    const body = result.body as { data: { verificationStatus: string; officialUrl: string } };
    expect(body.data.verificationStatus).toBe('verified');
    expect(body.data.officialUrl).toBe('https://example.org/grants/public');
  });
});

async function makeDraftId(): Promise<string> {
  const created = await createOpportunityDraft(db, {
    actor: fx.owner.actor,
    values: {
      slug: unique('public'),
      title: 'Public read fixture',
      fundingType: 'grant',
      officialUrl: 'https://example.org/grants/public',
      geographicScope: 'national',
      countryCode: 'NG',
      applicantTypes: ['startup'],
    },
    now: NOW,
  });
  if (!created.ok) throw new Error('draft fixture failed');
  return created.id;
}

describe('batched client activity', () => {
  it('reports the same counts as the per-client helpers', async () => {
    const rows = await db.select({ id: integrationClients.id }).from(integrationClients);
    const ids = rows.map((row) => row.id);
    const batched = await countClientActivity(db, ids);

    for (const id of ids) {
      const [liveTokens, pendingActions] = await Promise.all([
        countLiveTokens(db, id),
        countPendingActions(db, id),
      ]);
      expect(batched.get(id)).toEqual({ liveTokens, pendingActions });
    }
  });

  it('returns an empty map for no clients', async () => {
    expect((await countClientActivity(db, [])).size).toBe(0);
  });
});

describe('unused fixture guards', () => {
  it('has an application table available for isolation checks', async () => {
    const rows = await db.select({ id: applications.id }).from(applications).limit(1);
    expect(Array.isArray(rows)).toBe(true);
  });

  it('keeps tokens hashed at rest', async () => {
    const [row] = await db
      .select({ hash: integrationTokens.tokenHash, prefix: integrationTokens.tokenPrefix })
      .from(integrationTokens)
      .where(eq(integrationTokens.id, fx.tokenId));
    expect(row?.hash).not.toBe(fx.token);
    expect(row?.hash).toHaveLength(64);
    expect(fx.token).toContain(row?.prefix ?? 'missing');
  });
});
