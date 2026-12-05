import type { Database } from "../client";
import {
  administrativeRegions,
  applicantTypes,
  businessStages,
  countries,
  currencies,
  documentCategories,
  fundingCategories,
  organisationTypes,
  providerTypes,
  sectors,
} from "../schema";

/**
 * Reference data only. There are no users, organisations, providers,
 * opportunities, evidence records or applications here, and there never will be:
 * fabricated domain records would undermine the platform's only real asset.
 *
 * Sources:
 * - ISO 3166-1 alpha-2 country codes and ISO 3166-2:NG subdivision codes.
 * - ISO 4217 currency codes and their minor units.
 * - Applicant pathways, funding categories and document categories mirror
 *   `src/content/`, which is the public product vocabulary.
 *
 * Deliberately omitted: cities and local government areas (no reviewed dataset
 * yet), and every country other than Nigeria and the United Kingdom.
 */

export interface SeedCounts {
  readonly currencies: number;
  readonly countries: number;
  readonly administrativeRegions: number;
  readonly applicantTypes: number;
  readonly organisationTypes: number;
  readonly providerTypes: number;
  readonly businessStages: number;
  readonly sectors: number;
  readonly documentCategories: number;
  readonly fundingCategories: number;
}

const CURRENCIES = [
  { code: "NGN", name: "Nigerian naira", minorUnit: 2, symbol: "₦" },
  { code: "GBP", name: "Pound sterling", minorUnit: 2, symbol: "£" },
  { code: "USD", name: "United States dollar", minorUnit: 2, symbol: "$" },
  { code: "EUR", name: "Euro", minorUnit: 2, symbol: "€" },
  { code: "CAD", name: "Canadian dollar", minorUnit: 2, symbol: "CA$" },
  { code: "JPY", name: "Japanese yen", minorUnit: 0, symbol: "¥" },
  { code: "KRW", name: "South Korean won", minorUnit: 0, symbol: "₩" },
  { code: "SGD", name: "Singapore dollar", minorUnit: 2, symbol: "S$" },
  { code: "INR", name: "Indian rupee", minorUnit: 2, symbol: "₹" },
  { code: "AED", name: "UAE dirham", minorUnit: 2, symbol: "AED" },
  { code: "SAR", name: "Saudi riyal", minorUnit: 2, symbol: "SAR" },
  { code: "BRL", name: "Brazilian real", minorUnit: 2, symbol: "R$" },
  { code: "CLP", name: "Chilean peso", minorUnit: 0, symbol: "CLP" },
  { code: "MXN", name: "Mexican peso", minorUnit: 2, symbol: "MX$" },
  { code: "AUD", name: "Australian dollar", minorUnit: 2, symbol: "A$" },
  { code: "NZD", name: "New Zealand dollar", minorUnit: 2, symbol: "NZ$" },
] as const;

const COUNTRIES = [
  { code: "NG", name: "Nigeria", defaultCurrencyCode: "NGN" },
  { code: "GB", name: "United Kingdom", defaultCurrencyCode: "GBP" },
  { code: "US", name: "United States", defaultCurrencyCode: "USD" },
  { code: "CA", name: "Canada", defaultCurrencyCode: "CAD" },
  { code: "BE", name: "Belgium", defaultCurrencyCode: "EUR" },
  { code: "JP", name: "Japan", defaultCurrencyCode: "JPY" },
  { code: "KR", name: "South Korea", defaultCurrencyCode: "KRW" },
  { code: "SG", name: "Singapore", defaultCurrencyCode: "SGD" },
  { code: "IN", name: "India", defaultCurrencyCode: "INR" },
  { code: "AE", name: "United Arab Emirates", defaultCurrencyCode: "AED" },
  { code: "SA", name: "Saudi Arabia", defaultCurrencyCode: "SAR" },
  { code: "BR", name: "Brazil", defaultCurrencyCode: "BRL" },
  { code: "CL", name: "Chile", defaultCurrencyCode: "CLP" },
  { code: "MX", name: "Mexico", defaultCurrencyCode: "MXN" },
  { code: "AU", name: "Australia", defaultCurrencyCode: "AUD" },
  { code: "NZ", name: "New Zealand", defaultCurrencyCode: "NZD" },
] as const;

