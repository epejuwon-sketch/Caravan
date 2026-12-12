import { and, eq } from 'drizzle-orm';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthorisationError, type Actor } from '@/modules/identity/permissions';
import { hashPassword } from '@/modules/identity/password';
import {
  createOpportunityDraft,
  getStaffOpportunity,
  reviewOpportunity,
  setEligibilityRequirements,
  submitOpportunityForReview,
  verifyOpportunity,
} from '@/modules/opportunities/admin-service';
import { enqueueJob, listDueSources, runJob } from '@/modules/ingestion/jobs';
import {
  getCandidate,
  listCandidates,
  mergeCandidateIntoOpportunity,
  promoteCandidate,
  rejectCandidate,
} from '@/modules/ingestion/review';
import { createSource } from '@/modules/sources/service';
import type { RawResponse, Transport } from '@/modules/ingestion/retrieval';
import type { LookupFn } from '@/modules/ingestion/url-safety';
import {
  auditEvents,
  fundingProviders,
  ingestionCandidates,
  ingestionJobs,
  opportunities,
  opportunityCategories,
  sourceRetrievals,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

let client: PGlite;
let db: AppDatabase;
let counter = 0;
let providerId: string;
let categoryId: string;

const owner: Actor = { userId: '', platformRole: 'owner', memberships: [] };
const member: Actor = { userId: '', platformRole: 'member', memberships: [] };

const publicLookup: LookupFn = async () => [{ address: '93.184.216.34', family: 4 }];

function feedTransport(payload: unknown, status = 200): Transport {
  return async (): Promise<RawResponse> => ({
    status,
    headers: { 'content-type': 'application/json' },
    body: Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload)),
  });
}

async function createUser(role: 'owner' | 'member'): Promise<string> {
  counter += 1;
  const [row] = await db
    .insert(users)
    .values({
      email: `ingest-staff-${counter}@example.test`,
      displayName: `Ingest Staff ${counter}`,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      platformRole: role,
      emailVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row.id;
}

async function makeSource(overrides: Record<string, unknown> = {}): Promise<string> {
  counter += 1;
  const created = await createSource(db, {
    actor: owner,
    values: {
      name: `Ingest source ${counter}`,
      kind: 'official_portal',
      url: `https://grants.example.org/${counter}/feed.json`,
      accessMethod: 'json_feed',
      countryCode: 'NG',
      minIntervalMinutes: 60,
      ...overrides,
    },
  });
  if (!created.ok) throw new Error(created.message);
  return created.id;
}

/** Runs one source end to end and returns its job id and summary. */
async function runSource(
  sourceId: string,
  transport: Transport,
  options: { ignoreInterval?: boolean } = {},
) {
  const enqueued = await enqueueJob(db, {
    actor: owner,
    sourceId,
    ignoreInterval: options.ignoreInterval ?? true,
  });
  if (!enqueued.ok) throw new Error(enqueued.message);

  const summary = await runJob(db, {
    actor: owner,
    jobId: enqueued.jobId,
    options: { transport, lookup: publicLookup },
  });

  return { jobId: enqueued.jobId, summary };
}

const FEED = {
  items: [
    {
      id: 'sme-2027',
      title: 'SME Growth Grant 2027',
      url: 'https://grants.example.org/sme-2027',
      summary: 'A matching grant for registered Nigerian SMEs.',
      amount: 'NGN 5,000,000',
      deadline: '2027-03-31',
      provider: 'Example Funding Provider',
    },
    {
      id: 'agri-2027',
      title: 'Agriculture Development Fund',
      url: 'https://grants.example.org/agri-2027',
      amount: 'NGN 2,000,000',
    },
  ],
};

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

  const [category] = await db
    .select({ id: opportunityCategories.id })
    .from(opportunityCategories)
    .limit(1);
  if (!category) throw new Error('seeded category was not found');
  categoryId = category.id;
});

afterAll(async () => {
  await client.close();
});

