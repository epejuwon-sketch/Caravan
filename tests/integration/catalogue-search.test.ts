import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { parseCatalogueSearchParams } from '@/modules/discovery/search-params';
import {
  findPublishedOpportunityBySlug,
  listCatalogueFacets,
  searchPublishedOpportunities,
} from '@/modules/opportunities/repository';
import {
  countries,
  fundingProviders,
  opportunities,
  opportunityCategories,
  opportunitySources,
} from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';
import { createTestDatabase } from './support';

let client: PGlite;
let db: AppDatabase;

const NOW = new Date('2026-06-01T09:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

type Fixture = {
  slug: string;
  title: string;
  summary: string;
  description?: string;
  fundingType: 'grant' | 'loan' | 'fellowship' | 'scholarship' | 'prize';
  providerSlug: string;
  providerName: string;
  categorySlug: string;
  countryCode: string;
  regionCode: string;
  currencyCode?: string;
  amountFixed?: string;
  amountMin?: string;
  amountMax?: string;
  applicantTypes: string[];
  closesInDays?: number | null;
  fundingModel?: string;
  publicationStatus?: 'published' | 'draft' | 'in_review' | 'rejected' | 'withdrawn' | 'expired';
  verificationStatus?: 'verified' | 'unverified' | 'pending_review';
  deletedAt?: Date;
};

const FIXTURES: Fixture[] = [
  {
    slug: 'solar-mini-grid-grant',
    title: 'Solar Mini-Grid Grant',
    summary: 'Capital grant for solar mini-grid developers serving rural communities.',
    description: 'Covers hardware, installation and community training for off-grid solar power.',
    fundingType: 'grant',
    providerSlug: 'sunlight-foundation',
    providerName: 'Sunlight Foundation',
    categorySlug: 'infrastructure',
    countryCode: 'NG',
    regionCode: 'africa',
    currencyCode: 'NGN',
    amountFixed: '5000000.00',
    applicantTypes: ['sme', 'startup'],
    closesInDays: 10,
    fundingModel: 'non_repayable_grant',
  },
  {
    slug: 'agri-sme-loan-facility',
    title: 'Agri SME Loan Facility',
    summary: 'Working capital loans for registered agricultural SMEs.',
    fundingType: 'loan',
    providerSlug: 'green-bank',
    providerName: 'Green Bank',
    categorySlug: 'working-capital-finance',
    countryCode: 'NG',
    regionCode: 'africa',
    currencyCode: 'NGN',
    amountMin: '2000000.00',
    amountMax: '10000000.00',
    applicantTypes: ['sme'],
    closesInDays: 60,
    fundingModel: 'repayable_loan',
  },
  {
    slug: 'university-research-fellowship',
    title: 'University Research Fellowship',
    summary: 'Two-year fellowship for early-career researchers in public health.',
    fundingType: 'fellowship',
    providerSlug: 'national-research-council',
    providerName: 'National Research Council',
    categorySlug: 'research-development',
    countryCode: 'KE',
    regionCode: 'africa',
    currencyCode: 'KES',
    amountFixed: '1500000.00',
    applicantTypes: ['researcher', 'university'],
    closesInDays: null,
    fundingModel: 'non_repayable_grant',
  },
  {
    slug: 'rural-health-equipment-grant',
    title: 'Rural Health Equipment Grant',
    summary: 'Equipment funding for rural clinics. Award amount not yet confirmed.',
    fundingType: 'grant',
    providerSlug: 'health-trust',
    providerName: 'Health Trust',
    categorySlug: 'health',
    countryCode: 'NG',
    regionCode: 'africa',
    applicantTypes: ['hospital'],
    closesInDays: 5,
    fundingModel: 'non_repayable_grant',
  },
  {
    slug: 'global-scholars-scholarship',
    title: 'Global Scholars Scholarship',
    summary: 'Tuition scholarship for outstanding postgraduate students.',
    fundingType: 'scholarship',
    providerSlug: 'global-scholars',
    providerName: 'Global Scholars',
    categorySlug: 'education',
    countryCode: 'US',
    regionCode: 'americas',
    currencyCode: 'USD',
    amountFixed: '20000.00',
    applicantTypes: ['student'],
    closesInDays: 200,
    fundingModel: 'non_repayable_grant',
  },
];

const HIDDEN: Fixture[] = [
  {
    slug: 'hidden-draft-grant',
    title: 'Draft Grant That Must Stay Hidden',
    summary: 'Never visible to the public.',
    fundingType: 'grant',
    providerSlug: 'sunlight-foundation',
    providerName: 'Sunlight Foundation',
    categorySlug: 'infrastructure',
    countryCode: 'NG',
    regionCode: 'africa',
    currencyCode: 'NGN',
    amountFixed: '1000000.00',
    applicantTypes: ['sme'],
    closesInDays: 20,
    publicationStatus: 'draft',
    verificationStatus: 'unverified',
  },
  {
    slug: 'hidden-in-review-grant',
    title: 'Grant Still In Review',
    summary: 'A record under review must not leak before approval.',
    fundingType: 'grant',
    providerSlug: 'sunlight-foundation',
    providerName: 'Sunlight Foundation',
    categorySlug: 'infrastructure',
    countryCode: 'NG',
    regionCode: 'africa',
    currencyCode: 'NGN',
    amountFixed: '900000.00',
    applicantTypes: ['sme'],
    closesInDays: 20,
    publicationStatus: 'in_review',
    verificationStatus: 'pending_review',
  },
  {
    slug: 'hidden-rejected-grant',
    title: 'Rejected Grant',
    summary: 'A reviewer rejected this record.',
    fundingType: 'grant',
    providerSlug: 'sunlight-foundation',
    providerName: 'Sunlight Foundation',
    categorySlug: 'infrastructure',
    countryCode: 'NG',
    regionCode: 'africa',
    currencyCode: 'NGN',
    amountFixed: '800000.00',
    applicantTypes: ['sme'],
    closesInDays: 20,
    publicationStatus: 'rejected',
  },
  {
    slug: 'hidden-withdrawn-grant',
    title: 'Withdrawn Grant',
    summary: 'Withdrawn by the provider.',
    fundingType: 'grant',
    providerSlug: 'health-trust',
    providerName: 'Health Trust',
    categorySlug: 'health',
    countryCode: 'NG',
    regionCode: 'africa',
    currencyCode: 'NGN',
    amountFixed: '700000.00',
    applicantTypes: ['hospital'],
    closesInDays: 30,
    publicationStatus: 'withdrawn',
  },
  {
    slug: 'hidden-expired-grant',
    title: 'Expired Grant',
    summary: 'Deadline has passed.',
    fundingType: 'grant',
    providerSlug: 'health-trust',
    providerName: 'Health Trust',
    categorySlug: 'health',
    countryCode: 'NG',
    regionCode: 'africa',
    currencyCode: 'NGN',
    amountFixed: '600000.00',
    applicantTypes: ['hospital'],
    closesInDays: -10,
    publicationStatus: 'expired',
  },
  {
    slug: 'hidden-deleted-grant',
    title: 'Soft Deleted Grant',
    summary: 'Deleted by staff.',
    fundingType: 'grant',
    providerSlug: 'health-trust',
    providerName: 'Health Trust',
    categorySlug: 'health',
    countryCode: 'NG',
    regionCode: 'africa',
    currencyCode: 'NGN',
    amountFixed: '500000.00',
    applicantTypes: ['hospital'],
    closesInDays: 40,
    deletedAt: new Date('2026-05-01T00:00:00Z'),
  },
];

async function insertFixture(fixture: Fixture): Promise<void> {
  const [provider] = await db
    .insert(fundingProviders)
    .values({
      name: fixture.providerName,
      slug: fixture.providerSlug,
      type: 'foundation',
      countryCode: 'NG',
    })
    .onConflictDoNothing()
    .returning({ id: fundingProviders.id });

  const providerId =
    provider?.id ??
    (
      await db
        .select({ id: fundingProviders.id })
        .from(fundingProviders)
        .where(eq(fundingProviders.slug, fixture.providerSlug))
    )[0]!.id;

  const [source] = await db
    .insert(opportunitySources)
    .values({
      providerId,
      name: `${fixture.providerName} source`,
      kind: 'official_website',
      url: `https://${fixture.providerSlug}.example.org/funding`,
    })
    .returning({ id: opportunitySources.id });

  const [category] = await db
    .select({ id: opportunityCategories.id })
    .from(opportunityCategories)
    .where(eq(opportunityCategories.slug, fixture.categorySlug));

  const closesAt =
    fixture.closesInDays === null || fixture.closesInDays === undefined
      ? null
      : new Date(NOW.getTime() + fixture.closesInDays * DAY);

  const publicationStatus = fixture.publicationStatus ?? 'published';
  const verificationStatus = fixture.verificationStatus ?? 'verified';

  await db.insert(opportunities).values({
    slug: fixture.slug,
    title: fixture.title,
    summary: fixture.summary,
    ...(fixture.description ? { description: fixture.description } : {}),
    fundingType: fixture.fundingType,
    providerId,
    sourceId: source!.id,
    ...(category ? { categoryId: category.id } : {}),
    ...(fixture.currencyCode ? { currencyCode: fixture.currencyCode } : {}),
    ...(fixture.amountFixed ? { amountFixed: fixture.amountFixed } : {}),
    ...(fixture.amountMin ? { amountMin: fixture.amountMin } : {}),
    ...(fixture.amountMax ? { amountMax: fixture.amountMax } : {}),
    ...(fixture.fundingModel ? { fundingModel: fixture.fundingModel as never } : {}),
    geographicScope: fixture.countryCode === 'US' ? 'global' : 'national',
    countryCode: fixture.countryCode,
    regionCode: fixture.regionCode,
    applicantTypes: fixture.applicantTypes as never,
    closesAt,
    officialUrl: `https://${fixture.providerSlug}.example.org/apply/${fixture.slug}`,
    verificationStatus,
    publicationStatus,
    ...(verificationStatus === 'verified' ? { lastVerifiedAt: NOW } : {}),
    ...(publicationStatus === 'published'
      ? { publishedAt: NOW, reviewedAt: NOW, submittedAt: NOW }
      : {}),
    ...(publicationStatus === 'in_review' ? { submittedAt: NOW } : {}),
    ...(publicationStatus === 'rejected' ? { reviewedAt: NOW } : {}),
    ...(publicationStatus === 'withdrawn'
      ? { withdrawnAt: NOW, withdrawnReason: 'Provider withdrew the programme', reviewedAt: NOW }
      : {}),
    ...(publicationStatus === 'expired' ? { expiredAt: NOW, reviewedAt: NOW } : {}),
    ...(fixture.deletedAt ? { deletedAt: fixture.deletedAt } : {}),
  });
}

async function search(input: Record<string, string>, pageSize?: number) {
  const { values } = parseCatalogueSearchParams(input);
  return searchPublishedOpportunities(db, values, { now: NOW, ...(pageSize ? { pageSize } : {}) });
}

function slugs(items: { slug: string }[]): string[] {
  return items.map((item) => item.slug);
}

beforeAll(async () => {
  const database = await createTestDatabase();
  client = database.client;
  db = database.db;

  for (const fixture of [...FIXTURES, ...HIDDEN]) {
    await insertFixture(fixture);
  }
}, 60_000);

afterAll(async () => {
  await client.close();
});

describe('catalogue visibility', () => {
  it('returns only published, verified, non-deleted records', async () => {
    const result = await search({});
    expect(result.total).toBe(FIXTURES.length);
    expect(slugs(result.items).sort()).toEqual(FIXTURES.map((f) => f.slug).sort());
  });

  it('never matches a hidden record by its title', async () => {
    for (const hidden of HIDDEN) {
      const result = await search({ q: hidden.title });
      expect(slugs(result.items)).not.toContain(hidden.slug);
    }
  });

  it('does not return a detail record for an unpublished slug', async () => {
    for (const hidden of HIDDEN) {
      expect(await findPublishedOpportunityBySlug(db, hidden.slug)).toBeNull();
    }
  });

  it('returns the detail record for a published slug', async () => {
    const detail = await findPublishedOpportunityBySlug(db, 'solar-mini-grid-grant');
    expect(detail?.title).toBe('Solar Mini-Grid Grant');
    expect(detail?.providerName).toBe('Sunlight Foundation');
    expect(detail?.countryName).toBe('Nigeria');
    expect(detail?.regionName).toBe('Africa');
  });

  it('builds facets from visible records only', async () => {
    const facets = await listCatalogueFacets(db);
    expect(facets.providers.map((p) => p.slug)).toContain('sunlight-foundation');
    expect(facets.countries.map((c) => c.code).sort()).toEqual(['KE', 'NG', 'US']);
    expect(facets.categories.map((c) => c.slug)).toContain('infrastructure');
    expect(facets.currencies.map((c) => c.code).sort()).toEqual(['KES', 'NGN', 'USD']);
  });
});

describe('search', () => {
  it('finds a record by title word', async () => {
    const result = await search({ q: 'solar' });
    expect(slugs(result.items)).toContain('solar-mini-grid-grant');
  });

  it('is case-insensitive', async () => {
    const upper = await search({ q: 'SOLAR' });
    const lower = await search({ q: 'solar' });
    expect(slugs(upper.items)).toEqual(slugs(lower.items));
    expect(upper.total).toBe(lower.total);
  });

  it('matches a partial word while typing', async () => {
    const result = await search({ q: 'scholar' });
    expect(slugs(result.items)).toContain('global-scholars-scholarship');
  });

  it('matches the provider name', async () => {
    const result = await search({ q: 'Sunlight' });
    expect(slugs(result.items)).toContain('solar-mini-grid-grant');
  });

  it('matches the category name', async () => {
    const result = await search({ q: 'healthcare' });
    expect(slugs(result.items)).toContain('rural-health-equipment-grant');
  });

  it('matches a word that only appears in the description', async () => {
    const result = await search({ q: 'off-grid' });
    expect(slugs(result.items)).toEqual(['solar-mini-grid-grant']);
  });

  it('requires every term to match', async () => {
    expect((await search({ q: 'solar grant' })).total).toBe(1);
    expect((await search({ q: 'solar scholarship' })).total).toBe(0);
  });

  it('treats SQL wildcards as literal text', async () => {
    // A positive control: the word itself matches.
    expect((await search({ q: 'solar' })).total).toBe(1);
    // As a wildcard, "%olar" would match "solar"; as literal text it matches nothing.
    expect((await search({ q: '%olar' })).total).toBe(0);
    // As a wildcard, "_ini" would match "Mini"; as literal text it matches nothing.
    expect((await search({ q: '_ini' })).total).toBe(0);
    expect((await search({ q: '%ini-Grid' })).total).toBe(0);
    expect((await search({ q: '%' })).total).toBe(0);
    expect((await search({ q: '_' })).total).toBe(0);
  });

  it('treats tsquery operators as literal text', async () => {
    // "!" cannot negate a term; it is stripped and the word is searched normally.
    expect((await search({ q: '!solar' })).total).toBe(1);
    // "|" cannot introduce OR: every term must still match.
    expect((await search({ q: 'solar | scholarship' })).total).toBe(0);
    expect((await search({ q: 'solar & grant' })).total).toBe(1);
    expect((await search({ q: '(solar' })).total).toBe(1);
  });

  it('returns everything for an empty query', async () => {
    expect((await search({ q: '   ' })).total).toBe(FIXTURES.length);
  });

  it('ranks an exact provider match above a description mention', async () => {
    const result = await search({ q: 'health', sort: 'relevance' });
    expect(result.items[0]?.slug).toBe('rural-health-equipment-grant');
  });
});

describe('filters', () => {
  it('filters by funding type', async () => {
    expect(slugs((await search({ type: 'grant' })).items).sort()).toEqual(
      ['rural-health-equipment-grant', 'solar-mini-grid-grant'].sort(),
    );
  });

  it('accepts several funding types', async () => {
    const result = await search({ type: 'loan,scholarship' });
    expect(result.total).toBe(2);
  });

  it('filters by a subcategory', async () => {
    expect(slugs((await search({ category: 'working-capital-finance' })).items)).toEqual([
      'agri-sme-loan-facility',
    ]);
  });

  it('includes child categories when a parent is selected', async () => {
    const result = await search({ category: 'small-business-growth' });
    expect(slugs(result.items)).toEqual(['agri-sme-loan-facility']);
  });

  it('filters by country', async () => {
    expect(slugs((await search({ country: 'KE' })).items)).toEqual([
      'university-research-fellowship',
    ]);
    expect((await search({ country: 'NG' })).total).toBe(3);
  });

  it('filters by region', async () => {
    expect((await search({ region: 'americas' })).total).toBe(1);
  });

  it('matches records listing any selected applicant type', async () => {
    const result = await search({ applicant: 'hospital,student' });
    expect(slugs(result.items).sort()).toEqual(
      ['global-scholars-scholarship', 'rural-health-equipment-grant'].sort(),
    );
  });

  it('filters by funding model', async () => {
    expect((await search({ model: 'repayable_loan' })).total).toBe(1);
  });

  it('filters by provider', async () => {
    expect(slugs((await search({ provider: 'green-bank' })).items)).toEqual([
      'agri-sme-loan-facility',
    ]);
  });

  it('filters by currency', async () => {
    expect((await search({ currency: 'KES' })).total).toBe(1);
  });

  it('compares amount bounds against the headline award', async () => {
    // Headline awards are NGN 5,000,000 (fixed) and NGN 10,000,000 (top of range).
    expect(slugs((await search({ currency: 'NGN', min: '6000000' })).items)).toEqual([
      'agri-sme-loan-facility',
    ]);
    expect(slugs((await search({ currency: 'NGN', max: '6000000' })).items)).toEqual([
      'solar-mini-grid-grant',
    ]);
  });

  it('never matches a record with no stated amount when filtering by amount', async () => {
    const result = await search({ currency: 'NGN', min: '1' });
    expect(slugs(result.items)).not.toContain('rural-health-equipment-grant');
  });

  it('refuses an amount filter without a currency', async () => {
    const { values, rejected } = parseCatalogueSearchParams({ min: '1000' });
    expect(rejected).toContain('currency');
    expect(values.amountMin).toBeUndefined();
  });

  it('filters by a deadline range and excludes rolling deadlines', async () => {
    const result = await search({ closes_from: '2026-06-01', closes_to: '2026-06-30' });
    expect(slugs(result.items).sort()).toEqual(
      ['rural-health-equipment-grant', 'solar-mini-grid-grant'].sort(),
    );
  });

  it('filters by derived availability', async () => {
    expect(slugs((await search({ status: 'rolling' })).items)).toEqual([
      'university-research-fellowship',
    ]);
    expect(slugs((await search({ status: 'closing_soon' })).items).sort()).toEqual(
      ['rural-health-equipment-grant', 'solar-mini-grid-grant'].sort(),
    );
    expect((await search({ status: 'closed' })).total).toBe(0);
  });

  it('combines filters instead of widening them', async () => {
    expect((await search({ q: 'solar', type: 'loan' })).total).toBe(0);
    expect((await search({ q: 'solar', type: 'grant', country: 'NG' })).total).toBe(1);
    expect((await search({ country: 'NG', applicant: 'sme' })).total).toBe(2);
  });
});

describe('sorting', () => {
  it('sorts by deadline with rolling deadlines last', async () => {
    const result = await search({ sort: 'deadline' });
    expect(result.items.at(-1)?.slug).toBe('university-research-fellowship');
    const deadlines = result.items.slice(0, -1).map((item) => item.closesAt?.getTime() ?? 0);
    expect([...deadlines].sort((a, b) => a - b)).toEqual(deadlines);
  });

  it('sorts by highest and lowest confirmed award, never treating unknown as zero', async () => {
    const desc = await search({ sort: 'award_desc', currency: 'NGN' });
    expect(slugs(desc.items)).toEqual(['agri-sme-loan-facility', 'solar-mini-grid-grant']);

    const asc = await search({ sort: 'award_asc', currency: 'NGN' });
    expect(slugs(asc.items)).toEqual(['solar-mini-grid-grant', 'agri-sme-loan-facility']);

    const allDesc = await search({ sort: 'award_desc' });
    expect(allDesc.items.at(-1)?.slug).toBe('rural-health-equipment-grant');
  });

  it('sorts by newest and oldest publication', async () => {
    const newest = await search({ sort: 'newest' });
    const oldest = await search({ sort: 'oldest' });
    expect(newest.total).toBe(oldest.total);
    expect(newest.items.length).toBe(oldest.items.length);
  });
});

describe('pagination', () => {
  it('walks every page without duplicates or gaps', async () => {
    const seen: string[] = [];
    let page = 1;
    for (;;) {
      const result = await search({ sort: 'newest', page: String(page) }, 2);
      seen.push(...slugs(result.items));
      if (page * 2 >= result.total) break;
      page += 1;
    }
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.sort()).toEqual(FIXTURES.map((f) => f.slug).sort());
  });

  it('reports the same total on every page', async () => {
    const first = await search({ sort: 'deadline', page: '1' }, 2);
    const last = await search({ sort: 'deadline', page: '3' }, 2);
    expect(first.total).toBe(FIXTURES.length);
    expect(last.total).toBe(FIXTURES.length);
  });

  it('returns an empty page past the end instead of failing', async () => {
    const result = await search({ page: '50' }, 2);
    expect(result.items).toEqual([]);
    expect(result.total).toBe(FIXTURES.length);
  });
});

describe('reference data guards', () => {
  it('uses real country names from the reference table', async () => {
    const [nigeria] = await db.select().from(countries).where(eq(countries.code, 'NG'));
    expect(nigeria?.name).toBe('Nigeria');
  });
});
