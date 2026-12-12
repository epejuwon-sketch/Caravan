import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import type { AppDatabase } from '@/server/db/types';
import {
  auditEvents,
  aurielaConversations,
  aurielaMessages,
  countries,
  fundingProviders,
  opportunities,
  opportunitySources,
  organisationMembers,
  organisations,
  users,
} from '@/server/db/schema';
import type { Actor } from '@/modules/identity/permissions';
import { retrieveOpportunities } from '@/modules/auriela/retrieval';
import { answerQuestion } from '@/modules/auriela/chat';
import {
  createConversation,
  deleteConversation,
  listConversations,
  loadConversation,
} from '@/modules/auriela/conversations';
import type {
  AurielaProviderResult,
  FundingIntelligenceProvider,
  RetrievedRecord,
} from '@/modules/auriela/contract';
import { createTestDatabase } from './support';

let client: PGlite;
let db: AppDatabase;

const NOW = new Date('2026-06-01T09:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

let owner: Actor;
let other: Actor;
let organisationId: string;
let grantId: string;

type OpportunityFixture = {
  slug: string;
  title: string;
  summary: string;
  fundingType: 'grant' | 'loan' | 'scholarship';
  applicantTypes: string[];
  publicationStatus: 'published' | 'draft' | 'in_review';
  verificationStatus: 'verified' | 'unverified';
  closesInDays: number | null;
  countryCode?: string;
};

const FIXTURES: OpportunityFixture[] = [
  {
    slug: 'solar-sme-grant',
    title: 'Solar SME Grant',
    summary: 'Capital grant for solar mini-grid SMEs in Nigeria.',
    fundingType: 'grant',
    applicantTypes: ['sme', 'startup'],
    publicationStatus: 'published',
    verificationStatus: 'verified',
    closesInDays: 30,
  },
  {
    slug: 'ngo-community-grant',
    title: 'Community NGO Grant',
    summary: 'Grant for NGOs running community health programmes in Nigeria.',
    fundingType: 'grant',
    applicantTypes: ['ngo', 'nonprofit'],
    publicationStatus: 'published',
    verificationStatus: 'verified',
    closesInDays: 60,
  },
  {
    slug: 'draft-grant',
    title: 'Draft Solar Grant',
    summary: 'Not published yet.',
    fundingType: 'grant',
    applicantTypes: ['sme'],
    publicationStatus: 'draft',
    verificationStatus: 'verified',
    closesInDays: 30,
  },
  {
    slug: 'unverified-grant',
    title: 'Unverified Solar Grant',
    summary: 'Awaiting verification.',
    fundingType: 'grant',
    applicantTypes: ['sme'],
    publicationStatus: 'in_review',
    verificationStatus: 'unverified',
    closesInDays: 30,
  },
  {
    slug: 'expired-grant',
    title: 'Expired Solar Grant',
    summary: 'Closed last month.',
    fundingType: 'grant',
    applicantTypes: ['sme'],
    publicationStatus: 'published',
    verificationStatus: 'verified',
    closesInDays: -5,
  },
  {
    slug: 'kenyan-scholarship',
    title: 'Kenyan Scholarship',
    summary: 'Scholarship for Kenyan students.',
    fundingType: 'scholarship',
    applicantTypes: ['student'],
    publicationStatus: 'published',
    verificationStatus: 'verified',
    closesInDays: 90,
    countryCode: 'KE',
  },
];

async function createUser(email: string, role: Actor['platformRole'] = 'member') {
  const [row] = await db
    .insert(users)
    .values({
      email,
      displayName: 'AURIELA Test Person',
      passwordHash: 'not-a-real-hash',
      status: 'active',
      platformRole: role,
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row;
}

async function insertFixture(fixture: OpportunityFixture) {
  const [provider] = await db
    .insert(fundingProviders)
    .values({
      name: `Provider ${fixture.slug}`,
      slug: `provider-${fixture.slug}`,
      type: 'foundation',
      countryCode: fixture.countryCode ?? 'NG',
    })
    .returning({ id: fundingProviders.id });

  const [source] = await db
    .insert(opportunitySources)
    .values({
      providerId: provider?.id,
      name: `Source ${fixture.slug}`,
      kind: 'official_website',
      url: `https://provider-${fixture.slug}.example.org/funding`,
      isOfficial: true,
      verificationStatus: 'verified',
      verifiedAt: NOW,
    })
    .returning({ id: opportunitySources.id });

  const [row] = await db
    .insert(opportunities)
    .values({
      slug: fixture.slug,
      title: fixture.title,
      summary: fixture.summary,
      description: `${fixture.summary} Full description for retrieval.`,
      fundingType: fixture.fundingType,
      providerId: provider?.id,
      sourceId: source?.id,
      currencyCode: 'NGN',
      amountFixed: '5000000.00',
      geographicScope: 'national',
      countryCode: fixture.countryCode ?? 'NG',
      regionCode: fixture.countryCode === 'KE' ? 'africa' : 'africa',
      applicantTypes: fixture.applicantTypes as never,
      closesAt:
        fixture.closesInDays === null ? null : new Date(NOW.getTime() + fixture.closesInDays * DAY),
      officialUrl: `https://provider-${fixture.slug}.example.org/apply`,
      verificationStatus: fixture.verificationStatus,
      publicationStatus: fixture.publicationStatus,
      ...(fixture.verificationStatus === 'verified' ? { lastVerifiedAt: NOW } : {}),
      ...(fixture.publicationStatus === 'published'
        ? { publishedAt: NOW, reviewedAt: NOW, submittedAt: NOW }
        : { submittedAt: NOW }),
    })
    .returning({ id: opportunities.id });

  return row!.id;
}

/** A provider double that answers from the records it was given, like the real one must. */
function fakeProvider(
  behaviour: 'answer' | 'fail' | 'invent-citation' = 'answer',
): FundingIntelligenceProvider {
  return {
    id: 'gemini',
    model: 'test-model',
    async answer(_context, request): Promise<AurielaProviderResult> {
      if (behaviour === 'fail') {
        return {
          ok: false,
          code: 'provider_timeout',
          message: 'The funding intelligence provider took too long to answer.',
          retryable: true,
        };
      }

      const first: RetrievedRecord | undefined = request.records[0];
      const fact = first
        ? {
            opportunityId: behaviour === 'invent-citation' ? 'not-retrieved' : first.opportunityId,
            statement: `${first.title} is listed with a verified record.`,
          }
        : null;

      return {
        ok: true,
        model: 'test-model',
        latencyMs: 12,
        usage: { totalTokens: 42 },
        answer: {
          answer: first
            ? `I found ${request.records.length} matching record(s).`
            : 'No published, verified, non-expired record matched this question.',
          facts: fact ? [fact] : [],
          sourceNotes: [],
          suggestions: ['Read the official page before applying.'],
          unknowns: first ? [] : ['No matching record was found.'],
          clarification: null,
          citations: behaviour === 'answer' && first ? [first] : [],
          droppedCitations: 0,
        },
      };
    },
  };
}

beforeAll(async () => {
  const database = await createTestDatabase();
  client = database.client;
  db = database.db;

  const ownerRow = await createUser('auriela-owner@example.org');
  const otherRow = await createUser('auriela-other@example.org');

  const [organisation] = await db
    .insert(organisations)
    .values({
      name: 'AURIELA Test Org',
      slug: 'auriela-test-org',
      type: 'ngo',
      countryCode: 'NG',
      createdByUserId: ownerRow.id,
    })
    .returning({ id: organisations.id });
  organisationId = organisation!.id;

  await db.insert(organisationMembers).values({
    organisationId,
    userId: ownerRow.id,
    role: 'owner',
    status: 'active',
    joinedAt: NOW,
  });

  owner = {
    userId: ownerRow.id,
    platformRole: 'member',
    memberships: [{ organisationId, role: 'owner', status: 'active' }],
  };
  other = { userId: otherRow.id, platformRole: 'member', memberships: [] };

  for (const fixture of FIXTURES) {
    const id = await insertFixture(fixture);
    if (fixture.slug === 'solar-sme-grant') grantId = id;
  }
}, 60_000);

afterAll(async () => {
  await client.close();
});

describe('AURIELA retrieval', () => {
  it('returns only published, verified, non-expired records', async () => {
    const outcome = await retrieveOpportunities(db, 'solar grants', { now: NOW });

    expect(outcome.matched).toBe(true);
    const slugs = outcome.records.map((record) => record.slug);
    expect(slugs).toContain('solar-sme-grant');
    expect(slugs).not.toContain('draft-grant');
    expect(slugs).not.toContain('unverified-grant');
    expect(slugs).not.toContain('expired-grant');
  });

  it('applies country and applicant filters derived from the question', async () => {
    const outcome = await retrieveOpportunities(db, 'grants for NGOs in Nigeria', { now: NOW });

    expect(outcome.intent.countryCodes).toEqual(['NG']);
    expect(outcome.intent.applicantTypes).toEqual(expect.arrayContaining(['ngo']));
    expect(outcome.records.map((record) => record.slug)).toEqual(['ngo-community-grant']);
  });

  it('never returns a record from another country when the question names one', async () => {
    const outcome = await retrieveOpportunities(db, 'scholarships in Kenya', { now: NOW });
    expect(outcome.records.map((record) => record.slug)).toEqual(['kenyan-scholarship']);
  });

  it('reports no match honestly instead of widening to the whole catalogue', async () => {
    const outcome = await retrieveOpportunities(db, 'quantum tunnelling microscopes', { now: NOW });
    expect(outcome.matched).toBe(false);
    expect(outcome.records).toEqual([]);
    expect(outcome.strategy).toBe('no_match');
  });

  it('carries the verification date and official links the interface shows', async () => {
    const outcome = await retrieveOpportunities(db, 'solar grants', { now: NOW });
    const record = outcome.records.find((item) => item.slug === 'solar-sme-grant');
    expect(record?.officialUrl).toContain('solar-sme-grant');
    expect(record?.lastVerifiedAt).toBe(NOW.toISOString());
    expect(record?.verificationStatus).toBe('verified');
  });
});

describe('AURIELA conversations', () => {
  it('stores a question and a grounded answer, and audits both', async () => {
    const outcome = await answerQuestion({
      db,
      actor: owner,
      question: 'Which solar grants exist for SMEs in Nigeria?',
      conversationId: null,
      provider: fakeProvider('answer'),
      now: NOW,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const loaded = await loadConversation(db, owner, outcome.conversationId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    expect(loaded.conversation.messages).toHaveLength(2);
    expect(loaded.conversation.messages[0]?.role).toBe('user');
    expect(loaded.conversation.messages[1]?.role).toBe('assistant');
    expect(loaded.conversation.messages[1]?.answer?.citations.length).toBeGreaterThan(0);
    expect(loaded.conversation.messages[1]?.model).toBe('test-model');

    const audit = await db
      .select({ action: auditEvents.action, metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.entityId, outcome.conversationId),
          eq(auditEvents.action, 'auriela.answer_generated'),
        ),
      );

    expect(audit).toHaveLength(1);
    const metadata = audit[0]?.metadata as { citations?: string[]; provider?: string };
    expect(metadata.provider).toBe('gemini');
    expect(metadata.citations?.length).toBeGreaterThan(0);
  });

  it('reports the allowance the turn was charged against', async () => {
    const first = await answerQuestion({
      db,
      actor: owner,
      question: 'Which solar grants exist for SMEs in Nigeria?',
      conversationId: null,
      provider: fakeProvider('answer'),
      now: NOW,
    });

    expect(first.ok).toBe(true);
    if (!first.ok) return;
    // Earlier tests in this file charge the same monthly counter, so only the
    // increment is asserted.
    expect(first.allowance.used).toBeGreaterThan(0);
    expect(first.allowance.limit).toBeGreaterThan(0);

    // A second turn in the same conversation is charged against the same counter,
    // which is the figure the floating panel prints.
    const second = await answerQuestion({
      db,
      actor: owner,
      question: 'And what about NGOs?',
      conversationId: first.conversationId,
      provider: fakeProvider('answer'),
      now: NOW,
    });

    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.allowance.used).toBe(first.allowance.used + 1);
    expect(second.allowance.limit).toBe(first.allowance.limit);
  });

  it('stores no assistant turn when the provider fails', async () => {
    const outcome = await answerQuestion({
      db,
      actor: owner,
      question: 'Which grants are open?',
      conversationId: null,
      provider: fakeProvider('fail'),
      now: NOW,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe('provider_timeout');
    expect(outcome.conversationId).toBeDefined();

    const loaded = await loadConversation(db, owner, outcome.conversationId as string);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.conversation.messages).toHaveLength(1);
    expect(loaded.conversation.messages[0]?.role).toBe('user');
  });

  it('refuses to read or write another person’s conversation', async () => {
    const created = await createConversation(db, {
      actor: owner,
      question: 'Private question',
      now: NOW,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const stolen = await loadConversation(db, other, created.conversation.id);
    expect(stolen.ok).toBe(false);
    if (stolen.ok) return;
    expect(stolen.code).toBe('not_found');

    const write = await answerQuestion({
      db,
      actor: other,
      question: 'Let me in',
      conversationId: created.conversation.id,
      provider: fakeProvider('answer'),
      now: NOW,
    });
    expect(write.ok).toBe(false);
    if (write.ok) return;
    expect(write.code).toBe('not_found');

    const rows = await db
      .select({ id: aurielaMessages.id })
      .from(aurielaMessages)
      .where(eq(aurielaMessages.conversationId, created.conversation.id));
    expect(rows).toHaveLength(0);
  });

  it('only lists the caller’s own conversations', async () => {
    const ownerList = await listConversations(db, owner);
    const otherList = await listConversations(db, other);
    expect(ownerList.length).toBeGreaterThan(0);
    expect(otherList).toHaveLength(0);
  });

  it('refuses organisation scope the actor does not belong to', async () => {
    const attempt = await createConversation(db, {
      actor: other,
      question: 'Org scoped question',
      organisationId,
      now: NOW,
    });
    expect(attempt.ok).toBe(false);
    if (attempt.ok) return;
    expect(attempt.code).toBe('forbidden');
  });

  it('accepts organisation scope for an active member and records it', async () => {
    const created = await createConversation(db, {
      actor: owner,
      question: 'Org scoped question',
      organisationId,
      now: NOW,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.conversation.organisationId).toBe(organisationId);
  });

  it('deletes the conversation and every message with it', async () => {
    const outcome = await answerQuestion({
      db,
      actor: owner,
      question: 'Delete me',
      conversationId: null,
      provider: fakeProvider('answer'),
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const deletion = await deleteConversation(db, {
      actor: owner,
      conversationId: outcome.conversationId,
    });
    expect(deletion.ok).toBe(true);

    const remaining = await db
      .select({ id: aurielaMessages.id })
      .from(aurielaMessages)
      .where(eq(aurielaMessages.conversationId, outcome.conversationId));
    expect(remaining).toHaveLength(0);

    const conversation = await db
      .select({ id: aurielaConversations.id })
      .from(aurielaConversations)
      .where(eq(aurielaConversations.id, outcome.conversationId));
    expect(conversation).toHaveLength(0);
  });

  it('drops a citation the model invented and still stores the answer', async () => {
    const outcome = await answerQuestion({
      db,
      actor: owner,
      question: 'Solar grant details',
      conversationId: null,
      provider: fakeProvider('invent-citation'),
      now: NOW,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const answer = outcome.message.answer;
    expect(answer?.facts).toEqual([]);
    expect(answer?.droppedCitations).toBe(1);

    // The invented id is gone, and only records CARAVAN itself retrieved remain.
    const cited = answer?.citations.map((citation) => citation.opportunityId) ?? [];
    expect(cited).not.toContain('not-retrieved');
    expect(cited.length).toBeGreaterThan(0);
    expect(answer?.recommendations?.map((item) => item.opportunityId)).toEqual(cited);
  });

  it('answers from the catalogue, and says so, when no provider is configured', async () => {
    const outcome = await answerQuestion({
      db,
      actor: owner,
      question: 'grants for SMEs in Nigeria',
      conversationId: null,
      availability: { available: false, reason: 'provider_not_configured' },
      now: NOW,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const answer = outcome.message.answer;
    expect(answer?.mode).toBe('catalogue');
    // The limitation is stated, not hidden, and nothing is attributed to a model.
    expect(answer?.answer).toContain('no AI provider is configured');
    expect(outcome.message.provider).toBe('catalogue');
    // Real records, from the same visibility rule the catalogue uses.
    expect(answer?.recommendations?.length).toBeGreaterThan(0);
    const slugs = answer?.recommendations?.map((item) => item.slug) ?? [];
    expect(slugs).toContain('solar-sme-grant');
    expect(slugs).not.toContain('draft-grant');
    expect(slugs).not.toContain('unverified-grant');
    expect(slugs).not.toContain('expired-grant');
    // No profile exists for this actor, so no eligibility verdict may be claimed.
    expect(answer?.recommendations?.every((item) => item.eligibility === null)).toBe(true);
  });

  it('still refuses a pinned explanation when no provider is configured', async () => {
    const outcome = await answerQuestion({
      db,
      actor: owner,
      question: 'Why does this match?',
      conversationId: null,
      availability: { available: false, reason: 'provider_not_configured' },
      matchContext: {
        opportunityId: grantId,
        opportunityTitle: 'Solar SME Grant',
        outcome: 'meets',
        score: 100,
        requirements: [],
        suggestedProfileFields: [],
      },
      now: NOW,
    });

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe('provider_not_configured');
  });

  it('rejects an empty question without creating anything', async () => {
    const outcome = await answerQuestion({
      db,
      actor: owner,
      question: '   ',
      conversationId: null,
      provider: fakeProvider('answer'),
      now: NOW,
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.code).toBe('invalid_input');
  });
});

describe('AURIELA rate limiting', () => {
  it('stops after the per-user message budget and audits the refusal', async () => {
    const limited = { ...owner, userId: (await createUser('auriela-rate@example.org')).id };
    let lastCode = '';
    let conversationId: string | null = null;

    for (let index = 0; index < 21; index += 1) {
      const outcome = await answerQuestion({
        db,
        actor: limited,
        question: `Question ${index}`,
        conversationId,
        provider: fakeProvider('answer'),
        now: NOW,
      });
      if (outcome.ok) {
        conversationId = outcome.conversationId;
      } else {
        lastCode = outcome.code;
        break;
      }
    }

    expect(lastCode).toBe('rate_limited');

    const audit = await db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.actorUserId, limited.userId),
          eq(auditEvents.action, 'auriela.rate_limited'),
        ),
      );
    expect(audit.length).toBeGreaterThan(0);
  }, 60_000);
});

describe('AURIELA retrieval isolation', () => {
  it('returns the same records for two users, and nothing user-specific', async () => {
    const forOwner = await retrieveOpportunities(db, 'solar grants', { now: NOW });
    const forOther = await retrieveOpportunities(db, 'solar grants', { now: NOW });

    expect(forOwner.records.map((record) => record.opportunityId)).toEqual(
      forOther.records.map((record) => record.opportunityId),
    );
    expect(forOwner.records.some((record) => record.opportunityId === grantId)).toBe(true);
    expect(await db.select().from(countries).limit(1)).not.toHaveLength(0);
  });
});
