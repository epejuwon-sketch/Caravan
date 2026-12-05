import "server-only";

import { inArray, sql } from "drizzle-orm";

import { requireSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import { discoverySources, type DiscoverySource } from "@/modules/database/schema";

import { registerSource } from "./repositories/sources";
import type { DiscoverySourceInput } from "./schemas";

/**
 * Global funding source registry.
 *
 * Each entry is an institution that publishes funding calls, not a funding call
 * itself. They are registered as `discovered` with terms and robots reviews
 * outstanding, which is what makes them inert: the engine will not fetch a
 * source whose governance review has not been completed by a person.
 *
 * The list is deliberately conservative. A source is only here when the
 * institution is identifiable, the domain is the institution's own, and the
 * page named is one where the institution actually publishes opportunities.
 * Adding an entry does not imply the page is machine-readable; that is what the
 * governance review establishes.
 */

export type GlobalRegion =
  "africa" | "europe" | "north_america" | "asia_pacific" | "latin_america" | "oceania";

export interface GlobalSourceSeed {
  readonly slug: string;
  readonly name: string;
  readonly category: DiscoverySourceInput["category"];
  readonly baseUrl: string;
  readonly countryCode: string | null;
  readonly region: GlobalRegion;
  readonly retrievalMethod: DiscoverySourceInput["retrievalMethod"];
  readonly strategy: DiscoverySourceInput["strategy"];
  readonly notes: string;
}

export const GLOBAL_FUNDING_SOURCES: readonly GlobalSourceSeed[] = [
  // Africa
  {
    slug: "afdb",
    name: "African Development Bank",
    category: "development_finance",
    baseUrl: "https://www.afdb.org/en/topics-and-sectors/initiatives-partnerships",
    countryCode: null,
    region: "africa",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Multilateral development bank; trust funds, initiatives and co-financing.",
  },
  {
    slug: "african-union",
    name: "African Union",
    category: "international_development",
    baseUrl: "https://au.int/",
    countryCode: null,
    region: "africa",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Continental programmes, calls and youth and innovation initiatives.",
  },
  {
    slug: "ecowas",
    name: "Economic Community of West African States",
    category: "international_development",
    baseUrl: "https://www.ecowas.int",
    countryCode: null,
    region: "africa",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Regional programmes and calls relevant to West African applicants.",
  },
  {
    slug: "mastercard-foundation",
    name: "Mastercard Foundation",
    category: "foundation",
    baseUrl: "https://mastercardfdn.org/",
    countryCode: null,
    region: "africa",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Philanthropic programmes focused on Africa; published opportunities.",
  },
  // Europe and the United Kingdom
  {
    slug: "eu-funding-tenders",
    name: "European Commission — Funding and Tenders Portal",
    category: "government_portal",
    baseUrl: "https://ec.europa.eu/info/funding-tenders/opportunities/portal/screen/home",
    countryCode: null,
    region: "europe",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Central EU portal for calls, tenders and programme funding.",
  },
  {
    slug: "horizon-europe",
    name: "Horizon Europe",
    category: "research_funder",
    baseUrl:
      "https://research-and-innovation.ec.europa.eu/funding/funding-opportunities/funding-programmes-and-open-calls/horizon-europe_en",
    countryCode: null,
    region: "europe",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "EU research and innovation framework programme.",
  },
  {
    slug: "find-a-grant-uk",
    name: "Find a grant (GOV.UK)",
    category: "government_portal",
    baseUrl: "https://www.find-government-grants.service.gov.uk/grants",
    countryCode: "GB",
    region: "europe",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "UK government grants published in one place.",
  },
  {
    slug: "gov-uk-innovation-funding",
    name: "GOV.UK Innovation Funding Service",
    category: "government_portal",
    baseUrl: "https://apply-for-innovation-funding.service.gov.uk/competition/search",
    countryCode: "GB",
    region: "europe",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes:
      "Innovate UK competition listing; competition pages are public, applying needs an account.",
  },
  {
    slug: "ukri",
    name: "UK Research and Innovation",
    category: "research_funder",
    baseUrl: "https://www.ukri.org/opportunity/",
    countryCode: "GB",
    region: "europe",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "UK research council funding opportunities.",
  },
  {
    slug: "innovate-uk",
    name: "Innovate UK Business Connect",
    category: "government_portal",
    baseUrl: "https://iuk-business-connect.org.uk/",
    countryCode: "GB",
    region: "europe",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "UK innovation funding and competition opportunities.",
  },
  {
    slug: "wellcome-trust",
    name: "Wellcome Trust",
    category: "foundation",
    baseUrl: "https://wellcome.org/grant-funding/schemes",
    countryCode: "GB",
    region: "europe",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Health research funding schemes.",
  },
  // North America
  {
    slug: "grants-gov",
    name: "Grants.gov (United States)",
    category: "government_portal",
    baseUrl: "https://www.grants.gov/",
    countryCode: "US",
    region: "north_america",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Federal grant opportunities across US agencies.",
  },
  {
    slug: "nih-guide",
    name: "National Institutes of Health — Guide to Grants",
    category: "research_funder",
    baseUrl: "https://grants.nih.gov/funding/searchguide/index.html",
    countryCode: "US",
    region: "north_america",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "US biomedical and health research funding opportunities.",
  },
  {
    slug: "nsf-funding",
    name: "National Science Foundation",
    category: "research_funder",
    baseUrl: "https://www.nsf.gov/funding/opportunities",
    countryCode: "US",
    region: "north_america",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "US science and engineering funding opportunities.",
  },
  {
    slug: "sba-grants",
    name: "US Small Business Administration",
    category: "government_portal",
    baseUrl: "https://www.sba.gov/funding-programs/grants",
    countryCode: "US",
    region: "north_america",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "US small-business grant and support programmes.",
  },
  {
    slug: "canada-grants-funding",
    name: "Government of Canada — Grants and funding",
    category: "government_portal",
    baseUrl: "https://www.canada.ca/en/government/grants-funding.html",
    countryCode: "CA",
    region: "north_america",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Canadian federal grants, contributions and funding programmes.",
  },
  {
    slug: "canada-foundation-innovation",
    name: "Canada Foundation for Innovation",
    category: "research_funder",
    baseUrl: "https://www.innovation.ca/",
    countryCode: "CA",
    region: "north_america",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Canadian research infrastructure funding.",
  },
  // Asia and the Middle East
  {
    slug: "asian-development-bank",
    name: "Asian Development Bank",
    category: "development_finance",
    baseUrl: "https://www.adb.org/work-with-us",
    countryCode: null,
    region: "asia_pacific",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Regional development finance and programme opportunities.",
  },
  {
    slug: "jsps",
    name: "Japan Society for the Promotion of Science",
    category: "research_funder",
    baseUrl: "https://www.jsps.go.jp/english/e-grants/",
    countryCode: "JP",
    region: "asia_pacific",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Japanese research fellowship and grant programmes.",
  },
  {
    slug: "nrf-korea",
    name: "National Research Foundation of Korea",
    category: "research_funder",
    baseUrl: "https://www.nrf.re.kr/eng/",
    countryCode: "KR",
    region: "asia_pacific",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Korean research funding programmes.",
  },
  {
    slug: "enterprise-singapore",
    name: "Enterprise Singapore",
    category: "government_portal",
    baseUrl: "https://www.enterprisesg.gov.sg/financial-assistance",
    countryCode: "SG",
    region: "asia_pacific",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Singapore enterprise grants and financial assistance.",
  },
  {
    slug: "startup-india",
    name: "Startup India",
    category: "government_portal",
    baseUrl: "https://www.startupindia.gov.in/content/sih/en/government-schemes.html",
    countryCode: "IN",
    region: "asia_pacific",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Indian government startup schemes and funding programmes.",
  },
  {
    slug: "monshaat-saudi",
    name: "Monsha'at — Saudi Small and Medium Enterprises Authority",
    category: "government_portal",
    baseUrl: "https://www.monshaat.gov.sa/en",
    countryCode: "SA",
    region: "asia_pacific",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Saudi SME support and financing programmes.",
  },
  {
    slug: "dubai-future-foundation",
    name: "Dubai Future Foundation",
    category: "government_portal",
    baseUrl: "https://www.dff.gov.ae",
    countryCode: "AE",
    region: "asia_pacific",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "UAE innovation challenges and accelerator programmes.",
  },
  // Latin America and the Caribbean
  {
    slug: "idb",
    name: "Inter-American Development Bank",
    category: "development_finance",
    baseUrl: "https://www.iadb.org/",
    countryCode: null,
    region: "latin_america",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Regional development finance and technical cooperation.",
  },
  {
    slug: "finep-brazil",
    name: "FINEP — Brazilian Innovation and Research Financier",
    category: "research_funder",
    baseUrl: "https://www.finep.gov.br/",
    countryCode: "BR",
    region: "latin_america",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Brazilian innovation and research financing.",
  },
  {
    slug: "corfo-chile",
    name: "CORFO — Chilean Economic Development Agency",
    category: "government_portal",
    baseUrl: "https://www.corfo.gob.cl/sites/cpp/programasyconvocatorias",
    countryCode: "CL",
    region: "latin_america",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Chilean innovation and enterprise funding calls.",
  },
  {
    slug: "conahcyt-mexico",
    name: "SECIHTI — Mexican Science, Humanities and Technology Council",
    category: "research_funder",
    baseUrl: "https://secihti.mx/convocatorias/",
    countryCode: "MX",
    region: "latin_america",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Mexican research and postgraduate funding calls (formerly CONAHCYT).",
  },
  // Oceania
  {
    slug: "grants-gov-au",
    name: "Grants.gov.au — Australian Government grants",
    category: "government_portal",
    baseUrl: "https://www.grants.gov.au/",
    countryCode: "AU",
    region: "oceania",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Whole-of-Australian-government grant opportunities.",
  },
  {
    slug: "business-gov-au",
    name: "business.gov.au — Grants and programs",
    category: "government_portal",
    baseUrl: "https://business.gov.au/grants-and-programs",
    countryCode: "AU",
    region: "oceania",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "Australian business grants and support programmes.",
  },
  {
    slug: "gets-nz",
    name: "GETS — New Zealand Government Electronic Tenders Service",
    category: "government_portal",
    baseUrl: "https://www.gets.govt.nz/ExternalIndex.htm",
    countryCode: "NZ",
    region: "oceania",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "New Zealand government tender and opportunity notices.",
  },
  {
    slug: "callaghan-innovation",
    name: "Callaghan Innovation (New Zealand)",
    category: "government_portal",
    baseUrl: "https://www.callaghaninnovation.govt.nz/funding",
    countryCode: "NZ",
    region: "oceania",
    retrievalMethod: "html",
    strategy: "listing_page",
    notes: "New Zealand innovation and R&D funding.",
  },
];

function toInput(seed: GlobalSourceSeed): DiscoverySourceInput {
  const host = new URL(seed.baseUrl).hostname.toLowerCase();
  return {
    slug: seed.slug,
    name: seed.name,
    category: seed.category,
    baseUrl: seed.baseUrl,
    countryCode: seed.countryCode,
    languages: ["en"],
    retrievalMethod: seed.retrievalMethod,
    strategy: seed.strategy,
    allowedDomains: [host],
    pollingIntervalMinutes: 1440,
    reliability: "unknown",
    description: seed.notes,
    publisher: seed.name,
    opportunitiesUrl: seed.baseUrl,
    jurisdictions: [seed.region],
    config: {
      seededBy: "global-source-registry@1",
      region: seed.region,
      notes: seed.notes,
    },
  };
}

export interface GlobalSeedResult {
  readonly registered: readonly string[];
  readonly skipped: readonly string[];
  readonly failures: readonly { readonly slug: string; readonly error: string }[];
}

/**
 * Registers missing global sources as `discovered` and leaves existing rows
 * untouched, so an operator's review decisions survive a re-run.
 */
export async function seedGlobalFundingSources(
  db: Database,
  context: AccessContext,
): Promise<GlobalSeedResult> {
  requireSystemContext(context, ["admin_console"]);

  const registered: string[] = [];
  const skipped: string[] = [];
  const failures: { slug: string; error: string }[] = [];

  for (const seed of GLOBAL_FUNDING_SOURCES) {
    try {
      const row = await registerSource(db, context, toInput(seed));
      await db.execute(
        sql`update ${discoverySources} set status = 'discovered' where id = ${row.id}`,
      );
      registered.push(seed.slug);
    } catch (error) {
      const cause = (error as { cause?: { message?: string } }).cause;
      const message = (
        cause?.message ?? (error instanceof Error ? error.message : String(error))
      ).slice(0, 400);
      if (/duplicate key|already exists|unique/i.test(message)) {
        // A publisher can move its site. Correct the recorded address only while
        // the row is still untouched by an operator, so a review decision is
        // never silently rewritten.
        await db.execute(sql`
          update ${discoverySources}
          set base_url = ${seed.baseUrl},
              allowed_domains = array[${new URL(seed.baseUrl).hostname.toLowerCase()}]::text[],
              opportunities_url = ${seed.baseUrl},
              name = ${seed.name},
              description = ${seed.notes},
              updated_at = now()
          where slug = ${seed.slug} and status = 'discovered'
        `);
        skipped.push(seed.slug);
      } else {
        failures.push({ slug: seed.slug, error: message });
      }
    }
  }

  return { registered, skipped, failures };
}

export async function listGlobalSources(
  db: Database,
): Promise<readonly DiscoverySource[]> {
  const slugs = GLOBAL_FUNDING_SOURCES.map((seed) => seed.slug);
  return db
    .select()
    .from(discoverySources)
    .where(inArray(discoverySources.slug, slugs))
    .orderBy(discoverySources.name);
}