const NIGERIAN_REGIONS = [
  ["NG-AB", "Abia"],
  ["NG-AD", "Adamawa"],
  ["NG-AK", "Akwa Ibom"],
  ["NG-AN", "Anambra"],
  ["NG-BA", "Bauchi"],
  ["NG-BY", "Bayelsa"],
  ["NG-BE", "Benue"],
  ["NG-BO", "Borno"],
  ["NG-CR", "Cross River"],
  ["NG-DE", "Delta"],
  ["NG-EB", "Ebonyi"],
  ["NG-ED", "Edo"],
  ["NG-EK", "Ekiti"],
  ["NG-EN", "Enugu"],
  ["NG-FC", "Federal Capital Territory"],
  ["NG-GO", "Gombe"],
  ["NG-IM", "Imo"],
  ["NG-JI", "Jigawa"],
  ["NG-KD", "Kaduna"],
  ["NG-KN", "Kano"],
  ["NG-KT", "Katsina"],
  ["NG-KE", "Kebbi"],
  ["NG-KO", "Kogi"],
  ["NG-KW", "Kwara"],
  ["NG-LA", "Lagos"],
  ["NG-NA", "Nasarawa"],
  ["NG-NI", "Niger"],
  ["NG-OG", "Ogun"],
  ["NG-ON", "Ondo"],
  ["NG-OS", "Osun"],
  ["NG-OY", "Oyo"],
  ["NG-PL", "Plateau"],
  ["NG-RI", "Rivers"],
  ["NG-SO", "Sokoto"],
  ["NG-TA", "Taraba"],
  ["NG-YO", "Yobe"],
  ["NG-ZA", "Zamfara"],
] as const;

const UK_REGIONS = [
  ["GB-ENG", "England"],
  ["GB-SCT", "Scotland"],
  ["GB-WLS", "Wales"],
  ["GB-NIR", "Northern Ireland"],
] as const;

const APPLICANT_TYPES = [
  {
    slug: "individuals",
    name: "Individuals",
    description:
      "Students, researchers, creatives, community leaders and professionals applying in their own name.",
    sortOrder: 10,
  },
  {
    slug: "startups",
    name: "Startups",
    description: "Early-stage companies seeking pre-seed, seed or accelerator support.",
    sortOrder: 20,
  },
  {
    slug: "businesses",
    name: "Businesses and SMEs",
    description: "Small and medium enterprises and established trading businesses.",
    sortOrder: 30,
  },
  {
    slug: "ngos",
    name: "NGOs and charities",
    description: "Non-profit organisations delivering programmes or services.",
    sortOrder: 40,
  },
  {
    slug: "healthcare",
    name: "Healthcare organisations",
    description: "Hospitals, clinics, laboratories and public health organisations.",
    sortOrder: 50,
  },
  {
    slug: "education",
    name: "Educational institutions",
    description: "Schools, colleges, universities and research institutions.",
    sortOrder: 60,
  },
  {
    slug: "organisations",
    name: "Large and other organisations",
    description: "Companies and institutions that do not fit the smaller categories.",
    sortOrder: 70,
  },
  {
    slug: "students",
    name: "Students",
    description: "People enrolled in secondary, undergraduate or postgraduate study.",
    sortOrder: 80,
  },
  {
    slug: "researchers",
    name: "Researchers",
    description: "Academic and independent researchers leading a research project.",
    sortOrder: 90,
  },
  {
    slug: "entrepreneurs",
    name: "Entrepreneurs",
    description: "Individuals building a venture, whether or not it is incorporated.",
    sortOrder: 100,
  },
  {
    slug: "founders",
    name: "Founders",
    description: "Founding team members of a startup or early-stage company.",
    sortOrder: 110,
  },
  {
    slug: "micro-businesses",
    name: "Micro-businesses",
    description: "The smallest trading businesses, often with fewer than ten staff.",
    sortOrder: 120,
  },
  {
    slug: "small-businesses",
    name: "Small businesses",
    description: "Small enterprises above the micro threshold.",
    sortOrder: 130,
  },
  {
    slug: "medium-businesses",
    name: "Medium-sized businesses",
    description: "Established mid-sized companies.",
    sortOrder: 140,
  },
  {
    slug: "large-companies",
    name: "Large companies",
    description: "Companies that exceed SME thresholds.",
    sortOrder: 150,
  },
  {
    slug: "charities",
    name: "Charities",
    description: "Registered charitable organisations.",
    sortOrder: 160,
  },
  {
    slug: "hospitals",
    name: "Hospitals",
    description: "Hospitals and clinical service providers.",
    sortOrder: 170,
  },
  {
    slug: "healthcare-providers",
    name: "Healthcare providers",
    description: "Clinics, laboratories and other health service providers.",
    sortOrder: 180,
  },
  {
    slug: "community-organisations",
    name: "Community organisations",
    description: "Community groups, cooperatives and local associations.",
    sortOrder: 190,
  },
  {
    slug: "other",
    name: "Other eligible applicants",
    description: "Applicants outside the listed categories who meet a programme's rules.",
    sortOrder: 200,
  },
] as const;

