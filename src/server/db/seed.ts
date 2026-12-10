/**
 * Reference-data seed. Contains only definitional data (ISO regions, currencies
 * and country codes, CARAVAN taxonomy, subscription plan definitions).
 *
 * It never inserts opportunities, providers, users or metrics: those must come
 * from real, verifiable sources.
 *
 * Run with: npm run db:seed
 */
import { sql } from 'drizzle-orm';
import { getDb, isDatabaseConfigured } from './client';
import type { AppDatabase } from './types';
import {
  countries,
  currencies,
  fundingTypeDefinitions,
  opportunityCategories,
  regions,
  subscriptionPlans,
} from './schema';
import { FUNDING_TYPE_DESCRIPTIONS, FUNDING_TYPE_LABELS } from '@/modules/opportunities/labels';

const REGIONS = [
  { code: 'africa', name: 'Africa', sortOrder: 1 },
  { code: 'americas', name: 'Americas', sortOrder: 2 },
  { code: 'asia', name: 'Asia', sortOrder: 3 },
  { code: 'europe', name: 'Europe', sortOrder: 4 },
  { code: 'oceania', name: 'Oceania', sortOrder: 5 },
] as const;

const CURRENCIES = [
  { code: 'NGN', name: 'Nigerian naira', symbol: '₦', minorUnits: 2 },
  { code: 'GHS', name: 'Ghanaian cedi', symbol: '₵', minorUnits: 2 },
  { code: 'KES', name: 'Kenyan shilling', symbol: 'KSh', minorUnits: 2 },
  { code: 'ZAR', name: 'South African rand', symbol: 'R', minorUnits: 2 },
  { code: 'XOF', name: 'West African CFA franc', symbol: 'CFA', minorUnits: 0 },
  { code: 'EGP', name: 'Egyptian pound', symbol: 'E£', minorUnits: 2 },
  { code: 'USD', name: 'United States dollar', symbol: '$', minorUnits: 2 },
  { code: 'GBP', name: 'Pound sterling', symbol: '£', minorUnits: 2 },
  { code: 'EUR', name: 'Euro', symbol: '€', minorUnits: 2 },
  { code: 'CAD', name: 'Canadian dollar', symbol: 'CA$', minorUnits: 2 },
  { code: 'CHF', name: 'Swiss franc', symbol: 'CHF', minorUnits: 2 },
  { code: 'SEK', name: 'Swedish krona', symbol: 'kr', minorUnits: 2 },
  { code: 'NOK', name: 'Norwegian krone', symbol: 'kr', minorUnits: 2 },
  { code: 'DKK', name: 'Danish krone', symbol: 'kr', minorUnits: 2 },
  { code: 'INR', name: 'Indian rupee', symbol: '₹', minorUnits: 2 },
  { code: 'BRL', name: 'Brazilian real', symbol: 'R$', minorUnits: 2 },
  { code: 'AED', name: 'United Arab Emirates dirham', symbol: 'د.إ', minorUnits: 2 },
  { code: 'SAR', name: 'Saudi riyal', symbol: '﷼', minorUnits: 2 },
  { code: 'JPY', name: 'Japanese yen', symbol: '¥', minorUnits: 0 },
  { code: 'AUD', name: 'Australian dollar', symbol: 'A$', minorUnits: 2 },
  { code: 'CNY', name: 'Chinese yuan', symbol: '¥', minorUnits: 2 },
] as const;

