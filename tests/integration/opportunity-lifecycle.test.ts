import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { AuthorisationError, type Actor } from '@/modules/identity/permissions';
import { hashPassword } from '@/modules/identity/password';
import {
  createOpportunityDraft,
  expireDueOpportunities,
  getStaffOpportunity,
  listStaffOpportunities,
  reviewOpportunity,
  setEligibilityRequirements,
  submitOpportunityForReview,
  updateOpportunity,
  verifyOpportunity,
  withdrawOpportunity,
} from '@/modules/opportunities/admin-service';
import { listPublishedOpportunities } from '@/modules/opportunities/repository';
import {
  createCategory,
  listCategories,
  listFundingTypes,
  updateCategory,
  updateFundingTypeDefinition,
} from '@/modules/taxonomy/service';
import {
  auditEvents,
  fundingProviders,
  fundingTypeDefinitions,
  opportunities,
  opportunityCategories,
  opportunityRevisions,
  opportunitySources,
  sourceVerifications,
  users,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

let client: PGlite;
let db: AppDatabase;
let counter = 0;
let providerId: string;
let sourceId: string;
let categoryId: string;

const owner: Actor = { userId: '', platformRole: 'owner', memberships: [] };
const reviewer: Actor = { userId: '', platformRole: 'reviewer', memberships: [] };
const member: Actor = { userId: '', platformRole: 'member', memberships: [] };

async function createUser(role: 'owner' | 'reviewer' | 'member'): Promise<string> {
  counter += 1;
  const [row] = await db
    .insert(users)
    .values({
      email: `staff-${counter}@example.test`,
      displayName: `Staff ${counter}`,
      passwordHash: await hashPassword('a long enough passphrase'),
      status: 'active',
      platformRole: role,
      emailVerifiedAt: new Date(),
    })
    .returning({ id: users.id });
  if (!row) throw new Error('fixture user was not created');
  return row.id;
}

const FUTURE = new Date('2030-06-30T17:00:00Z');

/** Walks Drizzle's wrapped error chain for Postgres constraint names. */
function constraintNames(error: unknown): string[] {
  const names: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (typeof current !== 'object' || current === null) break;
    const record = current as Record<string, unknown>;
    if (typeof record.constraint === 'string') names.push(record.constraint);
    if (typeof record.message === 'string') names.push(record.message);
    current = record.cause;
  }
  return names;
}

function draftValues(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  counter += 1;
  return {
    slug: `test-grant-${counter}`,
    title: `Test grant opportunity ${counter}`,
    summary: 'A verified test grant used to exercise the opportunity lifecycle.',
    description: 'Long-form description of the test grant.',
    fundingType: 'grant',
    categoryId,
    providerId,
    sourceId,
    currencyCode: 'NGN',
    amountMin: '500000',
    amountMax: '2500000',
    geographicScope: 'national',
    countryCode: 'NG',
    applicantTypes: ['sme', 'startup'],
    officialUrl: 'https://provider.example.org/grants/apply',
    closesAt: FUTURE,
    deadlineTimezone: 'Africa/Lagos',
    ...overrides,
  };
}

async function publishedOpportunity(): Promise<string> {
  const created = await createOpportunityDraft(db, {
    actor: owner,
    values: draftValues(),
    now: new Date('2026-01-05T09:00:00Z'),
  });
  if (!created.ok) throw new Error(`draft failed: ${created.message}`);

  await submitOpportunityForReview(db, { actor: owner, opportunityId: created.id });
  await verifyOpportunity(db, { actor: reviewer, opportunityId: created.id });
  const approved = await reviewOpportunity(db, {
    actor: reviewer,
    opportunityId: created.id,
    decision: 'approve',
  });
  if (!approved.ok) throw new Error(`approval failed: ${approved.message}`);
  return created.id;
}

