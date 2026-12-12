import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { runMaintenance } from '@/modules/operations/maintenance';
import {
  auditEvents,
  emailVerificationTokens,
  opportunities,
  passwordResetTokens,
  rateLimitBuckets,
  sessions,
  users,
} from '@/server/db/schema';
import {
  integrationClients,
  integrationIdempotency,
  integrationNonces,
} from '@/server/db/schema/integration';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const now = new Date();
const past = new Date(now.getTime() - 60_000);
const earlier = new Date(now.getTime() - 3_600_000);
const future = new Date(now.getTime() + 86_400_000);

let client: PGlite;
let db: AppDatabase;
let userId: string;

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;

  const [user] = await db
    .insert(users)
    .values({
      email: 'maintenance@example.test',
      displayName: 'Maintenance fixture',
      passwordHash: 'not-used-by-these-tests',
      status: 'active',
      emailVerifiedAt: past,
    })
    .returning({ id: users.id });
  if (!user) throw new Error('fixture user was not created');
  userId = user.id;
});

afterAll(async () => {
  await client.close();
});

async function insertOpportunity(
  slug: string,
  closesAt: Date | null,
  revalidationDueAt: Date | null,
) {
  const [row] = await db
    .insert(opportunities)
    .values({
      slug,
      title: `Maintenance fixture ${slug}`,
      fundingType: 'grant',
      officialUrl: 'https://example.org/maintenance',
      geographicScope: 'national',
      countryCode: 'NG',
      applicantTypes: ['startup'],
      publicationStatus: 'published',
      verificationStatus: 'verified',
      lastVerifiedAt: past,
      publishedAt: past,
      reviewedAt: past,
      reviewedByUserId: userId,
      closesAt,
      revalidationDueAt,
    })
    .returning({ id: opportunities.id });
  if (!row) throw new Error('fixture opportunity was not created');
  return row.id;
}

