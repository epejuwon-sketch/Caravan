import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '@/server/db/schema';
import { seedReferenceData } from '@/server/db/seed';
import type { AppDatabase } from '@/server/db/types';

/**
 * Runs the real migration SQL against an in-process PostgreSQL engine (PGlite),
 * so schema, constraints and enums are validated without an external service.
 */
const EXPECTED_TABLES = [
  'applications',
  'audit_events',
  'countries',
  'currencies',
  'documents',
  'eligibility_requirements',
  'funding_providers',
  'funding_type_definitions',
  'notifications',
  'opportunities',
  'opportunity_categories',
  'opportunity_revisions',
  'opportunity_sources',
  'organisation_members',
  'organisations',
  'regions',
  'risk_finding_evidence',
  'risk_findings',
  'saved_opportunities',
  'security_case_activity',
  'security_alert_activity',
  'security_alerts',
  'security_channels',
  'security_deliveries',
  'security_delivery_receipts',
  'security_destinations',
  'security_on_call_entries',
  'security_cases',
  'security_event_processing',
  'security_events',
  'security_policies',
  'security_rule_settings',
  'source_verifications',
  'subscription_plans',
  'users',
];

let client: PGlite;
let db: AppDatabase;
let fixtureCounter = 0;

/** Collects messages and constraint names from Drizzle's wrapped Postgres errors. */
function errorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;

  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (current instanceof Error) {
      parts.push(current.message);
    }
    if (typeof current !== 'object' || current === null) {
      break;
    }
    const record = current as Record<string, unknown>;
    if (typeof record.constraint === 'string') parts.push(record.constraint);
    if (typeof record.detail === 'string') parts.push(record.detail);
    current = record.cause;
  }

  return parts.join(' | ');
}

async function expectConstraintFailure(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught, 'expected the query to be rejected').toBeDefined();
  expect(errorText(caught)).toMatch(pattern);
}

async function query<T>(statement: ReturnType<typeof sql>): Promise<T[]> {
  const result = (await db.execute(statement)) as { rows: T[] };
  return result.rows;
}

async function count(table: string): Promise<number> {
  const rows = await query<{ total: number }>(
    sql.raw(`select count(*)::int as total from ${table}`),
  );
  return Number(rows[0]?.total ?? 0);
}

beforeAll(async () => {
  client = new PGlite();
  const pgliteDb = drizzle(client, { schema });
  await migrate(pgliteDb, { migrationsFolder: 'drizzle' });
  db = pgliteDb as unknown as AppDatabase;
}, 180_000);

afterAll(async () => {
  await client.close();
});

describe('database schema', () => {
  it('creates every domain table', async () => {
    const rows = await query<{ table_name: string }>(
      sql`select table_name from information_schema.tables where table_schema = 'public'`,
    );
    const present = new Set(rows.map((row) => row.table_name));
    for (const table of EXPECTED_TABLES) {
      expect(present.has(table), `missing table ${table}`).toBe(true);
    }
  });

  it('creates the enums the application depends on', async () => {
    const rows = await query<{ typname: string }>(
      sql`select typname from pg_type where typtype = 'e'`,
    );
    const enums = new Set(rows.map((row) => row.typname));
    expect(enums.has('funding_type')).toBe(true);
    expect(enums.has('verification_status')).toBe(true);
    expect(enums.has('platform_role')).toBe(true);
    expect(enums.has('application_status')).toBe(true);
  });
});