const COUNTRIES = [
  { code: 'NG', name: 'Nigeria', regionCode: 'africa', currencyCode: 'NGN', isLaunchMarket: true },
  { code: 'GH', name: 'Ghana', regionCode: 'africa', currencyCode: 'GHS', isLaunchMarket: false },
  { code: 'KE', name: 'Kenya', regionCode: 'africa', currencyCode: 'KES', isLaunchMarket: false },
  {
    code: 'ZA',
    name: 'South Africa',
    regionCode: 'africa',
    currencyCode: 'ZAR',
    isLaunchMarket: false,
  },
  { code: 'SN', name: 'Senegal', regionCode: 'africa', currencyCode: 'XOF', isLaunchMarket: false },
  {
    code: 'CI',
    name: "Côte d'Ivoire",
    regionCode: 'africa',
    currencyCode: 'XOF',
    isLaunchMarket: false,
  },
  { code: 'EG', name: 'Egypt', regionCode: 'africa', currencyCode: 'EGP', isLaunchMarket: false },
  {
    code: 'US',
    name: 'United States',
    regionCode: 'americas',
    currencyCode: 'USD',
    isLaunchMarket: false,
  },
  {
    code: 'CA',
    name: 'Canada',
    regionCode: 'americas',
    currencyCode: 'CAD',
    isLaunchMarket: false,
  },
  {
    code: 'BR',
    name: 'Brazil',
    regionCode: 'americas',
    currencyCode: 'BRL',
    isLaunchMarket: false,
  },
  {
    code: 'GB',
    name: 'United Kingdom',
    regionCode: 'europe',
    currencyCode: 'GBP',
    isLaunchMarket: false,
  },
  {
    code: 'DE',
    name: 'Germany',
    regionCode: 'europe',
    currencyCode: 'EUR',
    isLaunchMarket: false,
  },
  {
    code: 'FR',
    name: 'France',
    regionCode: 'europe',
    currencyCode: 'EUR',
    isLaunchMarket: false,
  },
  {
    code: 'NL',
    name: 'Netherlands',
    regionCode: 'europe',
    currencyCode: 'EUR',
    isLaunchMarket: false,
  },
  {
    code: 'BE',
    name: 'Belgium',
    regionCode: 'europe',
    currencyCode: 'EUR',
    isLaunchMarket: false,
  },
  {
    code: 'CH',
    name: 'Switzerland',
    regionCode: 'europe',
    currencyCode: 'CHF',
    isLaunchMarket: false,
  },
  {
    code: 'SE',
    name: 'Sweden',
    regionCode: 'europe',
    currencyCode: 'SEK',
    isLaunchMarket: false,
  },
  {
    code: 'NO',
    name: 'Norway',
    regionCode: 'europe',
    currencyCode: 'NOK',
    isLaunchMarket: false,
  },
  {
    code: 'DK',
    name: 'Denmark',
    regionCode: 'europe',
    currencyCode: 'DKK',
    isLaunchMarket: false,
  },
  {
    code: 'IN',
    name: 'India',
    regionCode: 'asia',
    currencyCode: 'INR',
    isLaunchMarket: false,
  },
  { code: 'CN', name: 'China', regionCode: 'asia', currencyCode: 'CNY', isLaunchMarket: false },
  { code: 'JP', name: 'Japan', regionCode: 'asia', currencyCode: 'JPY', isLaunchMarket: false },
  {
    code: 'AE',
    name: 'United Arab Emirates',
    regionCode: 'asia',
    currencyCode: 'AED',
    isLaunchMarket: false,
  },
  {
    code: 'SA',
    name: 'Saudi Arabia',
    regionCode: 'asia',
    currencyCode: 'SAR',
    isLaunchMarket: false,
  },
  {
    code: 'AU',
    name: 'Australia',
    regionCode: 'oceania',
    currencyCode: 'AUD',
    isLaunchMarket: false,
  },
] as const;

/**
 * Top-level sectors plus a small set of subcategories. Subcategories exist to
 * prove the hierarchy works and to give staff real options; they are not a
 * complete taxonomy and carry no opportunities until real ones are verified.
 */
const CATEGORIES = [
  { slug: 'agriculture-food-security', name: 'Agriculture and food security', sortOrder: 1 },
  { slug: 'health', name: 'Health and healthcare', sortOrder: 2 },
  { slug: 'education', name: 'Education and skills', sortOrder: 3 },
  { slug: 'climate-environment', name: 'Climate and environment', sortOrder: 4 },
  { slug: 'technology-innovation', name: 'Technology and innovation', sortOrder: 5 },
  { slug: 'small-business-growth', name: 'Small business and enterprise growth', sortOrder: 6 },
  { slug: 'research-development', name: 'Research and development', sortOrder: 7 },
  { slug: 'social-inclusion', name: 'Social inclusion and equity', sortOrder: 8 },
  { slug: 'infrastructure', name: 'Infrastructure and energy', sortOrder: 9 },
  { slug: 'governance-public-sector', name: 'Governance and public sector', sortOrder: 10 },
] as const;

const SUBCATEGORIES = [
  {
    slug: 'working-capital-finance',
    name: 'Working capital finance',
    parentSlug: 'small-business-growth',
    sortOrder: 1,
  },
  {
    slug: 'equipment-and-asset-finance',
    name: 'Equipment and asset finance',
    parentSlug: 'small-business-growth',
    sortOrder: 2,
  },
  {
    slug: 'agritech-and-food-systems',
    name: 'Agritech and food systems',
    parentSlug: 'agriculture-food-security',
    sortOrder: 1,
  },
  {
    slug: 'digital-public-infrastructure',
    name: 'Digital public infrastructure',
    parentSlug: 'technology-innovation',
    sortOrder: 1,
  },
  {
    slug: 'clinical-and-public-health-research',
    name: 'Clinical and public health research',
    parentSlug: 'health',
    sortOrder: 1,
  },
] as const;

const FUNDING_TYPES = (
  Object.keys(FUNDING_TYPE_LABELS) as (keyof typeof FUNDING_TYPE_LABELS)[]
).map((code, index) => ({
  code,
  label: FUNDING_TYPE_LABELS[code],
  description: FUNDING_TYPE_DESCRIPTIONS[code],
  sortOrder: (index + 1) * 10,
  isActive: true,
}));