describe('ingestion runs', () => {
  it('turns a feed into review candidates and publishes nothing', async () => {
    const before = await db
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(eq(opportunities.publicationStatus, 'published'));

    const sourceId = await makeSource();
    const { summary } = await runSource(sourceId, feedTransport(FEED));

    expect('ok' in summary).toBe(false);
    if ('ok' in summary) return;
    expect(summary.outcome).toBe('succeeded');
    expect(summary.recordsFound).toBe(2);
    expect(summary.recordsCreated).toBe(2);

    const candidates = await listCandidates(db, { actor: owner, sourceId });
    expect(candidates).toHaveLength(2);
    expect(candidates.every((candidate) => candidate.status === 'pending_review')).toBe(true);

    const after = await db
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(eq(opportunities.publicationStatus, 'published'));
    expect(after).toHaveLength(before.length);
  });

  it('records the retrieval attempt and the source outcome', async () => {
    const sourceId = await makeSource();
    const { summary } = await runSource(sourceId, feedTransport(FEED));

    const retrievals = await db
      .select({ outcome: sourceRetrievals.outcome })
      .from(sourceRetrievals)
      .where(eq(sourceRetrievals.sourceId, sourceId));
    expect(retrievals).toHaveLength(1);
    expect(retrievals[0]?.outcome).toBe('succeeded');

    const jobs = await db
      .select({ status: ingestionJobs.status })
      .from(ingestionJobs)
      .where(eq(ingestionJobs.sourceId, sourceId));
    expect(jobs[0]?.status).toBe('completed');
    expect('ok' in summary).toBe(false);
  });

  it('does not queue the same record twice across runs', async () => {
    const sourceId = await makeSource();
    await runSource(sourceId, feedTransport(FEED));
    const second = await runSource(sourceId, feedTransport(FEED));

    if ('ok' in second.summary) throw new Error(second.summary.message);
    expect(second.summary.recordsFound).toBe(2);
    expect(second.summary.recordsCreated).toBe(0);
    expect(second.summary.recordsSkipped).toBe(2);

    const candidates = await listCandidates(db, { actor: owner, sourceId });
    expect(candidates).toHaveLength(2);
  });

  it('flags a record that matches a published opportunity', async () => {
    const sourceId = await makeSource();

    const draft = await createOpportunityDraft(db, {
      actor: owner,
      values: {
        slug: `existing-opportunity-${(counter += 1)}`,
        title: 'SME Growth Grant 2027',
        summary: 'An opportunity that already exists in the catalogue for duplicate testing.',
        fundingType: 'grant',
        categoryId,
        providerId,
        currencyCode: 'NGN',
        amountMin: '5000000',
        amountMax: '5000000',
        geographicScope: 'national',
        countryCode: 'NG',
        applicantTypes: ['sme'],
        officialUrl: 'https://grants.example.org/sme-2027',
        closesAt: new Date('2027-03-31T17:00:00Z'),
        deadlineTimezone: 'Africa/Lagos',
      },
    });
    if (!draft.ok) throw new Error(draft.message);

    await runSource(sourceId, feedTransport(FEED));

    const candidates = await listCandidates(db, { actor: owner, sourceId });
    const duplicate = candidates.find((candidate) => candidate.duplicateOfOpportunityId);
    expect(duplicate?.duplicateOfOpportunityId).toBe(draft.id);
    expect(duplicate?.duplicateStrength).toBe('canonical_url');
  });

  it('records a failed retrieval without queueing anything', async () => {
    const sourceId = await makeSource();
    const { summary } = await runSource(sourceId, feedTransport('<html>Not found</html>', 404));

    if ('ok' in summary) throw new Error(summary.message);
    expect(summary.outcome).toBe('failed');
    expect(summary.error).toContain('404');

    const candidates = await listCandidates(db, { actor: owner, sourceId });
    expect(candidates).toHaveLength(0);
  });

  it('refuses to run an inactive source', async () => {
    const sourceId = await makeSource({ isActive: false });
    const result = await enqueueJob(db, { actor: owner, sourceId, ignoreInterval: true });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('conflict');
  });

  it('refuses a manual source', async () => {
    const sourceId = await makeSource({ accessMethod: 'manual' });
    const result = await enqueueJob(db, { actor: owner, sourceId, ignoreInterval: true });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('conflict');
  });

  it('respects the minimum interval unless a reviewer overrides it', async () => {
    const sourceId = await makeSource({ minIntervalMinutes: 600 });
    await runSource(sourceId, feedTransport(FEED));

    const blocked = await enqueueJob(db, { actor: owner, sourceId });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.code).toBe('rate_limited');

    const override = await enqueueJob(db, { actor: owner, sourceId, ignoreInterval: true });
    expect(override.ok).toBe(true);
  });

  it('refuses an ordinary member', async () => {
    const sourceId = await makeSource();
    await expect(
      enqueueJob(db, { actor: member, sourceId, ignoreInterval: true }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });

  it('lists only sources that are due', async () => {
    const sourceId = await makeSource({ minIntervalMinutes: 600 });
    await runSource(sourceId, feedTransport(FEED));

    const due = await listDueSources(db, { limit: 25 });
    expect(due.some((source) => source.id === sourceId)).toBe(false);
  });

  it('audits every run', async () => {
    const sourceId = await makeSource();
    const { jobId } = await runSource(sourceId, feedTransport(FEED));

    const events = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(and(eq(auditEvents.entityType, 'ingestion_job'), eq(auditEvents.entityId, jobId)));
    expect(events.length).toBeGreaterThan(0);
  });
});

describe('review queue decisions', () => {
  async function pendingCandidate(): Promise<string> {
    const sourceId = await makeSource();
    await runSource(sourceId, feedTransport(FEED));
    const [candidate] = await listCandidates(db, { actor: owner, sourceId });
    if (!candidate) throw new Error('no candidate was queued');
    return candidate.id;
  }

  it('imports a candidate as a draft that is still unpublished', async () => {
    const candidateId = await pendingCandidate();
    const result = await promoteCandidate(db, {
      actor: owner,
      candidateId,
      values: {
        title: 'SME Growth Grant 2027',
        fundingType: 'grant',
        providerId,
        categoryId,
        summary: 'A matching grant for registered Nigerian SMEs, as published by the provider.',
        currencyCode: 'NGN',
        amountFixed: '5000000',
        closesAt: '2027-03-31T17:00',
        deadlineTimezone: 'Africa/Lagos',
        officialUrl: 'https://grants.example.org/sme-2027',
      },
    });

    if (!result.ok) throw new Error(`${result.message} ${JSON.stringify(result.fieldErrors)}`);
    expect(result.ok).toBe(true);

    const staff = await getStaffOpportunity(db, {
      actor: owner,
      opportunityId: result.opportunityId,
    });
    if ('ok' in staff) throw new Error(staff.message);
    expect(staff.opportunity.publicationStatus).toBe('draft');
    expect(staff.opportunity.verificationStatus).not.toBe('verified');

    const candidate = await getCandidate(db, { actor: owner, candidateId });
    expect(candidate?.status).toBe('promoted');
    expect(candidate?.promotedOpportunityId).toBe(result.opportunityId);
  });

  it('refuses to import the same candidate twice', async () => {
    const candidateId = await pendingCandidate();
    const values = {
      title: 'SME Growth Grant 2027',
      fundingType: 'grant',
      categoryId,
      summary: 'A matching grant for registered Nigerian SMEs, as published by the provider.',
      officialUrl: 'https://grants.example.org/sme-2027',
    };

    const first = await promoteCandidate(db, { actor: owner, candidateId, values });
    expect(first.ok).toBe(true);

    const second = await promoteCandidate(db, { actor: owner, candidateId, values });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe('conflict');
  });

  it('rejects a candidate and keeps the record', async () => {
    const candidateId = await pendingCandidate();
    const result = await rejectCandidate(db, {
      actor: owner,
      candidateId,
      notes: 'Not a funding call.',
    });

    expect(result.ok).toBe(true);
    const candidate = await getCandidate(db, { actor: owner, candidateId });
    expect(candidate?.status).toBe('rejected');
    expect(candidate?.reviewNotes).toBe('Not a funding call.');
  });

  it('merges a candidate into an existing opportunity without republishing it', async () => {
    const candidateId = await pendingCandidate();

    const draft = await createOpportunityDraft(db, {
      actor: owner,
      values: {
        slug: `merge-target-${(counter += 1)}`,
        title: 'Existing SME support programme',
        summary: 'The record that a duplicate candidate is merged into during review testing.',
        fundingType: 'grant',
        categoryId,
        providerId,
        currencyCode: 'NGN',
        geographicScope: 'national',
        countryCode: 'NG',
        applicantTypes: ['sme'],
        officialUrl: 'https://grants.example.org/existing-sme',
      },
    });
    if (!draft.ok) throw new Error(draft.message);

    const result = await mergeCandidateIntoOpportunity(db, {
      actor: owner,
      candidateId,
      opportunityId: draft.id,
      notes: 'Same programme, different URL.',
    });
    if (!result.ok) throw new Error(`${result.message} ${JSON.stringify(result.fieldErrors)}`);
    expect(result.ok).toBe(true);

    const candidate = await getCandidate(db, { actor: owner, candidateId });
    expect(candidate?.status).toBe('duplicate');
    expect(candidate?.duplicateOfOpportunityId).toBe(draft.id);

    const staff = await getStaffOpportunity(db, { actor: owner, opportunityId: draft.id });
    if ('ok' in staff) throw new Error(staff.message);
    expect(staff.opportunity.publicationStatus).toBe('draft');
    expect(staff.revisions.some((revision) => revision.note?.includes('Same programme'))).toBe(
      true,
    );
  });

  it('lets an imported draft complete the normal lifecycle', async () => {
    const candidateId = await pendingCandidate();
    const promoted = await promoteCandidate(db, {
      actor: owner,
      candidateId,
      values: {
        title: 'SME Growth Grant 2027',
        fundingType: 'grant',
        categoryId,
        providerId,
        summary: 'A matching grant for registered Nigerian SMEs, as published by the provider.',
        currencyCode: 'NGN',
        amountFixed: '5000000',
        closesAt: '2027-03-31T17:00',
        deadlineTimezone: 'Africa/Lagos',
        officialUrl: 'https://grants.example.org/sme-2027',
      },
    });
    if (!promoted.ok)
      throw new Error(`${promoted.message} ${JSON.stringify(promoted.fieldErrors)}`);

    const id = promoted.opportunityId;

    // Publishing requires stated eligibility; an imported record has none of its own.
    const eligibility = await setEligibilityRequirements(db, {
      actor: owner,
      opportunityId: id,
      requirements: [
        {
          kind: 'business_stage',
          label: 'Registered Nigerian SME',
          isMandatory: true,
        },
      ],
    });
    if (!eligibility.ok)
      throw new Error(`${eligibility.message} ${JSON.stringify(eligibility.fieldErrors)}`);
    expect(eligibility.ok).toBe(true);

    const submitted = await submitOpportunityForReview(db, { actor: owner, opportunityId: id });
    if (!submitted.ok)
      throw new Error(`${submitted.message} ${JSON.stringify(submitted.fieldErrors)}`);
    expect(submitted.ok).toBe(true);

    const verified = await verifyOpportunity(db, {
      actor: owner,
      opportunityId: id,
      method: 'manual_review',
      notes: 'Checked against the provider page.',
    });
    if (!verified.ok)
      throw new Error(`${verified.message} ${JSON.stringify(verified.fieldErrors)}`);
    expect(verified.ok).toBe(true);

    // In CARAVAN's lifecycle, approving a verified, reviewed opportunity *is*
    // the publish transition; there is no separate publish step.
    const reviewed = await reviewOpportunity(db, {
      actor: owner,
      opportunityId: id,
      decision: 'approve',
      notes: 'Confirmed against the source.',
    });
    if (!reviewed.ok)
      throw new Error(`${reviewed.message} ${JSON.stringify(reviewed.fieldErrors)}`);
    expect(reviewed.ok).toBe(true);

    const staff = await getStaffOpportunity(db, { actor: owner, opportunityId: id });
    if ('ok' in staff) throw new Error(staff.message);
    expect(staff.opportunity.publicationStatus).toBe('published');
  });

  it('refuses review decisions from an ordinary member', async () => {
    const candidateId = await pendingCandidate();
    await expect(rejectCandidate(db, { actor: member, candidateId })).rejects.toBeInstanceOf(
      AuthorisationError,
    );
  });

  it('keeps candidate rows after a decision for the audit trail', async () => {
    const candidateId = await pendingCandidate();
    await rejectCandidate(db, { actor: owner, candidateId });

    const [row] = await db
      .select({ id: ingestionCandidates.id, status: ingestionCandidates.status })
      .from(ingestionCandidates)
      .where(eq(ingestionCandidates.id, candidateId));
    expect(row?.status).toBe('rejected');
  });
});