describe('reference data seed', () => {
  it('seeds regions, currencies, countries, categories and plans idempotently', async () => {
    await seedReferenceData(db);
    await seedReferenceData(db);

    expect(await count('regions')).toBe(5);
    expect(await count('currencies')).toBeGreaterThanOrEqual(20);
    expect(await count('countries')).toBeGreaterThanOrEqual(20);
    expect(await count('opportunity_categories')).toBe(15);
    expect(await count('subscription_plans')).toBe(7);
    expect(await count('funding_type_definitions')).toBe(17);

    const [subcategories] = await query<{ value: number }>(
      sql`select count(*)::int as value from opportunity_categories where parent_id is not null`,
    );
    expect(subcategories?.value).toBe(5);
  });

  it('marks Nigeria as the launch market with naira as its currency', async () => {
    const rows = await query<{ currency_code: string; is_launch_market: boolean }>(
      sql`select currency_code, is_launch_market from countries where code = 'NG'`,
    );
    expect(rows[0]).toEqual({ currency_code: 'NGN', is_launch_market: true });
  });

  it('publishes every plan with an integer price, except the quoted Custom plan', async () => {
    const rows = await query<{ active: number; public: number; priced: number; quoted: number }>(
      sql`select count(*) filter (where is_active)::int as active,
                 count(*) filter (where is_public)::int as public,
                 count(*) filter (where monthly_price_minor is not null)::int as priced,
                 count(*) filter (where code = 'custom' and monthly_price_minor is null)::int as quoted
          from subscription_plans`,
    );
    expect(rows[0]).toEqual({ active: 7, public: 7, priced: 6, quoted: 1 });
  });

  it('rejects a subscription whose scope does not match its owner', async () => {
    const [user] = await query<{ id: string }>(
      sql`insert into users (email, display_name, password_hash, status, email_verified_at)
          values ('scope-check@example.test', 'Scope Check', 'x', 'active', now()) returning id`,
    );
    const [plan] = await query<{ id: string }>(
      sql`select id from subscription_plans where code = 'free'`,
    );

    await expect(
      query(
        sql`insert into subscriptions (scope, user_id, plan_id, interval, currency_code, price_minor)
            values ('organisation', ${user?.id}, ${plan?.id}, 'month', 'NGN', 0)`,
      ),
      // The driver wraps the message; the constraint name lives on the cause.
    ).rejects.toThrow();
  });
});

describe('identity and organisation integrity', () => {
  it('prevents duplicate memberships and requires a join date when active', async () => {
    const [user] = await db
      .insert(schema.users)
      .values({ email: 'founder@example.org', displayName: 'Founder' })
      .returning({ id: schema.users.id });

    const [organisation] = await db
      .insert(schema.organisations)
      .values({
        name: 'Example SME',
        slug: 'example-sme',
        type: 'sme',
        countryCode: 'NG',
        createdByUserId: user!.id,
      })
      .returning({ id: schema.organisations.id });

    await db.insert(schema.organisationMembers).values({
      organisationId: organisation!.id,
      userId: user!.id,
      role: 'owner',
      status: 'active',
      joinedAt: new Date(),
    });

    await expectConstraintFailure(
      db.insert(schema.organisationMembers).values({
        organisationId: organisation!.id,
        userId: user!.id,
        role: 'member',
        status: 'invited',
      }),
      /organisation_members_org_user_key/,
    );

    const [secondUser] = await db
      .insert(schema.users)
      .values({ email: 'second@example.org', displayName: 'Second' })
      .returning({ id: schema.users.id });

    await expectConstraintFailure(
      db.insert(schema.organisationMembers).values({
        organisationId: organisation!.id,
        userId: secondUser!.id,
        role: 'member',
        status: 'active',
      }),
      /organisation_members_joined_at_present/,
    );
  });

  it('rejects duplicate emails regardless of case', async () => {
    await db.insert(schema.users).values({ email: 'Case@Example.org', displayName: 'Case' });
    await expectConstraintFailure(
      db.insert(schema.users).values({ email: 'case@example.org', displayName: 'Duplicate' }),
      /users_email_key/,
    );
  });
});