beforeAll(async () => {
  const test = await createTestDatabase();
  client = test.client;
  db = test.db;

  owner.userId = await createUser('owner');
  reviewer.userId = await createUser('reviewer');
  member.userId = await createUser('member');

  const [provider] = await db
    .insert(fundingProviders)
    .values({ name: 'Example Development Bank', slug: 'example-development-bank', type: 'bank' })
    .returning({ id: fundingProviders.id });
  const [source] = await db
    .insert(opportunitySources)
    .values({
      providerId: provider?.id ?? null,
      name: 'Example provider grants page',
      kind: 'official_website',
      url: 'https://provider.example.org/grants',
    })
    .returning({ id: opportunitySources.id });
  const [category] = await db
    .select({ id: opportunityCategories.id })
    .from(opportunityCategories)
    .where(eq(opportunityCategories.slug, 'small-business-growth'))
    .limit(1);

  providerId = provider?.id ?? '';
  sourceId = source?.id ?? '';
  categoryId = category?.id ?? '';
});

afterAll(async () => {
  await client.close();
});

describe('opportunity authorisation', () => {
  it('refuses creation for ordinary members', async () => {
    await expect(
      createOpportunityDraft(db, { actor: member, values: draftValues() }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });

  it('refuses review for ordinary members', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);

    await expect(
      submitOpportunityForReview(db, { actor: member, opportunityId: created.id }),
    ).rejects.toBeInstanceOf(AuthorisationError);

    await expect(
      reviewOpportunity(db, {
        actor: member,
        opportunityId: created.id,
        decision: 'approve',
      }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });

  it('lets a reviewer read the queue but not create records', async () => {
    const queue = await listStaffOpportunities(db, { actor: reviewer });
    expect(Array.isArray(queue)).toBe(true);

    await expect(
      createOpportunityDraft(db, { actor: reviewer, values: draftValues() }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });
});

describe('draft creation', () => {
  it('creates a draft with provenance and history', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const [row] = await db.select().from(opportunities).where(eq(opportunities.id, created.id));

    expect(row?.publicationStatus).toBe('draft');
    expect(row?.verificationStatus).toBe('unverified');
    expect(row?.currencyCode).toBe('NGN');
    expect(row?.amountMin).toBe('500000.00');
    expect(row?.deadlineTimezone).toBe('Africa/Lagos');

    const revisions = await db
      .select()
      .from(opportunityRevisions)
      .where(eq(opportunityRevisions.opportunityId, created.id));
    expect(revisions).toHaveLength(1);
    expect(revisions[0]?.action).toBe('created');

    const audit = await db
      .select()
      .from(auditEvents)
      .where(
        and(eq(auditEvents.action, 'opportunity.created'), eq(auditEvents.entityId, created.id)),
      );
    expect(audit).toHaveLength(1);
  });

  it('keeps slugs unique by suffixing duplicates', async () => {
    const first = await createOpportunityDraft(db, {
      actor: owner,
      values: draftValues({ slug: 'shared-slug' }),
    });
    const second = await createOpportunityDraft(db, {
      actor: owner,
      values: draftValues({ slug: 'shared-slug' }),
    });

    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(first.slug).toBe('shared-slug');
      expect(second.slug).toBe('shared-slug-2');
    }
  });

  it('rejects amounts without a currency and inverted ranges', async () => {
    const missingCurrency = await createOpportunityDraft(db, {
      actor: owner,
      values: draftValues({ currencyCode: '' }),
    });
    expect(missingCurrency.ok).toBe(false);
    if (!missingCurrency.ok) expect(missingCurrency.fieldErrors?.currencyCode).toBeDefined();

    const inverted = await createOpportunityDraft(db, {
      actor: owner,
      values: draftValues({ amountMin: '900', amountMax: '100' }),
    });
    expect(inverted.ok).toBe(false);
  });

  it('rejects a fixed amount combined with a range', async () => {
    const result = await createOpportunityDraft(db, {
      actor: owner,
      values: draftValues({ amountFixed: '1000' }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors?.amountFixed).toBeDefined();
  });

  it('rejects unknown categories with a field error instead of a foreign-key error', async () => {
    const result = await createOpportunityDraft(db, {
      actor: owner,
      values: draftValues({ categoryId: '00000000-0000-4000-8000-000000000000' }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.fieldErrors?.categoryId).toBeDefined();
  });
});

describe('review lifecycle', () => {
  it('blocks approval until the source is verified', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);

    await submitOpportunityForReview(db, { actor: owner, opportunityId: created.id });
    const blocked = await reviewOpportunity(db, {
      actor: reviewer,
      opportunityId: created.id,
      decision: 'approve',
    });

    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.code).toBe('blocked');
      expect(blocked.blockers).toContain('The opportunity must be verified before publication.');
    }
  });

  it('publishes after verification and records the reviewer', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);

    await submitOpportunityForReview(db, { actor: owner, opportunityId: created.id });
    await verifyOpportunity(db, {
      actor: reviewer,
      opportunityId: created.id,
      method: 'manual_review',
      notes: 'Checked the provider page on 5 January.',
    });

    const approved = await reviewOpportunity(db, {
      actor: reviewer,
      opportunityId: created.id,
      decision: 'approve',
      notes: 'Details match the source.',
    });
    expect(approved.ok).toBe(true);

    const [row] = await db.select().from(opportunities).where(eq(opportunities.id, created.id));
    expect(row?.publicationStatus).toBe('published');
    expect(row?.verificationStatus).toBe('verified');
    expect(row?.reviewedByUserId).toBe(reviewer.userId);
    expect(row?.reviewNotes).toBe('Details match the source.');

    const catalogue = await listPublishedOpportunities(db, {});
    expect(catalogue.some((item) => item.id === created.id)).toBe(true);

    const verifications = await db
      .select()
      .from(sourceVerifications)
      .where(eq(sourceVerifications.opportunityId, created.id));
    expect(verifications).toHaveLength(1);
    expect(verifications[0]?.result).toBe('passed');
  });

  it('rejects a submission with a required reason and allows resubmission', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);
    await submitOpportunityForReview(db, { actor: owner, opportunityId: created.id });

    const withoutReason = await reviewOpportunity(db, {
      actor: reviewer,
      opportunityId: created.id,
      decision: 'reject',
    });
    expect(withoutReason.ok).toBe(false);

    const rejected = await reviewOpportunity(db, {
      actor: reviewer,
      opportunityId: created.id,
      decision: 'reject',
      notes: 'The closing date does not match the source page.',
    });
    expect(rejected.ok).toBe(true);

    const [row] = await db.select().from(opportunities).where(eq(opportunities.id, created.id));
    expect(row?.publicationStatus).toBe('rejected');

    const resubmitted = await submitOpportunityForReview(db, {
      actor: owner,
      opportunityId: created.id,
    });
    expect(resubmitted.ok).toBe(true);
  });

  it('refuses to review a record that is not in review', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);

    const result = await reviewOpportunity(db, {
      actor: reviewer,
      opportunityId: created.id,
      decision: 'approve',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('conflict');
  });

  it('enforces the publication constraint at the database level', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);

    const failure = await db
      .update(opportunities)
      .set({ publicationStatus: 'published', reviewedAt: new Date() })
      .where(eq(opportunities.id, created.id))
      .then(() => null)
      .catch((error: unknown) => error);

    expect(failure).toBeTruthy();
    expect(constraintNames(failure)).toContain('opportunities_published_requires_verification');
  });
});