describe('scheduled maintenance', () => {
  it('expires lapsed deadlines and stale verification, then purges expired state', async () => {
    const lapsed = await insertOpportunity('maintenance-lapsed', past, null);
    const staleVerification = await insertOpportunity('maintenance-revalidation', future, past);
    const open = await insertOpportunity('maintenance-open', future, null);

    await db.insert(sessions).values({
      userId,
      tokenHash: 'expired-session-hash',
      createdAt: earlier,
      expiresAt: past,
      absoluteExpiresAt: future,
    });
    await db.insert(sessions).values({
      userId,
      tokenHash: 'live-session-hash',
      expiresAt: future,
      absoluteExpiresAt: future,
    });
    await db.insert(emailVerificationTokens).values({
      userId,
      email: 'maintenance@example.test',
      tokenHash: 'expired-verification-hash',
      createdAt: earlier,
      expiresAt: past,
    });
    await db.insert(passwordResetTokens).values({
      userId,
      tokenHash: 'expired-reset-hash',
      createdAt: earlier,
      expiresAt: past,
    });
    await db.insert(rateLimitBuckets).values({
      key: 'maintenance.bucket',
      windowStart: past,
      expiresAt: past,
    });
    const [integrationClient] = await db
      .insert(integrationClients)
      .values({ slug: 'maintenance-client', name: 'Maintenance client', ownerUserId: userId })
      .returning({ id: integrationClients.id });
    await db.insert(integrationNonces).values({
      clientId: integrationClient!.id,
      nonce: 'expired-nonce',
      expiresAt: past,
    });
    await db.insert(integrationIdempotency).values({
      clientId: integrationClient!.id,
      key: 'expired-key',
      capability: 'health:read',
      entityType: 'system',
      entityId: 'maintenance',
      expiresAt: past,
    });

    const report = await runMaintenance(db, { now });
    const byName = Object.fromEntries(report.steps.map((step) => [step.name, step.affected]));

    expect(report.dryRun).toBe(false);
    expect(byName['opportunities.expired']).toBe(1);
    expect(byName['opportunities.revalidation_due']).toBe(1);
    expect(byName['sessions.expired_purged']).toBe(1);
    expect(byName['identity.verification_codes_purged']).toBe(1);
    expect(byName['identity.reset_codes_purged']).toBe(1);
    expect(byName['rate_limit.buckets_purged']).toBe(1);
    expect(byName['integration.nonces_purged']).toBe(1);
    expect(byName['integration.idempotency_purged']).toBe(1);

    const statuses = await db
      .select({ slug: opportunities.slug, status: opportunities.publicationStatus })
      .from(opportunities)
      .where(sql`${opportunities.slug} like 'maintenance-%'`);
    const bySlug = Object.fromEntries(statuses.map((row) => [row.slug, row.status]));
    expect(bySlug['maintenance-lapsed']).toBe('expired');
    expect(bySlug['maintenance-revalidation']).toBe('in_review');
    expect(bySlug['maintenance-open']).toBe('published');

    expect(await db.select().from(sessions)).toHaveLength(1);
    expect(await db.select().from(emailVerificationTokens)).toHaveLength(0);
    expect(await db.select().from(passwordResetTokens)).toHaveLength(0);
    expect(await db.select().from(rateLimitBuckets)).toHaveLength(0);
    expect(await db.select().from(integrationNonces)).toHaveLength(0);
    expect(await db.select().from(integrationIdempotency)).toHaveLength(0);

    const [audit] = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.action, 'maintenance.completed'));
    expect(audit?.action).toBe('maintenance.completed');

    void lapsed;
    void staleVerification;
    void open;
  });

  it('is a no-op when run again', async () => {
    const report = await runMaintenance(db, { now });
    const byName = Object.fromEntries(report.steps.map((step) => [step.name, step.affected]));
    expect(byName['opportunities.expired']).toBe(0);
    expect(byName['opportunities.revalidation_due']).toBe(0);
    expect(byName['sessions.expired_purged']).toBe(0);
    expect(byName['integration.nonces_purged']).toBe(0);
  });

  it('reports what it would change in a dry run without changing it', async () => {
    await insertOpportunity('maintenance-dry-run', past, null);
    await db.insert(rateLimitBuckets).values({
      key: 'maintenance.dry.bucket',
      windowStart: past,
      expiresAt: past,
    });

    const [before] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(eq(auditEvents.action, 'maintenance.completed'));

    const report = await runMaintenance(db, { now, dryRun: true });
    const byName = Object.fromEntries(report.steps.map((step) => [step.name, step.affected]));

    expect(report.dryRun).toBe(true);
    // Seeded reference data can also hold lapsed records, so only the fact that
    // the dry run reports work matters here; the row checks below prove nothing moved.
    expect(byName['opportunities.expired']).toBeGreaterThanOrEqual(1);
    expect(byName['rate_limit.buckets_purged']).toBeGreaterThanOrEqual(1);

    const [row] = await db
      .select({ status: opportunities.publicationStatus })
      .from(opportunities)
      .where(eq(opportunities.slug, 'maintenance-dry-run'));
    expect(row?.status).toBe('published');
    expect(
      await db
        .select()
        .from(rateLimitBuckets)
        .where(eq(rateLimitBuckets.key, 'maintenance.dry.bucket')),
    ).toHaveLength(1);

    const [after] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(auditEvents)
      .where(and(eq(auditEvents.action, 'maintenance.completed')));
    expect(after?.total).toBe(before?.total);
  });

  it('runs the response steps even when there is nothing to do', async () => {
    const report = await runMaintenance(db, { now });

    // The steps must exist and report a number, so an unwired response queue is
    // visible here rather than only when a proposal silently stops moving.
    const processed = report.steps.find((entry) => entry.name === 'security.responses_processed');
    const contained = report.steps.find(
      (entry) => entry.name === 'security.responses_containment_checked',
    );
    expect(processed).toBeDefined();
    expect(contained).toBeDefined();
    expect(processed!.affected).toBe(0);
    expect(contained!.affected).toBe(0);
    expect(processed!.failed).toBeFalsy();
  });

  it('respects the batch size instead of deleting everything at once', async () => {
    for (let index = 0; index < 3; index += 1) {
      await db.insert(rateLimitBuckets).values({
        key: `maintenance.batch.${index}`,
        windowStart: past,
        expiresAt: past,
      });
    }

    const before = await db.select().from(rateLimitBuckets);
    const report = await runMaintenance(db, { now, batchSize: 2 });
    const step = report.steps.find((entry) => entry.name === 'rate_limit.buckets_purged');
    expect(step?.affected).toBe(2);
    expect(await db.select().from(rateLimitBuckets)).toHaveLength(before.length - 2);
  });
});