const ORGANISATION_TYPES = [
  ["startup", "Startup", "A company in an early stage of development."],
  ["sme", "SME", "A small or medium enterprise."],
  [
    "established-business",
    "Established business",
    "A trading company beyond the start-up stage.",
  ],
  ["ngo", "NGO", "A non-governmental organisation."],
  ["charity", "Charity", "A registered charitable organisation."],
  ["hospital", "Hospital", "A hospital or clinical service provider."],
  [
    "healthcare-organisation",
    "Healthcare organisation",
    "A clinic, laboratory or other healthcare provider.",
  ],
  ["school", "School", "A primary or secondary educational institution."],
  ["university", "University", "A degree-awarding institution."],
  [
    "research-institution",
    "Research institution",
    "An organisation whose primary purpose is research.",
  ],
  ["large-company", "Large company", "A company that exceeds SME thresholds."],
  ["other", "Other", "An eligible organisation outside the listed categories."],
] as const;

const PROVIDER_TYPES = [
  [
    "government-agency",
    "Government agency",
    "A public body funding or running a programme.",
  ],
  ["foundation", "Foundation", "A philanthropic foundation."],
  [
    "international-development",
    "International development organisation",
    "A multilateral or bilateral development body.",
  ],
  ["corporate-funder", "Corporate funder", "A company funding programmes directly."],
  ["ngo", "NGO", "A non-governmental organisation operating a programme."],
  ["university", "University", "An academic institution funding or hosting a programme."],
  [
    "financial-institution",
    "Financial institution",
    "A bank or financial services provider.",
  ],
  ["accelerator", "Accelerator", "An accelerator or incubator programme operator."],
  [
    "research-institution",
    "Research institution",
    "A research body funding or hosting a programme.",
  ],
  [
    "government-ministry",
    "Government ministry",
    "A ministry or department funding or administering a programme.",
  ],
  [
    "government-programme",
    "Government-backed programme",
    "A programme funded by government but delivered separately.",
  ],
  [
    "development-finance-institution",
    "Development finance institution",
    "A development bank or finance institution.",
  ],
  ["charity", "Charity", "A registered charitable organisation."],
  [
    "education-institution",
    "Educational institution",
    "A school, college or other education provider.",
  ],
  [
    "hospital-healthcare",
    "Hospital or healthcare institution",
    "A hospital, clinic or health system funding or hosting a programme.",
  ],
  ["incubator", "Incubator", "An incubator or enterprise support programme."],
  [
    "csr-programme",
    "Corporate social responsibility programme",
    "A company foundation or CSR programme.",
  ],
  ["other", "Other programme operator", "A provider outside the listed categories."],
] as const;