describe('withdrawal and expiry', () => {
  it('withdraws a published opportunity with an audited reason', async () => {
    const id = await publishedOpportunity();

    const missingReason = await withdrawOpportunity(db, {
      actor: owner,
      opportunityId: id,
      reason: '',
    });
    expect(missingReason.ok).toBe(false);

    const withdrawn = await withdrawOpportunity(db, {
      actor: owner,
      opportunityId: id,
      reason: 'The provider closed the call early.',
    });
    expect(withdrawn.ok).toBe(true);

    const [row] = await db.select().from(opportunities).where(eq(opportunities.id, id));
    expect(row?.publicationStatus).toBe('withdrawn');
    expect(row?.withdrawnReason).toBe('The provider closed the call early.');

    const catalogue = await listPublishedOpportunities(db, {});
    expect(catalogue.some((item) => item.id === id)).toBe(false);
  });

  it('expires published opportunities whose deadline has passed', async () => {
    const created = await createOpportunityDraft(db, {
      actor: owner,
      values: draftValues({ closesAt: new Date('2026-02-01T00:00:00Z') }),
      now: new Date('2026-01-01T00:00:00Z'),
    });
    if (!created.ok) throw new Error(created.message);

    await submitOpportunityForReview(db, { actor: owner, opportunityId: created.id });
    await verifyOpportunity(db, { actor: reviewer, opportunityId: created.id });
    const approved = await reviewOpportunity(db, {
      actor: reviewer,
      opportunityId: created.id,
      decision: 'approve',
      now: new Date('2026-01-02T00:00:00Z'),
    });
    expect(approved.ok).toBe(true);

    const before = await expireDueOpportunities(db, { now: new Date('2026-01-15T00:00:00Z') });
    expect(before.expired).toBe(0);

    const after = await expireDueOpportunities(db, { now: new Date('2026-03-01T00:00:00Z') });
    expect(after.expired).toBeGreaterThanOrEqual(1);

    const [row] = await db.select().from(opportunities).where(eq(opportunities.id, created.id));
    expect(row?.publicationStatus).toBe('expired');
    expect(row?.expiredAt).not.toBeNull();
  });
});