/**
 * Plan definitions exist so entitlements can be agreed before billing is built.
 * Every plan is inactive and unpriced: no plan can be purchased in this milestone.
 */
const PLANS = [
  {
    code: 'free',
    tier: 'free',
    name: 'Free',
    description: 'Public opportunity discovery and a personal workspace.',
    sortOrder: 1,
  },
  {
    code: 'starter',
    tier: 'starter',
    name: 'Starter',
    description: 'For individuals actively preparing applications.',
    sortOrder: 2,
  },
  {
    code: 'pro',
    tier: 'pro',
    name: 'Pro',
    description: 'For frequent applicants who need richer tracking and reminders.',
    sortOrder: 3,
  },
  {
    code: 'business',
    tier: 'business',
    name: 'Business',
    description: 'For SMEs and startups coordinating applications as a team.',
    sortOrder: 4,
  },
  {
    code: 'enterprise',
    tier: 'enterprise',
    name: 'Enterprise',
    description: 'For large organisations with review workflows and reporting needs.',
    sortOrder: 5,
  },
  {
    code: 'institutional',
    tier: 'institutional',
    name: 'Institutional',
    description: 'For universities, hospitals and public institutions.',
    sortOrder: 6,
  },
  {
    code: 'custom',
    tier: 'custom',
    name: 'Custom',
    description: 'For funding providers and partners with bespoke requirements.',
    sortOrder: 7,
  },
] as const;

export async function seedReferenceData(db: AppDatabase): Promise<void> {
  await db
    .insert(regions)
    .values(REGIONS.map((region) => ({ ...region })))
    .onConflictDoUpdate({
      target: regions.code,
      set: { name: sql`excluded.name`, sortOrder: sql`excluded.sort_order` },
    });

  await db
    .insert(currencies)
    .values(CURRENCIES.map((currency) => ({ ...currency })))
    .onConflictDoUpdate({
      target: currencies.code,
      set: {
        name: sql`excluded.name`,
        symbol: sql`excluded.symbol`,
        minorUnits: sql`excluded.minor_units`,
      },
    });

  await db
    .insert(countries)
    .values(COUNTRIES.map((country) => ({ ...country, isActive: true })))
    .onConflictDoUpdate({
      target: countries.code,
      set: {
        name: sql`excluded.name`,
        regionCode: sql`excluded.region_code`,
        currencyCode: sql`excluded.currency_code`,
        isLaunchMarket: sql`excluded.is_launch_market`,
      },
    });

  await db
    .insert(opportunityCategories)
    .values(CATEGORIES.map((category) => ({ ...category, isActive: true })))
    .onConflictDoUpdate({
      target: opportunityCategories.slug,
      set: { name: sql`excluded.name`, sortOrder: sql`excluded.sort_order` },
    });

  await db
    .insert(fundingTypeDefinitions)
    .values(FUNDING_TYPES)
    .onConflictDoUpdate({
      target: fundingTypeDefinitions.code,
      set: {
        label: sql`excluded.label`,
        description: sql`excluded.description`,
        sortOrder: sql`excluded.sort_order`,
      },
    });

  const categoryIds = new Map<string, string>();
  for (const category of CATEGORIES) {
    const [row] = await db
      .select({ id: opportunityCategories.id })
      .from(opportunityCategories)
      .where(sql`${opportunityCategories.slug} = ${category.slug}`)
      .limit(1);
    if (row) categoryIds.set(category.slug, row.id);
  }

  for (const subcategory of SUBCATEGORIES) {
    const parentId = categoryIds.get(subcategory.parentSlug) ?? null;
    if (!parentId) continue;
    await db
      .insert(opportunityCategories)
      .values({
        slug: subcategory.slug,
        name: subcategory.name,
        parentId,
        sortOrder: subcategory.sortOrder,
        isActive: true,
      })
      .onConflictDoUpdate({
        target: opportunityCategories.slug,
        set: {
          name: sql`excluded.name`,
          parentId: sql`excluded.parent_id`,
          sortOrder: sql`excluded.sort_order`,
        },
      });
  }

  await db
    .insert(subscriptionPlans)
    .values(PLANS.map((plan) => ({ ...plan, isActive: false })))
    .onConflictDoUpdate({
      target: subscriptionPlans.code,
      set: {
        name: sql`excluded.name`,
        description: sql`excluded.description`,
        sortOrder: sql`excluded.sort_order`,
        isActive: sql`excluded.is_active`,
      },
    });
}

async function main(): Promise<void> {
  if (!isDatabaseConfigured()) {
    console.error('DATABASE_URL is not set; cannot seed reference data.');
    process.exitCode = 1;
    return;
  }

  const db = getDb();
  await seedReferenceData(db);
  console.log('Reference data seeded.');
}

const invokedDirectly = process.argv[1]?.endsWith('seed.ts') ?? false;
if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error('Seed failed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