const BUSINESS_STAGES = [
  ["idea", "Idea", "A concept that has not yet been incorporated or funded."],
  [
    "pre-seed",
    "Pre-seed",
    "Formation stage with early product work and no institutional funding.",
  ],
  ["seed", "Seed", "Early stage with an initial product and first customers."],
  ["growth", "Growth", "Revenue-generating and expanding."],
  ["established", "Established", "A mature organisation with stable operations."],
] as const;

const SECTORS = [
  ["agriculture", "Agriculture", "Farming, agribusiness and food production."],
  ["manufacturing", "Manufacturing", "Production of physical goods."],
  ["trade", "Trade and retail", "Wholesale, retail and distribution."],
  ["services", "Services", "Professional and business services."],
  ["technology", "Technology", "Software, hardware and digital services."],
  ["health", "Health", "Healthcare delivery, products and public health."],
  ["education", "Education", "Teaching, training and learning institutions."],
  ["energy", "Energy", "Power generation, distribution and clean energy."],
  ["finance", "Finance", "Financial services and financial inclusion."],
  ["creative", "Creative and cultural", "Arts, media, design and culture."],
  ["other", "Other", "A sector outside the listed categories."],
] as const;

const DOCUMENT_CATEGORIES = [
  [
    "registration-certificate",
    "Registration certificate",
    "Evidence that the organisation is legally registered.",
  ],
  ["tax-clearance", "Tax clearance", "A current tax compliance certificate."],
  [
    "audited-accounts",
    "Audited accounts",
    "Audited financial statements for a completed year.",
  ],
  [
    "bank-statement",
    "Bank statement",
    "A statement evidencing the applicant's bank account.",
  ],
  ["proposal", "Proposal", "The narrative project or business proposal."],
  ["budget", "Budget", "A costed budget for the proposed work."],
  [
    "governance-policy",
    "Governance policy",
    "Board, constitution or governance documentation.",
  ],
  [
    "safeguarding-policy",
    "Safeguarding policy",
    "Child and vulnerable-adult safeguarding policy.",
  ],
  ["licence", "Licence", "A sector or operating licence."],
  ["accreditation", "Accreditation", "Institutional or programme accreditation."],
  ["other", "Other", "A document outside the listed categories."],
] as const;

const FUNDING_CATEGORIES = [
  ["grants", "Grants", "Non-repayable funding for a defined purpose."],
  [
    "startup-funding",
    "Startup funding",
    "Equity, convertible or accelerator funding for startups.",
  ],
  [
    "sme-funding",
    "SME funding",
    "Finance and support aimed at small and medium enterprises.",
  ],
  [
    "business-support",
    "Business support",
    "Advisory, incubation and capacity-building programmes.",
  ],
  ["ngo-funding", "NGO funding", "Grants and support for non-profit organisations."],
  [
    "healthcare-funding",
    "Healthcare funding",
    "Funding for health services, research and infrastructure.",
  ],
  [
    "education-funding",
    "Education funding",
    "Funding for schools, teaching and learning programmes.",
  ],
  [
    "research-funding",
    "Research funding",
    "Grants supporting research projects and researchers.",
  ],
  ["competitions", "Competitions", "Prizes awarded through a judged competition."],
  [
    "accelerators",
    "Accelerators",
    "Structured cohort programmes with mentorship and funding.",
  ],
  ["fellowships", "Fellowships", "Stipend-bearing programmes for individuals."],
  [
    "technical-assistance",
    "Technical assistance",
    "Expert advice, consultancy and capacity support rather than cash.",
  ],
  [
    "training",
    "Training",
    "Structured training, skills and professional development programmes.",
  ],
  [
    "equipment-support",
    "Equipment support",
    "Donated or subsidised equipment, tools and infrastructure.",
  ],
] as const;