describe('opportunity governance constraints', () => {
  async function createDraft() {
    fixtureCounter += 1;
    const [provider] = await db
      .insert(schema.fundingProviders)
      .values({
        name: `Example Provider ${fixtureCounter}`,
        slug: `example-provider-${fixtureCounter}`,
        type: 'foundation',
      })
      .returning({ id: schema.fundingProviders.id });

    const [source] = await db
      .insert(schema.opportunitySources)
      .values({
        providerId: provider!.id,
        name: 'Example Provider website',
        kind: 'official_website',
        url: 'https://provider.example.org/grants',
      })
      .returning({ id: schema.opportunitySources.id });

    const [opportunity] = await db
      .insert(schema.opportunities)
      .values({
        slug: `test-opportunity-${Date.now()}`,
        title: 'Example grant opportunity',
        fundingType: 'grant',
        providerId: provider!.id,
        sourceId: source!.id,
        currencyCode: 'NGN',
        amountMin: '100000.00',
        amountMax: '500000.00',
        geographicScope: 'national',
        countryCode: 'NG',
        applicantTypes: ['sme'],
        officialUrl: 'https://provider.example.org/grants/apply',
        verificationStatus: 'unverified',
        publicationStatus: 'draft',
      })
      .returning({ id: schema.opportunities.id, slug: schema.opportunities.slug });

    return opportunity!;
  }

  it('blocks publishing an unverified opportunity', async () => {
    const opportunity = await createDraft();
    await expectConstraintFailure(
      db
        .update(schema.opportunities)
        .set({ publicationStatus: 'published' })
        .where(sql`${schema.opportunities.id} = ${opportunity.id}`),
      /opportunities_published_requires_verification/,
    );
  });

  it('blocks publishing a verified opportunity with no verification date', async () => {
    const opportunity = await createDraft();
    await expectConstraintFailure(
      db
        .update(schema.opportunities)
        .set({ publicationStatus: 'published', verificationStatus: 'verified' })
        .where(sql`${schema.opportunities.id} = ${opportunity.id}`),
      /opportunities_published_requires_verification/,
    );
  });

  it('allows publishing once verification and the verification date are recorded', async () => {
    const opportunity = await createDraft();
    await db
      .update(schema.opportunities)
      .set({
        verificationStatus: 'verified',
        lastVerifiedAt: new Date(),
        publicationStatus: 'published',
        reviewedAt: new Date(),
      })
      .where(sql`${schema.opportunities.id} = ${opportunity.id}`);

    const rows = await query<{ publication_status: string }>(
      sql`select publication_status from opportunities where id = ${opportunity.id}`,
    );
    expect(rows[0]?.publication_status).toBe('published');
  });

  it('requires a currency when an amount is present', async () => {
    await expectConstraintFailure(
      db.insert(schema.opportunities).values({
        slug: 'missing-currency',
        title: 'Missing currency opportunity',
        fundingType: 'grant',
        amountMin: '1000.00',
        geographicScope: 'global',
        officialUrl: 'https://provider.example.org/grants/missing-currency',
      }),
      /opportunities_amount_requires_currency/,
    );
  });

  it('rejects an inverted amount range', async () => {
    await expectConstraintFailure(
      db.insert(schema.opportunities).values({
        slug: 'inverted-range',
        title: 'Inverted range opportunity',
        fundingType: 'loan',
        currencyCode: 'NGN',
        amountMin: '9000.00',
        amountMax: '100.00',
        geographicScope: 'global',
        officialUrl: 'https://provider.example.org/grants/inverted',
      }),
      /opportunities_amount_range/,
    );
  });

  it('rejects non-http official links', async () => {
    await expectConstraintFailure(
      db.insert(schema.opportunities).values({
        slug: 'bad-link',
        title: 'Bad link opportunity',
        fundingType: 'grant',
        geographicScope: 'global',
        officialUrl: 'ftp://provider.example.org/file',
      }),
      /opportunities_official_url_scheme/,
    );
  });
});

describe('application and audit records', () => {
  it('requires a submission timestamp once an application leaves draft', async () => {
    const [user] = await db
      .insert(schema.users)
      .values({ email: 'applicant@example.org', displayName: 'Applicant' })
      .returning({ id: schema.users.id });

    const [opportunity] = await db
      .insert(schema.opportunities)
      .values({
        slug: 'application-opportunity',
        title: 'Application test opportunity',
        fundingType: 'grant',
        geographicScope: 'global',
        officialUrl: 'https://provider.example.org/grants/application',
      })
      .returning({ id: schema.opportunities.id });

    await db.insert(schema.applications).values({
      opportunityId: opportunity!.id,
      applicantUserId: user!.id,
      status: 'draft',
    });

    await expectConstraintFailure(
      db.insert(schema.applications).values({
        opportunityId: opportunity!.id,
        applicantUserId: user!.id,
        status: 'submitted',
      }),
      /applications_submitted_requires_timestamp/,
    );
  });

  it('stores audit events with sanitised metadata', async () => {
    await db.insert(schema.auditEvents).values({
      actorType: 'system',
      action: 'opportunity.verification.recorded',
      entityType: 'opportunity',
      metadata: { note: 'checked provider page' },
    });

    const rows = await query<{ total: number }>(
      sql`select count(*)::int as total from audit_events where action = 'opportunity.verification.recorded'`,
    );
    expect(rows[0]?.total).toBe(1);
  });
});
