import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import { createIntegrationClient } from '@/modules/integration/clients';
import { issueIntegrationToken } from '@/modules/integration/tokens';
import { createOpportunityDraft } from '@/modules/opportunities/admin-service';
import { setDbForTests } from '@/server/db/client';
import {
  integrationClients,
  opportunities,
  organisationMembers,
  organisations,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { GET as healthGet } from '@/app/api/v1/health/route';
import { GET as opportunitiesGet } from '@/app/api/v1/opportunities/route';
import { GET as opportunityByIdGet } from '@/app/api/v1/opportunities/[id]/route';
import { GET as organisationGet } from '@/app/api/v1/organisations/[id]/route';
import { GET as organisationApplicationsGet } from '@/app/api/v1/organisations/[id]/applications/route';
import { POST as actionsPost } from '@/app/api/v1/actions/route';
import { createTestDatabase } from './support';

/**
 * These tests call the exported route handlers, so they cover the wrapper that
 * every integration request passes through: configuration, authentication,
 * capability scope, envelope shape, request-id propagation and error redaction.
 * The service-level behaviour is covered in `integration-boundary.test.ts`.
 */

const BASE = 'https://caravan.test';
let client: PGlite;
let db: AppDatabase;
let counter = 0;

let ownerId: string;
let owner: Actor;
let orgId: string;
let token: string;
let publishedId: string;
let draftId: string;

function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}-${Math.random().toString(36).slice(2, 10)}`;
}

function signed(tokenValue: string, extra: Record<string, string> = {}): Headers {
  return new Headers({
    authorization: `Bearer ${tokenValue}`,
    'x-caravan-timestamp': new Date().toISOString(),
    'x-caravan-nonce': unique('nonce'),
    ...extra,
  });
}

async function routeGet(path: string, headers: Headers): Promise<Response> {
  const request = new Request(`${BASE}${path}`, { method: 'GET', headers });
  if (path.startsWith('/api/v1/opportunities/')) {
    const id = path.split('/').pop() as string;
    return opportunityByIdGet(request, { params: Promise.resolve({ id }) });
  }
  if (path.endsWith('/applications')) {
    const id = path.split('/')[4] as string;
    return organisationApplicationsGet(request, { params: Promise.resolve({ id }) });
  }
  if (path.startsWith('/api/v1/organisations/')) {
    const id = path.split('/').pop() as string;
    return organisationGet(request, { params: Promise.resolve({ id }) });
  }
  if (path === '/api/v1/opportunities') return opportunitiesGet(request);
  if (path === '/api/v1/health') return healthGet(request);
  throw new Error(`unrouted test path ${path}`);
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;
  // `runIntegrationRoute` refuses to run without a configured database, so the
  // route under test sees a configured environment and the injected instance.
  process.env.DATABASE_URL = 'postgresql://route-test/caravan';
  setDbForTests(db);

  const [user] = await db
    .insert(users)
    .values({
      email: `${unique('route')}@example.test`,
      displayName: 'Route owner',
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      platformRole: 'owner',
      emailVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  if (!user) throw new Error('fixture user was not created');
  ownerId = user.id;
  owner = { userId: user.id, platformRole: 'owner', memberships: [] };

  const [org] = await db
    .insert(organisations)
    .values({
      name: 'Route Org',
      slug: unique('route-org'),
      type: 'startup',
      countryCode: 'NG',
      createdByUserId: ownerId,
    })
    .returning({ id: organisations.id });
  if (!org) throw new Error('fixture organisation was not created');
  orgId = org.id;
  await db.insert(organisationMembers).values({
    organisationId: orgId,
    userId: ownerId,
    role: 'owner',
    status: 'active',
    joinedAt: new Date(),
  });

  const createdClient = await createIntegrationClient(db, {
    actor: owner,
    values: {
      slug: unique('route-client'),
      name: 'Route test principal',
      description: 'Fixture',
      ownerUserId: ownerId,
      organisationId: orgId,
      scopes: [
        'health:read',
        'opportunities:read',
        'organisations:read',
        'applications:read',
        'documents:read',
        'actions:propose',
      ],
    },
  });
  if (!createdClient.ok) throw new Error(`fixture client failed: ${createdClient.code}`);

  const issued = await issueIntegrationToken(db, {
    actor: owner,
    clientId: createdClient.id,
    name: 'route token',
    lifetimeDays: 30,
  });
  if (!issued.ok) throw new Error(`fixture token failed: ${issued.code}`);
  token = issued.token;

  const published = await createOpportunityDraft(db, {
    actor: owner,
    values: {
      slug: unique('route-published'),
      title: 'Route published grant',
      fundingType: 'grant',
      officialUrl: 'https://example.org/grants/route',
      geographicScope: 'national',
      countryCode: 'NG',
      applicantTypes: ['startup'],
    },
  });
  if (!published.ok) throw new Error('published fixture failed');
  publishedId = published.id;
  await db
    .update(opportunities)
    .set({
      publicationStatus: 'published',
      verificationStatus: 'verified',
      lastVerifiedAt: new Date(),
      publishedAt: new Date(),
      reviewedAt: new Date(),
      reviewedByUserId: ownerId,
    })
    .where(eq(opportunities.id, publishedId));

  const draft = await createOpportunityDraft(db, {
    actor: owner,
    values: {
      slug: unique('route-draft'),
      title: 'Route draft grant',
      fundingType: 'grant',
      officialUrl: 'https://example.org/grants/draft',
      geographicScope: 'national',
      countryCode: 'NG',
      applicantTypes: ['startup'],
    },
  });
  if (!draft.ok) throw new Error('draft fixture failed');
  draftId = draft.id;
});

afterAll(async () => {
  setDbForTests(null);
  delete process.env.DATABASE_URL;
  await client.close();
});

describe('integration api routes', () => {
  it('answers 401 with a stable envelope when no token is presented', async () => {
    const response = await routeGet('/api/v1/opportunities', new Headers());
    expect(response.status).toBe(401);
    const body = (await response.json()) as {
      error: { code: string; message: string; requestId: string };
    };
    expect(body.error.code).toBe('unauthorized');
    expect(body.error.message).not.toMatch(/stack|at |select /i);
    expect(body.error.requestId).toMatch(/[0-9a-f-]{36}|[A-Za-z0-9._:-]{8,}/);
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('echoes a caller-supplied request id so a trace can be joined', async () => {
    const response = await routeGet(
      '/api/v1/health',
      signed(token, { 'x-caravan-request-id': 'trace-abc-12345' }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('x-caravan-request-id')).toBe('trace-abc-12345');
  });

  it('lists only published records through the real handler', async () => {
    const response = await routeGet('/api/v1/opportunities', signed(token));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { id: string }[];
      page: { limit: number; total: number };
      nextCursor: string | null;
    };
    expect(body.page.limit).toBe(25);
    expect(body.nextCursor).toBeNull();
    const ids = body.data.map((item) => item.id);
    expect(ids).toContain(publishedId);
    expect(ids).not.toContain(draftId);
  });

  it('refuses an unpublished record by id without revealing that it exists', async () => {
    const response = await routeGet(`/api/v1/opportunities/${draftId}`, signed(token));
    expect(response.status).toBe(404);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('not_found');
  });

  it('serves the principal organisation and 404s any other', async () => {
    const own = await routeGet(`/api/v1/organisations/${orgId}`, signed(token));
    expect(own.status).toBe(200);

    const [other] = await db
      .insert(organisations)
      .values({
        name: 'Other Org',
        slug: unique('other-org'),
        type: 'startup',
        countryCode: 'NG',
        createdByUserId: ownerId,
      })
      .returning({ id: organisations.id });
    const foreign = await routeGet(`/api/v1/organisations/${other?.id}`, signed(token));
    expect(foreign.status).toBe(404);
  });

  it('refuses a capability outside the token scope', async () => {
    const [clientRow] = await db
      .select({ id: integrationClients.id })
      .from(integrationClients)
      .limit(1);
    if (!clientRow) throw new Error('fixture client missing');

    const narrow = await issueIntegrationToken(db, {
      actor: owner,
      clientId: clientRow.id,
      name: 'health only',
      lifetimeDays: 1,
      scopes: ['health:read'],
    });
    if (!narrow.ok) throw new Error('narrow token fixture failed');

    const denied = await routeGet('/api/v1/opportunities', signed(narrow.token));
    expect(denied.status).toBe(403);
    const body = (await denied.json()) as { error: { code: string } };
    expect(body.error.code).toBe('insufficient_scope');
  });

  it('requires an idempotency key on a write and applies nothing', async () => {
    const request = new Request(`${BASE}/api/v1/actions`, {
      method: 'POST',
      headers: signed(token, { 'content-type': 'application/json' }),
      body: JSON.stringify({ capability: 'opportunity.draft.update.propose' }),
    });
    const response = await actionsPost(request);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('invalid_request');

    const [row] = await db
      .select({ status: opportunities.publicationStatus })
      .from(opportunities)
      .where(eq(opportunities.id, draftId));
    expect(row?.status).toBe('draft');
  });

  it('rejects a body that is not JSON before parsing it', async () => {
    const request = new Request(`${BASE}/api/v1/actions`, {
      method: 'POST',
      headers: signed(token, { 'idempotency-key': unique('idem'), 'content-type': 'text/plain' }),
      body: 'not json',
    });
    const response = await actionsPost(request);
    expect(response.status).toBe(415);
  });

  it('answers 503, not a stack trace, when the database is unavailable', async () => {
    setDbForTests(null);
    delete process.env.DATABASE_URL;
    try {
      const response = await routeGet('/api/v1/health', signed(token));
      expect(response.status).toBe(503);
      const body = (await response.json()) as { error: { code: string } };
      expect(body.error.code).toBe('unavailable');
    } finally {
      process.env.DATABASE_URL = 'postgresql://route-test/caravan';
      setDbForTests(db);
    }
  });
});
