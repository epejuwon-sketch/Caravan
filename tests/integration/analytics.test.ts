import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { hashPassword } from '@/modules/identity/password';
import type { Actor } from '@/modules/identity/permissions';
import { loadCatalogueAnalytics } from '@/modules/analytics/catalogue';
import { loadApplicantAnalytics } from '@/modules/analytics/applicant';
import { loadOrganisationAnalytics } from '@/modules/analytics/organisation';
import { loadProviderAnalytics } from '@/modules/analytics/provider';
import { loadPlatformAnalytics } from '@/modules/analytics/platform';
import { loadDataQuality } from '@/modules/analytics/data-quality';
import { buildExport } from '@/modules/analytics/exports';
import { parseAnalyticsRange } from '@/modules/analytics/range';
import { suppressSmallCohorts } from '@/modules/analytics/privacy';
import {
  applicationReviewers,
  applicationReviews,
  applications,
  auditEvents,
  currencies,
  fundingProviders,
  invoices,
  opportunities,
  opportunitySources,
  organisationMembers,
  organisations,
  paymentAttempts,
  paymentTransactions,
  providerAccounts,
  providerDecisions,
  refunds,
  subscriptionPlans,
  subscriptions,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

const NOW = new Date('2026-04-01T09:00:00.000Z');
const RANGE = parseAnalyticsRange({
  preset: 'custom',
  from: '2026-03-01',
  to: '2026-04-01',
  timezone: 'Africa/Lagos',
});
if (RANGE.error || !RANGE.range) throw new Error('fixture range is invalid');

const MARCH_RANGE = RANGE.range;
const ALL_TIME = parseAnalyticsRange({ preset: 'all' }).range;
if (!ALL_TIME) throw new Error('all-time range is invalid');

let client: PGlite;
let db: AppDatabase;
let counter = 0;

type Fixtures = {
  userA: { id: string; actor: Actor };
  userB: { id: string; actor: Actor };
  reviewer: { id: string; actor: Actor };
  orgA: { id: string; slug: string };
  orgB: { id: string; slug: string };
  providerAccountId: string;
  programmeId: string;
  draftProgrammeId: string;
  expiredId: string;
  incompleteId: string;
  orgAApplicationId: string;
  orgBApplicationId: string;
  personalApplicationId: string;
  providerApplicationId: string;
};

let fixtures: Fixtures;

function unique(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

async function createUser(
  displayName: string,
  platformRole: Actor['platformRole'] = 'member',
): Promise<{ id: string; actor: Actor }> {
  const email = `${unique('analytics')}@example.test`;
  const [row] = await db
    .insert(users)
    .values({
      email,
      displayName,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return { id: row.id, actor: { userId: row.id, platformRole, memberships: [] } };
}

async function createOrganisation(
  name: string,
  type: 'sme' | 'ngo' | 'foundation',
): Promise<{ id: string; slug: string }> {
  const slug = unique('org');
  const [row] = await db
    .insert(organisations)
    .values({ name, slug, type, countryCode: 'NG' })
    .returning({ id: organisations.id, slug: organisations.slug });
  if (!row) throw new Error('fixture organisation was not created');
  return row;
}

async function addMembership(
  userId: string,
  organisationId: string,
  role: 'owner' | 'admin' | 'member' | 'reviewer',
): Promise<void> {
  await db.insert(organisationMembers).values({
    organisationId,
    userId,
    role,
    status: 'active',
    joinedAt: NOW,
  });
}

async function actorWithMemberships(
  userId: string,
  platformRole: Actor['platformRole'] = 'member',
): Promise<Actor> {
  const memberships = await db
    .select({
      organisationId: organisationMembers.organisationId,
      role: organisationMembers.role,
      status: organisationMembers.status,
    })
    .from(organisationMembers)
    .where(eq(organisationMembers.userId, userId));
  return { userId, platformRole, memberships };
}

type OpportunityInput = {
  title: string;
  slug?: string;
  ownerOrganisationId?: string | null;
  publicationStatus?: 'published' | 'draft' | 'in_review' | 'withdrawn';
  verificationStatus?: 'verified';
  sourceId?: string | null;
  publishedAt?: Date | null;
  closesAt?: Date | null;
  currencyCode?: string | null;
  amountFixed?: string | null;
  amountMin?: string | null;
  amountMax?: string | null;
  officialUrl?: string;
  categorySlug?: string | null;
  countryCode?: string;
};

async function createOpportunity(input: OpportunityInput): Promise<{ id: string; slug: string }> {
  const slug = input.slug ?? unique('programme');
  const [row] = await db
    .insert(opportunities)
    .values({
      slug,
      title: input.title,
      summary: 'A record used by the analytics tests.',
      fundingType: 'grant',
      geographicScope: 'national',
      countryCode: input.countryCode ?? 'NG',
      applicantTypes: ['sme', 'ngo'],
      officialUrl: input.officialUrl ?? `https://example.org/${slug}`,
      verificationStatus: input.verificationStatus ?? 'verified',
      publicationStatus: input.publicationStatus ?? 'published',
      lastVerifiedAt: NOW,
      reviewedAt: NOW,
      publishedAt:
        input.publishedAt === undefined ? new Date('2026-03-10T10:00:00.000Z') : input.publishedAt,
      closesAt:
        input.closesAt === undefined ? new Date('2026-05-30T22:59:00.000Z') : input.closesAt,
      deadlineTimezone: 'Africa/Lagos',
      ownerOrganisationId: input.ownerOrganisationId ?? null,
      sourceId: input.sourceId ?? null,
      currencyCode: input.currencyCode ?? 'NGN',
      amountFixed: input.amountFixed ?? null,
      amountMin: input.amountMin ?? null,
      amountMax: input.amountMax ?? null,
    })
    .returning({ id: opportunities.id, slug: opportunities.slug });
  if (!row) throw new Error('fixture opportunity was not created');
  return row;
}

async function createApplication(input: {
  opportunityId: string;
  applicantUserId: string;
  organisationId?: string | null;
  status?: 'draft' | 'submitted' | 'under_review' | 'shortlisted' | 'awarded' | 'rejected';
  createdAt?: Date;
  internalDeadlineAt?: Date | null;
}): Promise<string> {
  const [row] = await db
    .insert(applications)
    .values({
      opportunityId: input.opportunityId,
      applicantUserId: input.applicantUserId,
      organisationId: input.organisationId ?? null,
      status: input.status ?? 'draft',
      internalDeadlineAt: input.internalDeadlineAt ?? null,
      createdAt: input.createdAt ?? new Date('2026-03-12T10:00:00.000Z'),
      submittedAt:
        input.status && input.status !== 'draft' ? new Date('2026-03-15T10:00:00.000Z') : null,
    })
    .returning({ id: applications.id });
  if (!row) throw new Error('fixture application was not created');
  return row.id;
}

beforeAll(async () => {
  const created = await createTestDatabase();
  client = created.client;
  db = created.db;

  const userA = await createUser('Applicant A');
  const userB = await createUser('Applicant B');
  const reviewer = await createUser('Platform Reviewer', 'reviewer');

  const orgA = await createOrganisation('Provider Org', 'sme');
  const orgB = await createOrganisation('Applicant Org', 'ngo');
  await addMembership(userA.id, orgA.id, 'owner');
  await addMembership(userB.id, orgB.id, 'owner');
  await addMembership(reviewer.id, orgA.id, 'reviewer');

  const actorA = await actorWithMemberships(userA.id);
  const actorB = await actorWithMemberships(userB.id);
  const actorReviewer = await actorWithMemberships(reviewer.id, 'reviewer');

  const [source] = await db
    .insert(opportunitySources)
    .values({
      name: 'Official provider page',
      kind: 'official_website',
      url: 'https://example.org/funding',
      isOfficial: true,
      verificationStatus: 'verified',
      verifiedAt: NOW,
      verifiedByUserId: reviewer.id,
      lastSuccessAt: new Date('2026-03-20T10:00:00.000Z'),
    })
    .returning({ id: opportunitySources.id });
  if (!source) throw new Error('fixture source was not created');

  const [provider] = await db
    .insert(fundingProviders)
    .values({
      name: 'Example Foundation',
      slug: unique('provider'),
      type: 'foundation',
      countryCode: 'NG',
    })
    .returning({ id: fundingProviders.id });
  if (!provider) throw new Error('fixture provider was not created');

  const [account] = await db
    .insert(providerAccounts)
    .values({
      organisationId: orgA.id,
      providerId: provider.id,
      status: 'verified',
      verifiedAt: NOW,
      verifiedByUserId: reviewer.id,
      lastVerifiedAt: NOW,
      expiresAt: new Date('2027-04-01T00:00:00.000Z'),
      submittedAt: NOW,
    })
    .returning({ id: providerAccounts.id });
  if (!account) throw new Error('fixture provider account was not created');

  const programme = await createOpportunity({
    title: 'Provider Programme',
    ownerOrganisationId: orgA.id,
    sourceId: source.id,
  });
  const programmeTwo = await createOpportunity({
    title: 'Provider Programme Two',
    ownerOrganisationId: orgA.id,
    sourceId: source.id,
  });
  const draftProgramme = await createOpportunity({
    title: 'Draft Programme',
    ownerOrganisationId: orgA.id,
    publicationStatus: 'draft',
    publishedAt: null,
    sourceId: source.id,
  });
  const expired = await createOpportunity({
    title: 'Expired Programme',
    ownerOrganisationId: orgB.id,
    closesAt: new Date('2026-03-20T22:59:00.000Z'),
    sourceId: source.id,
    publishedAt: new Date('2026-03-15T10:00:00.000Z'),
  });
  // Deliberately missing deadline, source, eligibility and amount. A blank
  // official URL is already impossible: the table rejects it.
  const incomplete = await createOpportunity({
    title: 'Incomplete Programme',
    closesAt: null,
    publishedAt: new Date('2026-03-12T10:00:00.000Z'),
  });
  // Range boundary: 23:00Z on 28 February is 00:00 on 1 March in Lagos.
  await createOpportunity({
    title: 'Boundary Inside',
    ownerOrganisationId: orgB.id,
    sourceId: source.id,
    publishedAt: new Date('2026-02-28T23:00:00.000Z'),
  });
  await createOpportunity({
    title: 'Boundary Outside',
    ownerOrganisationId: orgB.id,
    sourceId: source.id,
    publishedAt: new Date('2026-02-28T22:59:59.000Z'),
  });
  // A formula-leading title proves the CSV export neutralises it.
  await createOpportunity({
    title: '=SUM(A1)',
    ownerOrganisationId: orgB.id,
    sourceId: source.id,
    slug: 'formula-title',
  });

  const orgAApplication = await createApplication({
    opportunityId: expired.id,
    applicantUserId: userA.id,
    organisationId: orgA.id,
    status: 'submitted',
  });
  const orgBApplication = await createApplication({
    opportunityId: programme.id,
    applicantUserId: userB.id,
    organisationId: orgB.id,
    status: 'under_review',
    internalDeadlineAt: new Date('2026-04-10T10:00:00.000Z'),
  });
  const personalApplication = await createApplication({
    opportunityId: programme.id,
    applicantUserId: userA.id,
    status: 'draft',
    internalDeadlineAt: new Date('2026-04-10T10:00:00.000Z'),
  });
  const providerApplication = await createApplication({
    opportunityId: programmeTwo.id,
    applicantUserId: userB.id,
    organisationId: orgB.id,
    status: 'awarded',
  });

  const [review] = await db
    .insert(applicationReviews)
    .values({ applicationId: orgAApplication, organisationId: orgA.id, state: 'in_review' })
    .returning({ id: applicationReviews.id });
  if (!review) throw new Error('fixture review was not created');
  await db.insert(applicationReviewers).values({
    reviewId: review.id,
    userId: reviewer.id,
    assignedByUserId: userA.id,
    assignedAt: NOW,
  });

  await db.insert(providerDecisions).values([
    {
      applicationId: providerApplication,
      opportunityId: programmeTwo.id,
      providerAccountId: account.id,
      organisationId: orgA.id,
      decidedByUserId: userA.id,
      decision: 'received',
      createdAt: new Date('2026-03-16T10:00:00.000Z'),
    },
    {
      applicationId: providerApplication,
      opportunityId: programmeTwo.id,
      providerAccountId: account.id,
      organisationId: orgA.id,
      decidedByUserId: userA.id,
      decision: 'awarded',
      createdAt: new Date('2026-03-20T10:00:00.000Z'),
    },
  ]);

  const [plan] = await db
    .select({ id: subscriptionPlans.id })
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, 'starter'))
    .limit(1);
  if (!plan) throw new Error('starter plan was not seeded');

  const [subscription] = await db
    .insert(subscriptions)
    .values({
      scope: 'organisation',
      organisationId: orgA.id,
      planId: plan.id,
      status: 'active',
      interval: 'month',
      currencyCode: 'NGN',
      priceMinor: 500_000,
      currentPeriodStart: new Date('2026-03-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-05-01T00:00:00.000Z'),
      createdByUserId: userA.id,
    })
    .returning({ id: subscriptions.id });
  if (!subscription) throw new Error('fixture subscription was not created');

  const [invoice] = await db
    .insert(invoices)
    .values({
      number: unique('INV'),
      subscriptionId: subscription.id,
      organisationId: orgA.id,
      status: 'paid',
      currencyCode: 'NGN',
      subtotalMinor: 500_000,
      totalMinor: 500_000,
      issuedAt: new Date('2026-03-01T00:00:00.000Z'),
      paidAt: new Date('2026-03-02T00:00:00.000Z'),
    })
    .returning({ id: invoices.id });
  if (!invoice) throw new Error('fixture invoice was not created');

  const [attempt] = await db
    .insert(paymentAttempts)
    .values({
      invoiceId: invoice.id,
      provider: 'test',
      providerReference: unique('ref'),
      amountMinor: 500_000,
      currencyCode: 'NGN',
      status: 'succeeded' as const,
      idempotencyKey: unique('idem'),
      initiatedByUserId: userA.id,
      createdAt: new Date('2026-03-10T10:00:00.000Z'),
    })
    .returning({ id: paymentAttempts.id });
  if (!attempt) throw new Error('fixture payment attempt was not created');

  await db.insert(paymentTransactions).values([
    {
      attemptId: attempt.id,
      provider: 'test',
      providerTransactionId: unique('txn'),
      providerStatus: 'successful',
      amountMinor: 500_000,
      currencyCode: 'NGN',
      status: 'succeeded' as const,
      verifiedAt: new Date('2026-03-10T11:00:00.000Z'),
    },
    {
      attemptId: attempt.id,
      provider: 'test',
      providerTransactionId: unique('txn'),
      providerStatus: 'reversed',
      amountMinor: 100_000,
      currencyCode: 'NGN',
      status: 'reversed' as const,
      verifiedAt: new Date('2026-03-11T11:00:00.000Z'),
    },
  ]);

  const [transaction] = await db
    .select({ id: paymentTransactions.id })
    .from(paymentTransactions)
    .where(eq(paymentTransactions.status, 'succeeded'))
    .limit(1);
  if (!transaction) throw new Error('fixture transaction was not created');

  await db.insert(refunds).values({
    transactionId: transaction.id,
    provider: 'test',
    providerRefundId: unique('rfnd'),
    amountMinor: 50_000,
    currencyCode: 'NGN',
    status: 'succeeded' as const,
    createdAt: new Date('2026-03-12T11:00:00.000Z'),
  });

  fixtures = {
    userA: { id: userA.id, actor: actorA },
    userB: { id: userB.id, actor: actorB },
    reviewer: { id: reviewer.id, actor: actorReviewer },
    orgA,
    orgB,
    providerAccountId: account.id,
    programmeId: programme.id,
    draftProgrammeId: draftProgramme.id,
    expiredId: expired.id,
    incompleteId: incomplete.id,
    orgAApplicationId: orgAApplication,
    orgBApplicationId: orgBApplication,
    personalApplicationId: personalApplication,
    providerApplicationId: providerApplication,
  };
});

afterAll(async () => {
  await client?.close();
});

describe('catalogue analytics', () => {
  it('counts only public records and respects the local-day boundary', async () => {
    const analytics = await loadCatalogueAnalytics(db, { range: MARCH_RANGE, now: NOW });

    expect(analytics.totals.published).toBe(7);
    expect(analytics.totals.publishedInRange).toBe(6);
    expect(analytics.totals.expiredButPublished).toBe(1);
    expect(analytics.totals.missingDeadline).toBe(1);
    expect(analytics.totals.fixedAwards).toBe(0);
    expect(analytics.totals.rangeAwards).toBe(0);

    const titles = analytics.recentlyPublished.map((row) => row.title);
    expect(titles).not.toContain('Draft Programme');
    expect(titles).not.toContain('Boundary Outside');
    expect(titles).toContain('Boundary Inside');
  });

  it('counts records published at the exact start of the local day', async () => {
    const day = parseAnalyticsRange({
      from: '2026-03-01',
      to: '2026-03-01',
      timezone: 'Africa/Lagos',
    });
    if (!day.range) throw new Error('day range is invalid');
    const analytics = await loadCatalogueAnalytics(db, { range: day.range, now: NOW });
    expect(analytics.totals.publishedInRange).toBe(1);
    expect(analytics.recentlyPublished[0]?.title).toBe('Boundary Inside');
  });
});

describe('applicant analytics', () => {
  it('counts only the actor’s personal applications', async () => {
    const analytics = await loadApplicantAnalytics(db, {
      actor: fixtures.userA.actor,
      range: MARCH_RANGE,
      now: NOW,
    });

    expect(analytics.applications.total).toBe(1);
    expect(analytics.applications.byStatus).toEqual([
      expect.objectContaining({ key: 'draft', count: 1 }),
    ]);

    const other = await loadApplicantAnalytics(db, {
      actor: fixtures.userB.actor,
      range: MARCH_RANGE,
      now: NOW,
    });
    // userB's applications belong to an organisation, so the personal view is empty.
    expect(other.applications.total).toBe(0);
  });

  it('measures checklist progress and upcoming deadlines from real rows', async () => {
    const analytics = await loadApplicantAnalytics(db, {
      actor: fixtures.userA.actor,
      range: MARCH_RANGE,
      now: NOW,
    });
    expect(analytics.deadlines.next30Days).toBe(1);
    expect(analytics.deadlines.overdue).toBe(0);
  });
});

describe('organisation analytics', () => {
  it('returns null for a non-member so an identifier cannot be probed', async () => {
    const analytics = await loadOrganisationAnalytics(db, {
      actor: fixtures.userA.actor,
      organisationSlug: fixtures.orgB.slug,
      range: MARCH_RANGE,
      now: NOW,
    });
    expect(analytics).toBeNull();
  });

  it('scopes applications, reviews and entitlements to the organisation', async () => {
    const analytics = await loadOrganisationAnalytics(db, {
      actor: fixtures.userA.actor,
      organisationSlug: fixtures.orgA.slug,
      range: MARCH_RANGE,
      now: NOW,
    });
    if (!analytics) throw new Error('organisation analytics was not loaded');

    expect(analytics.applications?.total).toBe(1);
    expect(analytics.applications?.byStatus).toEqual([
      expect.objectContaining({ key: 'submitted', count: 1 }),
    ]);
    expect(analytics.reviews?.open).toBe(1);
    expect(analytics.reviews?.reviewers[0]?.displayName).toBe('Platform Reviewer');
    expect(analytics.programmes?.total).toBe(3);
    expect(analytics.programmes?.published).toBe(2);
    expect(analytics.members?.active).toBe(2);
    expect(analytics.entitlements?.fromSubscription).toBe(true);
    expect(analytics.entitlements?.planName.toLowerCase()).toContain('starter');
  });
});

describe('provider analytics', () => {
  it('counts only programmes the account owns and the latest decision per application', async () => {
    const analytics = await loadProviderAnalytics(db, {
      actor: fixtures.userA.actor,
      organisationSlug: fixtures.orgA.slug,
      range: MARCH_RANGE,
      now: NOW,
    });
    if (!analytics) throw new Error('provider analytics was not loaded');

    expect(analytics.programmes.total).toBe(3);
    expect(analytics.programmes.published).toBe(2);
    expect(analytics.applications.total).toBe(3);
    expect(analytics.applications.awaitingDecision).toBe(2);
    expect(analytics.applications.decidedInRange).toBe(2);
    expect(analytics.applications.byDecision).toEqual([
      expect.objectContaining({ key: 'awarded', count: 1 }),
    ]);
    expect(analytics.applications.byDecision.some((row) => row.key === 'received')).toBe(false);
  });

  it('hides another organisation’s provider account', async () => {
    const analytics = await loadProviderAnalytics(db, {
      actor: fixtures.userB.actor,
      organisationSlug: fixtures.orgA.slug,
      range: MARCH_RANGE,
      now: NOW,
    });
    expect(analytics).toBeNull();
  });
});

describe('platform analytics', () => {
  it('reports operational counts and verified money only', async () => {
    const analytics = await loadPlatformAnalytics(db, {
      actor: fixtures.reviewer.actor,
      range: MARCH_RANGE,
      now: NOW,
    });

    expect(analytics.catalogue.published).toBe(7);
    expect(analytics.catalogue.sourcesVerified).toBe(1);
    expect(analytics.catalogue.sourcesStale).toBe(0);
    expect(analytics.people.users.total).toBe(3);
    expect(analytics.people.organisations.total).toBe(2);
    expect(analytics.people.memberships.active).toBe(3);
    expect(analytics.workflows.applicationReviews.open).toBe(1);
    expect(analytics.workflows.providerVerificationsPending).toBe(0);
    expect(analytics.workflows.applications.total).toBe(4);

    // Finance is staff-only: a reviewer is not an owner.
    expect(analytics.finance).toBeNull();

    const owner = await loadPlatformAnalytics(db, {
      actor: { userId: fixtures.reviewer.id, platformRole: 'owner', memberships: [] },
      range: MARCH_RANGE,
      now: NOW,
    });
    const ngn = owner.finance?.transactions.byCurrency.find((row) => row.currencyCode === 'NGN');
    expect(ngn).toMatchObject({
      verifiedMinor: 500_000,
      reversedMinor: 100_000,
      refundedMinor: 50_000,
      netMinor: 350_000,
    });
    expect(owner.finance?.attemptsInRange).toEqual([
      expect.objectContaining({ key: 'succeeded', count: 1 }),
    ]);
  });

  it('suppresses small organisation-type cohorts', async () => {
    const analytics = await loadPlatformAnalytics(db, {
      actor: fixtures.reviewer.actor,
      range: MARCH_RANGE,
      now: NOW,
    });
    const suppressed = suppressSmallCohorts(analytics.people.organisations.byType);
    expect(suppressed.rows).toEqual([]);
    expect(suppressed.suppressedCategories).toBe(2);
    expect(suppressed.suppressedCount).toBe(2);
  });
});

describe('data quality', () => {
  it('flags only published records that break a rule', async () => {
    const report = await loadDataQuality(db, { now: NOW });
    expect(report.publishedRecords).toBe(7);

    const keys = report.issues.map((issue) => issue.key).sort();
    expect(keys).toEqual(
      [
        'expired_still_published',
        'missing_amount',
        'missing_deadline',
        'missing_eligibility',
        'missing_source',
      ].sort(),
    );

    const deadline = report.issues.find((issue) => issue.key === 'missing_deadline');
    expect(deadline?.count).toBe(1);
    expect(deadline?.samples[0]?.title).toBe('Incomplete Programme');
  });
});

describe('report exports', () => {
  it('exports the public catalogue with a BOM and a neutralised formula cell', async () => {
    const result = await buildExport(db, {
      actor: fixtures.reviewer.actor,
      report: 'catalogue',
      range: MARCH_RANGE,
      now: NOW,
    });
    if (!result.ok) throw new Error(result.error);

    expect(result.csv.startsWith('\ufeff')).toBe(true);
    expect(result.csv).toContain('Provider Programme');
    expect(result.csv).not.toContain('Draft Programme');
    expect(result.csv).toContain("'=SUM(A1)");
    expect(result.rowCount).toBe(6);

    const [audit] = await db
      .select({ action: auditEvents.action, metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(eq(auditEvents.action, 'analytics.export'))
      .orderBy(auditEvents.createdAt);
    expect(audit?.action).toBe('analytics.export');
    expect((audit?.metadata as { report?: string }).report).toBe('catalogue');
  });

  it('exports only the actor’s own applications', async () => {
    const result = await buildExport(db, {
      actor: fixtures.userA.actor,
      report: 'applications',
      range: ALL_TIME,
      now: NOW,
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.rowCount).toBe(1);
    expect(result.csv).not.toContain('Applicant B');
  });

  it('refuses an organisation export to a non-member', async () => {
    const result = await buildExport(db, {
      actor: fixtures.userA.actor,
      report: 'organisation-applications',
      range: ALL_TIME,
      organisationSlug: fixtures.orgB.slug,
      now: NOW,
    });
    expect(result).toMatchObject({ ok: false, status: 404 });
  });

  it('refuses platform reports to an ordinary member', async () => {
    const result = await buildExport(db, {
      actor: fixtures.userB.actor,
      report: 'platform-operations',
      range: ALL_TIME,
      now: NOW,
    });
    expect(result).toMatchObject({ ok: false, status: 403 });
  });

  it('rejects an unknown report key', async () => {
    const { parseExportReport } = await import('@/modules/analytics/exports');
    expect(parseExportReport('not-a-report')).toBeNull();
  });
});

describe('reference data', () => {
  it('seeded the currencies the fixtures rely on', async () => {
    const rows = await db.select({ code: currencies.code }).from(currencies);
    expect(rows.map((row) => row.code)).toEqual(expect.arrayContaining(['NGN', 'GHS']));
  });
});