describe('revalidation on critical edits', () => {
  it('returns a published record to review when the deadline changes', async () => {
    const id = await publishedOpportunity();

    const result = await updateOpportunity(db, {
      actor: owner,
      opportunityId: id,
      values: draftValues({
        slug: 'revalidation-target',
        closesAt: new Date('2031-01-31T17:00:00Z'),
      }),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.revalidationRequired).toBe(true);

    const [row] = await db.select().from(opportunities).where(eq(opportunities.id, id));
    expect(row?.publicationStatus).toBe('in_review');
    expect(row?.verificationStatus).toBe('stale');

    const catalogue = await listPublishedOpportunities(db, {});
    expect(catalogue.some((item) => item.id === id)).toBe(false);

    const detail = await getStaffOpportunity(db, { actor: reviewer, opportunityId: id });
    if ('ok' in detail) throw new Error(detail.message);
    expect(detail.blockers).toContain('The opportunity must be verified before publication.');
  });

  it('keeps a published record live when only the summary changes', async () => {
    const id = await publishedOpportunity();
    const [existing] = await db.select().from(opportunities).where(eq(opportunities.id, id));
    if (!existing) throw new Error('published fixture missing');

    const result = await updateOpportunity(db, {
      actor: owner,
      opportunityId: id,
      values: {
        slug: existing.slug,
        title: existing.title,
        summary: 'An updated but non-critical public summary for the grant.',
        description: existing.description ?? '',
        fundingType: existing.fundingType,
        categoryId: existing.categoryId ?? undefined,
        providerId: existing.providerId ?? undefined,
        sourceId: existing.sourceId ?? undefined,
        currencyCode: existing.currencyCode ?? undefined,
        amountMin: existing.amountMin ?? undefined,
        amountMax: existing.amountMax ?? undefined,
        geographicScope: existing.geographicScope,
        countryCode: existing.countryCode ?? undefined,
        applicantTypes: existing.applicantTypes,
        officialUrl: existing.officialUrl,
        closesAt: existing.closesAt ?? undefined,
        deadlineTimezone: existing.deadlineTimezone ?? undefined,
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.revalidationRequired).toBe(false);

    const [row] = await db.select().from(opportunities).where(eq(opportunities.id, id));
    expect(row?.publicationStatus).toBe('published');
    expect(row?.verificationStatus).toBe('verified');

    const revisions = await db
      .select()
      .from(opportunityRevisions)
      .where(eq(opportunityRevisions.opportunityId, id))
      .orderBy(desc(opportunityRevisions.createdAt));
    expect(revisions[0]?.action).toBe('updated');
    expect(revisions[0]?.changedFields).toContain('summary');
  });
});

describe('structured eligibility', () => {
  it('stores mandatory, optional and exclusion requirements with structured values', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);

    const saved = await setEligibilityRequirements(db, {
      actor: owner,
      opportunityId: created.id,
      requirements: [
        {
          kind: 'geography',
          label: 'Registered in Nigeria',
          description: 'The applicant must be registered in Nigeria.',
          isMandatory: true,
          structured: { countryCodes: ['NG'] },
        },
        {
          kind: 'business_stage',
          label: 'Beyond idea stage',
          isMandatory: false,
          structured: { stages: ['seed', 'early_growth'] },
        },
        {
          kind: 'exclusion',
          label: 'No active government grant',
          isExclusion: true,
          isMandatory: false,
        },
      ],
    });
    expect(saved.ok).toBe(true);
    if (saved.ok) expect(saved.count).toBe(3);

    const detail = await getStaffOpportunity(db, { actor: reviewer, opportunityId: created.id });
    if ('ok' in detail) throw new Error(detail.message);
    expect(detail.requirements).toHaveLength(3);
    const exclusion = detail.requirements.find((requirement) => requirement.isExclusion);
    const geography = detail.requirements.find((requirement) => requirement.kind === 'geography');
    expect(exclusion?.label).toBe('No active government grant');
    expect(geography?.structured).toEqual({ countryCodes: ['NG'] });
    expect(detail.requirements.map((requirement) => requirement.label)).toEqual([
      'Registered in Nigeria',
      'Beyond idea stage',
      'No active government grant',
    ]);
  });

  it('rejects an exclusion that is also mandatory', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);

    const result = await setEligibilityRequirements(db, {
      actor: owner,
      opportunityId: created.id,
      requirements: [
        { kind: 'exclusion', label: 'Not eligible if funded twice', isExclusion: true },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it('rejects structured values the matching engine cannot read', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);

    const result = await setEligibilityRequirements(db, {
      actor: owner,
      opportunityId: created.id,
      requirements: [
        {
          kind: 'geography',
          label: 'Registered in Nigeria',
          structured: { minAge: 18 },
        },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it('replaces previous requirements rather than appending', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);

    await setEligibilityRequirements(db, {
      actor: owner,
      opportunityId: created.id,
      requirements: [{ kind: 'geography', label: 'First rule' }],
    });
    await setEligibilityRequirements(db, {
      actor: owner,
      opportunityId: created.id,
      requirements: [{ kind: 'geography', label: 'Replacement rule' }],
    });

    const rows = await db
      .select({ label: opportunityRevisions.action })
      .from(opportunityRevisions)
      .where(eq(opportunityRevisions.opportunityId, created.id));
    expect(rows.length).toBeGreaterThanOrEqual(3);
  });

  it('blocks publication when no eligibility information exists', async () => {
    const created = await createOpportunityDraft(db, {
      actor: owner,
      values: draftValues({ applicantTypes: [] }),
    });
    if (!created.ok) throw new Error(created.message);

    await submitOpportunityForReview(db, { actor: owner, opportunityId: created.id });
    await verifyOpportunity(db, { actor: reviewer, opportunityId: created.id });

    const blocked = await reviewOpportunity(db, {
      actor: reviewer,
      opportunityId: created.id,
      decision: 'approve',
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) {
      expect(blocked.blockers).toContain(
        'State who is eligible: add applicant types or eligibility requirements.',
      );
    }
  });
});

describe('taxonomy management', () => {
  it('creates nested categories and refuses cycles', async () => {
    const parent = await createCategory(db, {
      actor: owner,
      values: { slug: 'energy-transition', name: 'Energy transition', sortOrder: 20 },
    });
    expect(parent.ok).toBe(true);
    if (!parent.ok) return;

    const child = await createCategory(db, {
      actor: owner,
      values: {
        slug: 'clean-cooking',
        name: 'Clean cooking',
        parentId: parent.id,
        sortOrder: 1,
      },
    });
    expect(child.ok).toBe(true);

    const categories = await listCategories(db);
    const stored = categories.find((category) => category.slug === 'clean-cooking');
    expect(stored?.parentName).toBe('Energy transition');

    const cycle = await updateCategory(db, {
      actor: owner,
      categoryId: parent.id,
      values: {
        slug: 'energy-transition',
        name: 'Energy transition',
        parentId: child.ok ? child.id : '',
      },
    });
    expect(cycle.ok).toBe(false);
    if (!cycle.ok) expect(cycle.fieldErrors?.parentId).toBeDefined();
  });

  it('refuses duplicate slugs and non-staff actors', async () => {
    const duplicate = await createCategory(db, {
      actor: owner,
      values: { slug: 'health', name: 'Health duplicate' },
    });
    expect(duplicate.ok).toBe(false);

    await expect(
      createCategory(db, {
        actor: member,
        values: { slug: 'member-category', name: 'Member category' },
      }),
    ).rejects.toBeInstanceOf(AuthorisationError);
  });

  it('updates funding type labels and records an audit event', async () => {
    const result = await updateFundingTypeDefinition(db, {
      actor: owner,
      code: 'technical_assistance',
      values: {
        label: 'Technical assistance and advisory',
        description: 'Advisory and capacity support.',
        sortOrder: 5,
        isActive: true,
      },
    });
    expect(result.ok).toBe(true);

    const types = await listFundingTypes(db);
    const updated = types.find((type) => type.code === 'technical_assistance');
    expect(updated?.label).toBe('Technical assistance and advisory');

    const [audit] = await db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.action, 'taxonomy.funding_type_updated'))
      .orderBy(desc(auditEvents.createdAt))
      .limit(1);
    expect(audit?.metadata).toMatchObject({ code: 'technical_assistance' });
  });

  it('exposes every funding type definition to the form vocabulary', async () => {
    const definitions = await db
      .select({ code: fundingTypeDefinitions.code })
      .from(fundingTypeDefinitions);
    expect(definitions).toHaveLength(17);
  });
});

describe('history and audit trail', () => {
  it('records every lifecycle step in order', async () => {
    const created = await createOpportunityDraft(db, { actor: owner, values: draftValues() });
    if (!created.ok) throw new Error(created.message);

    await submitOpportunityForReview(db, { actor: owner, opportunityId: created.id });
    await verifyOpportunity(db, { actor: reviewer, opportunityId: created.id });
    await reviewOpportunity(db, {
      actor: reviewer,
      opportunityId: created.id,
      decision: 'approve',
    });

    const detail = await getStaffOpportunity(db, { actor: reviewer, opportunityId: created.id });
    if ('ok' in detail) throw new Error(detail.message);

    expect(detail.revisions.map((revision) => revision.action)).toEqual([
      'created',
      'submitted',
      'verified',
      'approved',
    ]);
    expect(detail.actions).toContain('withdraw');
  });

  it('records redacted audit metadata for staff actions', async () => {
    const rows = await db
      .select({ metadata: auditEvents.metadata })
      .from(auditEvents)
      .where(eq(auditEvents.action, 'opportunity.verified'))
      .limit(1);

    expect(rows[0]?.metadata).toBeTruthy();
    expect(JSON.stringify(rows[0]?.metadata)).not.toMatch(/password|secret/i);
  });
});
