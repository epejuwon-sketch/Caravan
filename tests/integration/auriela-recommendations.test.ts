import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import {
  applicantProfiles,
  auditEvents,
  eligibilityRequirements,
  fundingProviders,
  opportunities,
  opportunityCategories,
  opportunitySources,
  organisationMembers,
  organisations,
  usageCounters,
  users,
} from '@/server/db/schema';
import type { Actor } from '@/modules/identity/permissions';
import { recommendOpportunities } from '@/modules/auriela/recommendations';
import { answerQuestion } from '@/modules/auriela/chat';
import type { FundingIntelligenceProvider } from '@/modules/auriela/contract';
import { createTestDatabase } from './support';

/**
 * AURIELA's retrieval, matching and eligibility layer against a real database.
 * Every assertion is about what the database holds, so nothing here can pass on a
 * fabricated record or a model's guess.
 */
let client: PGlite;
let db: AppDatabase;

const NOW = new Date('2026-06-01T09:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

let smeOwner: Actor;
let student: Actor;
let organisationId: string;
let otherOrganisationId: string;

const SLUGS = {
  solar: 'rec-solar-grant',
  health: 'rec-health-grant',
  closed: 'rec-closed-grant',
  draft: 'rec-draft-grant',
  big: 'rec-big-award-grant',
  scholarship: 'rec-scholarship',
  otherOrg: 'rec-other-org-grant',
};

async function createUser(email: string) {
  const [row] = await db
    .insert(users)
    .values({
      email,
      displayName: 'Recommendation Test Person',
      passwordHash: 'not-a-real-hash',
      status: 'active',
      platformRole: 'member',
      emailVerifiedAt: NOW,
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row.id;
}

async function createOrganisation(name: string, slugValue: string, ownerId: string) {
  const [row] = await db
    .insert(organisations)
    .values({
      name,
      slug: slugValue,
      type: 'sme',
      countryCode: 'NG',
      createdByUserId: ownerId,
    })
    .returning({ id: organisations.id });
  const id = row!.id;
  await db.insert(organisationMembers).values({
    organisationId: id,
    userId: ownerId,
    role: 'owner',
    status: 'active',
    joinedAt: NOW,
  });
  return id;
}

/** The test database ships the real taxonomy, so reuse a category when it exists. */
async function category(slugValue: string, name: string) {
  const [existing] = await db
    .select({ id: opportunityCategories.id })
    .from(opportunityCategories)
    .where(eq(opportunityCategories.slug, slugValue))
    .limit(1);
  if (existing) return existing.id;

  const [row] = await db
    .insert(opportunityCategories)
    .values({ slug: slugValue, name, sortOrder: 1, isActive: true })
    .returning({ id: opportunityCategories.id });
  return row!.id;
}

async function opportunity(input: {
  slug: string;
  title: string;
  summary: string;
  fundingType: 'grant' | 'scholarship';
  applicantTypes: string[];
  categoryId?: string;
  closesInDays: number | null;
  amount?: string;
  publicationStatus?: 'published' | 'draft';
  requirements?: {
    label: string;
    kind: 'geography' | 'registration' | 'sector';
    structured: Record<string, unknown>;
    mandatory?: boolean;
  }[];
}) {
  const [provider] = await db
    .insert(fundingProviders)
    .values({
      name: `Provider ${input.slug}`,
      slug: `provider-${input.slug}`,
      type: 'foundation',
      countryCode: 'NG',
    })
    .returning({ id: fundingProviders.id });

  const [source] = await db
    .insert(opportunitySources)
    .values({
      providerId: provider!.id,
      name: `Source ${input.slug}`,
      kind: 'official_website',
      url: `https://provider-${input.slug}.example.org/funding`,
      isOfficial: true,
      verificationStatus: 'verified',
      verifiedAt: NOW,
    })
    .returning({ id: opportunitySources.id });

  const [row] = await db
    .insert(opportunities)
    .values({
      slug: input.slug,
      title: input.title,
      summary: input.summary,
      description: `${input.summary} Full description.`,
      fundingType: input.fundingType,
      providerId: provider!.id,
      sourceId: source!.id,
      categoryId: input.categoryId,
      currencyCode: 'NGN',
      amountFixed: input.amount ?? '5000000.00',
      geographicScope: 'national',
      countryCode: 'NG',
      regionCode: 'africa',
      applicantTypes: input.applicantTypes as never,
      closesAt:
        input.closesInDays === null ? null : new Date(NOW.getTime() + input.closesInDays * DAY),
      officialUrl: `https://provider-${input.slug}.example.org/apply`,
      verificationStatus: 'verified',
      publicationStatus: input.publicationStatus ?? 'published',
      lastVerifiedAt: NOW,
      ...(input.publicationStatus === 'draft'
        ? { submittedAt: NOW }
        : { publishedAt: NOW, reviewedAt: NOW, submittedAt: NOW }),
    })
    .returning({ id: opportunities.id });

  for (const [index, requirement] of (input.requirements ?? []).entries()) {
    await db.insert(eligibilityRequirements).values({
      opportunityId: row!.id,
      label: requirement.label,
      kind: requirement.kind,
      structured: requirement.structured,
      isMandatory: requirement.mandatory ?? true,
      sortOrder: index,
    });
  }

  return row!.id;
}

beforeAll(async () => {
  const database = await createTestDatabase();
  client = database.client;
  db = database.db;

  const smeUserId = await createUser('rec-sme@example.org');
  const studentId = await createUser('rec-student@example.org');
  const otherUserId = await createUser('rec-other@example.org');

  organisationId = await createOrganisation('Recommendation SME', 'recommendation-sme', smeUserId);
  otherOrganisationId = await createOrganisation('Other SME', 'recommendation-other', otherUserId);

  smeOwner = {
    userId: smeUserId,
    platformRole: 'member',
    memberships: [{ organisationId, role: 'owner', status: 'active' }],
  };
  student = { userId: studentId, platformRole: 'member', memberships: [] };

  // A registered Nigerian SME with everything the requirements ask for.
  await db.insert(applicantProfiles).values({
    userId: smeUserId,
    applicantType: 'sme',
    countryCode: 'NG',
    registrationStatus: 'registered',
    registrationTypes: ['CAC'],
    foundedYear: 2019,
    businessStage: 'growth',
    matchingEnabled: true,
  });

  // A student profile, used to prove that the viewer's own profile decides.
  await db.insert(applicantProfiles).values({
    userId: studentId,
    applicantType: 'student',
    countryCode: 'NG',
    matchingEnabled: true,
  });

  const climate = await category('climate-environment', 'Climate and environment');
  const health = await category('health', 'Health');
  const education = await category('education', 'Education');

  await opportunity({
    slug: SLUGS.solar,
    title: 'Solar Equipment Grant',
    summary: 'Solar equipment grant for registered Nigerian SMEs.',
    fundingType: 'grant',
    applicantTypes: ['sme'],
    categoryId: climate,
    closesInDays: 30,
    amount: '5000000.00',
    requirements: [
      {
        label: 'Registered in Nigeria',
        kind: 'geography',
        structured: { countryCodes: ['NG'] },
      },
      {
        label: 'Registered business',
        kind: 'registration',
        structured: { registrationTypes: ['CAC'] },
      },
      {
        label: 'Agriculture or climate focus',
        kind: 'sector',
        structured: { sectors: ['Agriculture'] },
        mandatory: false,
      },
    ],
  });

  await opportunity({
    slug: SLUGS.health,
    title: 'Community Health Grant',
    summary: 'Health grant for Nigerian SMEs and NGOs.',
    fundingType: 'grant',
    applicantTypes: ['sme', 'ngo'],
    categoryId: health,
    closesInDays: 90,
    amount: '2500000.00',
    requirements: [
      {
        label: 'Registered in Nigeria',
        kind: 'geography',
        structured: { countryCodes: ['NG'] },
      },
    ],
  });

  await opportunity({
    slug: SLUGS.big,
    title: 'Large Technology Award',
    summary: 'A large award for Nigerian SMEs.',
    fundingType: 'grant',
    applicantTypes: ['sme'],
    closesInDays: 120,
    amount: '500000000.00',
    requirements: [
      {
        label: 'Registered in Nigeria',
        kind: 'geography',
        structured: { countryCodes: ['NG'] },
      },
    ],
  });

  await opportunity({
    slug: SLUGS.closed,
    title: 'Closed Solar Grant',
    summary: 'Closed last week.',
    fundingType: 'grant',
    applicantTypes: ['sme'],
    categoryId: climate,
    closesInDays: -7,
  });

  await opportunity({
    slug: SLUGS.draft,
    title: 'Draft Solar Grant',
    summary: 'Not published.',
    fundingType: 'grant',
    applicantTypes: ['sme'],
    categoryId: climate,
    closesInDays: 30,
    publicationStatus: 'draft',
  });

  await opportunity({
    slug: SLUGS.scholarship,
    title: 'Postgraduate Scholarship',
    summary: 'Scholarship for postgraduate students.',
    fundingType: 'scholarship',
    applicantTypes: ['student'],
    categoryId: education,
    closesInDays: 45,
    amount: '1500000.00',
  });

  // A record in another organisation's world: it is still a public catalogue
  // record, so it may appear, but no private profile of that organisation may.
  await opportunity({
    slug: SLUGS.otherOrg,
    title: 'Other Organisation Grant',
    summary: 'A public grant record unrelated to any one organisation.',
    fundingType: 'grant',
    applicantTypes: ['sme'],
    closesInDays: 20,
  });
}, 90_000);

afterAll(async () => {
  await client.close();
});

describe('AURIELA recommendations with a profile', () => {
  it('assesses every returned record and never returns a draft or a closed record', async () => {
    const outcome = await recommendOpportunities(db, {
      actor: smeOwner,
      question: 'solar grants for SMEs in Nigeria',
      now: NOW,
    });

    expect(outcome.basis).toBe('eligibility');
    expect(outcome.profileState).toBe('ready');
    expect(outcome.recommendations.length).toBeGreaterThan(0);

    const slugs = outcome.recommendations.map((item) => item.slug);
    expect(slugs).toContain(SLUGS.solar);
    expect(slugs).not.toContain(SLUGS.draft);
    expect(slugs).not.toContain(SLUGS.closed);

    // Every card carries an engine verdict, and the labels come from the record.
    for (const item of outcome.recommendations) {
      expect(item.eligibility).not.toBeNull();
      expect(['appears_eligible', 'appears_ineligible', 'insufficient_information']).toContain(
        item.eligibility?.status,
      );
    }

    const solar = outcome.recommendations.find((item) => item.slug === SLUGS.solar);
    expect(solar?.eligibility?.status).toBe('appears_eligible');
    expect(solar?.eligibility?.satisfied).toContain('Registered in Nigeria');
    expect(solar?.eligibility?.satisfied).toContain('Registered business');
    expect(solar?.reasons[0]).toBe('Appears eligible on the requirements CARAVAN could check.');
  });

  it('does not rank a record higher because its award is larger', async () => {
    const outcome = await recommendOpportunities(db, {
      actor: smeOwner,
      question: 'grants for SMEs in Nigeria',
      now: NOW,
    });

    const big = outcome.recommendations.find((item) => item.slug === SLUGS.big);
    const solar = outcome.recommendations.find((item) => item.slug === SLUGS.solar);
    expect(big).toBeDefined();
    expect(solar).toBeDefined();
    // Both are eligible; the order is decided by sector match and deadline, and the
    // ₦500m record must not lead on the strength of its amount alone.
    expect(outcome.recommendations.indexOf(big!)).toBeGreaterThan(
      outcome.recommendations.indexOf(solar!),
    );
  });

  it('uses the viewer’s own profile and never another user’s', async () => {
    const asStudent = await recommendOpportunities(db, {
      actor: student,
      question: 'scholarships for students',
      now: NOW,
    });

    const scholarship = asStudent.recommendations.find((item) => item.slug === SLUGS.scholarship);
    expect(scholarship?.eligibility?.status).toBe('appears_eligible');

    // The SME owner is eligible for the solar grant; the student must not inherit
    // that verdict, because it was computed from a profile they do not own.
    const asStudentGrants = await recommendOpportunities(db, {
      actor: student,
      question: 'grants for SMEs in Nigeria',
      now: NOW,
    });
    const solar = asStudentGrants.recommendations.find((item) => item.slug === SLUGS.solar);
    expect(solar?.eligibility?.status).toBe('appears_ineligible');
  });

  it('refuses to read an organisation profile the viewer does not belong to', async () => {
    const outcome = await recommendOpportunities(db, {
      actor: student,
      question: 'grants for SMEs in Nigeria',
      organisationId: otherOrganisationId,
      now: NOW,
    });

    // A refusal is treated as "no profile", so nothing private leaks and the
    // answer is still a real catalogue search.
    expect(outcome.profileState).toBe('no_profile');
    expect(outcome.basis).toBe('catalogue');
    expect(outcome.recommendations.every((item) => item.eligibility === null)).toBe(true);
  });

  it('falls back to catalogue search when the profile has matching switched off', async () => {
    const [profile] = await db
      .select({ id: applicantProfiles.id })
      .from(applicantProfiles)
      .where(eq(applicantProfiles.userId, smeOwner.userId));
    await db
      .update(applicantProfiles)
      .set({ matchingEnabled: false })
      .where(eq(applicantProfiles.id, profile!.id));

    const outcome = await recommendOpportunities(db, {
      actor: smeOwner,
      question: 'grants for SMEs in Nigeria',
      now: NOW,
    });

    expect(outcome.profileState).toBe('matching_disabled');
    expect(outcome.basis).toBe('catalogue');
    expect(outcome.recommendations.length).toBeGreaterThan(0);
    expect(outcome.recommendations.every((item) => item.eligibility === null)).toBe(true);

    await db
      .update(applicantProfiles)
      .set({ matchingEnabled: true })
      .where(eq(applicantProfiles.id, profile!.id));
  });

  it('applies a stated deadline window and a stated award floor', async () => {
    const deadline = await recommendOpportunities(db, {
      actor: smeOwner,
      question: 'grants for SMEs in Nigeria closing in the next 30 days',
      now: NOW,
    });
    expect(deadline.recommendations.every((item) => item.slug !== SLUGS.big)).toBe(true);
    expect(deadline.appliedFilters.join(' ')).toContain('Closing within 30 days');

    const floor = await recommendOpportunities(db, {
      actor: smeOwner,
      question: 'grants for SMEs in Nigeria of at least ₦100m',
      now: NOW,
    });
    expect(floor.recommendations.map((item) => item.slug)).toContain(SLUGS.big);
    expect(floor.recommendations.map((item) => item.slug)).not.toContain(SLUGS.health);
  });

  it('asks for one detail rather than searching on nothing', async () => {
    const outcome = await recommendOpportunities(db, {
      actor: smeOwner,
      question: 'I need funding',
      now: NOW,
    });

    expect(outcome.strategy).toBe('clarification');
    expect(outcome.clarification).toBeTruthy();
    expect(outcome.recommendations).toEqual([]);
  });

  it('reports honestly when nothing matches', async () => {
    const outcome = await recommendOpportunities(db, {
      actor: smeOwner,
      question: 'scholarships for students in Kenya',
      now: NOW,
    });

    expect(outcome.matched).toBe(false);
    expect(outcome.strategy).toBe('no_match');
    expect(outcome.recommendations).toEqual([]);
  });
});

describe('AURIELA answers with recommendations', () => {
  function countingProvider(): { provider: FundingIntelligenceProvider; calls: () => number } {
    let calls = 0;
    return {
      calls: () => calls,
      provider: {
        id: 'gemini',
        model: 'test-model',
        async answer(_context, request) {
          calls += 1;
          const first = request.records[0];
          return {
            ok: true,
            model: 'test-model',
            latencyMs: 5,
            usage: { totalTokens: 10 },
            answer: {
              answer: `I ranked ${request.records.length} record(s).`,
              facts: first
                ? [{ opportunityId: first.opportunityId, statement: `${first.title} is verified.` }]
                : [],
              sourceNotes: [],
              suggestions: ['Check the official page.'],
              unknowns: [],
              clarification: null,
              citations: first ? [first] : [],
              droppedCitations: 0,
            },
          };
        },
      },
    };
  }

  it('sends the ranking to the model and stores the same ranking with the answer', async () => {
    const { provider, calls } = countingProvider();

    const outcome = await answerQuestion({
      db,
      actor: smeOwner,
      question: 'solar grants for SMEs in Nigeria',
      conversationId: null,
      provider,
      now: NOW,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(calls()).toBe(1);

    const answer = outcome.message.answer;
    expect(answer?.mode).toBe('ai');
    expect(answer?.recommendations?.length).toBeGreaterThan(0);
    expect(answer?.recommendations?.[0]?.eligibility).not.toBeNull();
    // Every recommendation is also a citation the model may use.
    const citationIds = new Set(answer?.citations.map((citation) => citation.opportunityId));
    for (const recommendation of answer?.recommendations ?? []) {
      expect(citationIds.has(recommendation.opportunityId)).toBe(true);
    }
  });

  it('does not charge a turn for a catalogue search when no provider is configured', async () => {
    const before = await db
      .select({ used: usageCounters.used })
      .from(usageCounters)
      .where(eq(usageCounters.metric, 'auriela_turns'));

    const outcome = await answerQuestion({
      db,
      actor: smeOwner,
      question: 'solar grants for SMEs in Nigeria',
      conversationId: null,
      availability: { available: false, reason: 'provider_not_configured' },
      now: NOW,
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.message.answer?.mode).toBe('catalogue');

    const after = await db
      .select({ used: usageCounters.used })
      .from(usageCounters)
      .where(eq(usageCounters.metric, 'auriela_turns'));
    expect(after.map((row) => row.used)).toEqual(before.map((row) => row.used));

    const [audit] = await db
      .select({ action: auditEvents.action })
      .from(auditEvents)
      .where(eq(auditEvents.action, 'auriela.catalogue_answer'));
    expect(audit).toBeDefined();
  });
});