type VocabularyTable =
  | typeof applicantTypes
  | typeof organisationTypes
  | typeof providerTypes
  | typeof businessStages
  | typeof sectors
  | typeof documentCategories;

async function upsertVocabulary(
  db: Database,
  table: VocabularyTable,
  rows: readonly {
    slug: string;
    name: string;
    description: string;
    sortOrder?: number;
  }[],
): Promise<number> {
  for (const row of rows) {
    await db
      .insert(table)
      .values({ ...row, sortOrder: row.sortOrder ?? 0, isActive: true })
      .onConflictDoUpdate({
        target: table.slug,
        set: { name: row.name, description: row.description, isActive: true },
      });
  }
  return rows.length;
}

export async function seedReferenceData(db: Database): Promise<SeedCounts> {
  for (const row of CURRENCIES) {
    await db
      .insert(currencies)
      .values(row)
      .onConflictDoUpdate({
        target: currencies.code,
        set: { name: row.name, minorUnit: row.minorUnit, symbol: row.symbol },
      });
  }

  for (const row of COUNTRIES) {
    await db
      .insert(countries)
      .values(row)
      .onConflictDoUpdate({
        target: countries.code,
        set: {
          name: row.name,
          defaultCurrencyCode: row.defaultCurrencyCode,
          isActive: true,
        },
      });
  }

  const regions: { countryCode: string; code: string; name: string; kind: string }[] = [
    ...NIGERIAN_REGIONS.map(([code, name]) => ({
      countryCode: "NG",
      code,
      name,
      kind: code === "NG-FC" ? "federal_capital_territory" : "state",
    })),
    ...UK_REGIONS.map(([code, name]) => ({
      countryCode: "GB",
      code,
      name,
      kind: "region",
    })),
  ];

  for (const row of regions) {
    await db
      .insert(administrativeRegions)
      .values(row)
      .onConflictDoUpdate({
        target: [administrativeRegions.countryCode, administrativeRegions.code],
        set: { name: row.name, kind: row.kind },
      });
  }

  const applicantTypeCount = await upsertVocabulary(db, applicantTypes, APPLICANT_TYPES);
  const organisationTypeCount = await upsertVocabulary(
    db,
    organisationTypes,
    ORGANISATION_TYPES.map(([slug, name, description]) => ({ slug, name, description })),
  );
  const providerTypeCount = await upsertVocabulary(
    db,
    providerTypes,
    PROVIDER_TYPES.map(([slug, name, description]) => ({ slug, name, description })),
  );
  const businessStageCount = await upsertVocabulary(
    db,
    businessStages,
    BUSINESS_STAGES.map(([slug, name, description]) => ({ slug, name, description })),
  );
  const sectorCount = await upsertVocabulary(
    db,
    sectors,
    SECTORS.map(([slug, name, description]) => ({ slug, name, description })),
  );
  const documentCategoryCount = await upsertVocabulary(
    db,
    documentCategories,
    DOCUMENT_CATEGORIES.map(([slug, name, description]) => ({ slug, name, description })),
  );

  for (const [index, [slug, name, description]] of FUNDING_CATEGORIES.entries()) {
    await db
      .insert(fundingCategories)
      .values({ slug, name, description, sortOrder: (index + 1) * 10, isActive: true })
      .onConflictDoUpdate({
        target: fundingCategories.slug,
        set: { name, description, sortOrder: (index + 1) * 10, isActive: true },
      });
  }

  return {
    currencies: CURRENCIES.length,
    countries: COUNTRIES.length,
    administrativeRegions: regions.length,
    applicantTypes: applicantTypeCount,
    organisationTypes: organisationTypeCount,
    providerTypes: providerTypeCount,
    businessStages: businessStageCount,
    sectors: sectorCount,
    documentCategories: documentCategoryCount,
    fundingCategories: FUNDING_CATEGORIES.length,
  };
}
