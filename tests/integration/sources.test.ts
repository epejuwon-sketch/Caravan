import { eq } from 'drizzle-orm';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthorisationError, type Actor } from '@/modules/identity/permissions';
import { hashPassword } from '@/modules/identity/password';
import {
  createSource,
  getSourceDetail,
  listSources,
  setSourceActive,
  updateSource,
  verifySource,
} from '@/modules/sources/service';
import { auditEvents, fundingProviders, opportunitySources, users } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

let client: PGlite;
let db: AppDatabase;
let counter = 0;
let providerId: string;

const owner: Actor = { userId: '', platformRole: 'owner', memberships: [] };
const member: Actor = { userId: '', platformRole: 'member', memberships: [] };

async function createUser(role: 'owner' | 'member'): Promise<string> {
  counter += 1;
  const [row] = await db
    .insert(users)
    .values({
      email: `source-staff-${counter}@example.test`,
      displayName: `Source Staff ${counter}`,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      platformRole: role,
      emailVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row.id;
}

function sourceValues(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  counter += 1;
  return {
    name: `Test funding source ${counter}`,
    kind: 'official_portal',
    url: `https://grants.example.org/${counter}/opportunities`,
    accessMethod: 'http_page',
    isActive: true,
    minIntervalMinutes: 60,
    countryCode: 'NG',
    ...overrides,
  };
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;

  owner.userId = await createUser('owner');
  member.userId = await createUser('member');

  const [provider] = await db
    .insert(fundingProviders)
    .values({
      name: 'Example Funding Provider',
      slug: 'example-funding-provider',
      type: 'government',
    })
    .returning({ id: fundingProviders.id });
  if (!provider) throw new Error('fixture provider was not created');
  providerId = provider.id;
});

afterAll(async () => {
  await client.close();
});

describe('source registry', () => {
  it('creates a source for a platform owner', async () => {
    const result = await createSource(db, { actor: owner, values: sourceValues() });
    expect(result.ok).toBe(true);

    if (!result.ok) return;
    const detail = await getSourceDetail(db, { actor: owner, sourceId: result.id });
    expect(detail?.source.verificationStatus).toBe('unverified');
    expect(detail?.source.isOfficial).toBe(false);
    expect(detail?.jobs).toHaveLength(0);
  });

  it('refuses an ordinary member', async () => {
    await expect(
      createSource(db, { actor: member, values: sourceValues() }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });

  it('refuses a URL that points inside the deployment network', async () => {
    const result = await createSource(db, {
      actor: owner,
      values: sourceValues({ url: 'http://169.254.169.254/latest/meta-data' }),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors?.url?.length).toBeGreaterThan(0);
  });

  it('refuses to call a source official before it is verified', async () => {
    const result = await createSource(db, {
      actor: owner,
      values: sourceValues({ isOfficial: true }),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors?.isOfficial?.length).toBeGreaterThan(0);
  });

  it('rejects an unknown provider', async () => {
    const result = await createSource(db, {
      actor: owner,
      values: sourceValues({ providerId: '00000000-0000-4000-8000-000000000000' }),
    });

    expect(result.ok).toBe(false);
  });

  it('records a verification and only then allows the official designation', async () => {
    const created = await createSource(db, { actor: owner, values: sourceValues({ providerId }) });
    if (!created.ok) throw new Error(created.message);

    const verified = await verifySource(db, {
      actor: owner,
      sourceId: created.id,
      method: 'manual_review',
      notes: 'Checked the ministry page.',
      designateOfficial: true,
    });
    expect(verified.ok).toBe(true);

    const detail = await getSourceDetail(db, { actor: owner, sourceId: created.id });
    expect(detail?.source.verificationStatus).toBe('verified');
    expect(detail?.source.isOfficial).toBe(true);
    expect(detail?.source.verifiedByName).toBeTruthy();

    const events = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.entityId, created.id));
    expect(events.map((event) => event.action)).toContain('source.verified');
  });

  it('clears the verification and official flag when the URL changes', async () => {
    const created = await createSource(db, { actor: owner, values: sourceValues() });
    if (!created.ok) throw new Error(created.message);
    await verifySource(db, {
      actor: owner,
      sourceId: created.id,
      method: 'manual_review',
      designateOfficial: true,
    });

    const updated = await updateSource(db, {
      actor: owner,
      sourceId: created.id,
      values: sourceValues({ url: 'https://moved.example.org/calls' }),
    });
    expect(updated.ok).toBe(true);

    const detail = await getSourceDetail(db, { actor: owner, sourceId: created.id });
    expect(detail?.source.url).toBe('https://moved.example.org/calls');
    // The evidence was about the old URL, so the verification is stale, not valid.
    expect(detail?.source.verificationStatus).toBe('stale');
    expect(detail?.source.isOfficial).toBe(false);
    expect(detail?.source.verifiedAt).toBeNull();
  });

  it('keeps the verification when the URL is unchanged', async () => {
    const created = await createSource(db, { actor: owner, values: sourceValues() });
    if (!created.ok) throw new Error(created.message);
    await verifySource(db, {
      actor: owner,
      sourceId: created.id,
      method: 'manual_review',
      designateOfficial: true,
    });

    const detail = await getSourceDetail(db, { actor: owner, sourceId: created.id });
    const updated = await updateSource(db, {
      actor: owner,
      sourceId: created.id,
      values: sourceValues({
        name: detail?.source.name,
        url: detail?.source.url,
        description: 'Reworded description only.',
      }),
    });

    expect(updated.ok).toBe(true);
    const after = await getSourceDetail(db, { actor: owner, sourceId: created.id });
    expect(after?.source.verificationStatus).toBe('verified');
    expect(after?.source.isOfficial).toBe(true);
  });

  it('deactivates a source without deleting its history', async () => {
    const created = await createSource(db, { actor: owner, values: sourceValues() });
    if (!created.ok) throw new Error(created.message);

    const result = await setSourceActive(db, {
      actor: owner,
      sourceId: created.id,
      isActive: false,
    });
    expect(result.ok).toBe(true);

    const [row] = await db
      .select({ isActive: opportunitySources.isActive })
      .from(opportunitySources)
      .where(eq(opportunitySources.id, created.id));
    expect(row?.isActive).toBe(false);
  });

  it('filters the registry by verification state', async () => {
    const verified = await listSources(db, {
      actor: owner,
      filters: { verification: 'verified' },
    });
    expect(verified.every((source) => source.verificationStatus === 'verified')).toBe(true);
  });

  it('does not leak another source through a guessed identifier', async () => {
    const created = await createSource(db, { actor: owner, values: sourceValues() });
    if (!created.ok) throw new Error(created.message);

    const asMember = await getSourceDetail(db, { actor: member, sourceId: created.id }).catch(
      (error: unknown) => error,
    );
    expect(asMember).toBeInstanceOf(AuthorisationError);
  });
});
