import "server-only";

import { inArray, sql } from "drizzle-orm";

import { requireSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";
import { discoverySources, type DiscoverySource } from "@/modules/database/schema";

import { registerSource } from "./repositories/sources";
import type { DiscoverySourceInput } from "./schemas";

/**
 * Nigerian funding source registry (seed).
 *
 * These entries are institutions, not opportunities. Each one is a place where
 * a funding call is published; the crawler still has to retrieve a page and a
 * human still has to accept the evidence before anything becomes a record.
 *
 * Everything here is registered `paused` and `reliability: unknown` on
 * purpose: seeding a URL is not verification. An operator checks the domain,
 * sets the reliability and activates the source. Until then it is inert.
 */

export interface NigeriaSourceSeed {
  readonly slug: string;
  readonly name: string;
  readonly category: DiscoverySourceInput["category"];
  readonly baseUrl: string;
  readonly notes: string;
}

export const NIGERIAN_FUNDING_SOURCES: readonly NigeriaSourceSeed[] = [
  {
    slug: "bank-of-industry",
    name: "Bank of Industry",
    category: "development_finance",
    baseUrl: "https://www.boi.ng",
    notes:
      "Federal development finance institution; SME and industrial lending and intervention funds.",
  },
  {
    slug: "development-bank-of-nigeria",
    name: "Development Bank of Nigeria",
    category: "development_finance",
    baseUrl: "https://www.dbn.ng",
    notes:
      "Wholesale development finance for MSMEs through participating financial institutions.",
  },
  {
    slug: "nirsal",
    name: "Nigeria Incentive-Based Risk Sharing System for Agricultural Lending",
    category: "development_finance",
    baseUrl: "https://nirsal.com",
    notes: "Agricultural credit risk-sharing and guarantee programmes.",
  },
  {
    slug: "tetfund",
    name: "Tertiary Education Trust Fund",
    category: "government_portal",
    baseUrl: "https://tetfund.gov.ng",
    notes: "Research and education funding for Nigerian tertiary institutions.",
  },
  {
    slug: "nitda",
    name: "National Information Technology Development Agency",
    category: "government_portal",
    baseUrl: "https://nitda.gov.ng",
    notes: "Digital economy programmes, startup support and technology grants.",
  },
  {
    slug: "smedan",
    name: "Small and Medium Enterprises Development Agency of Nigeria",
    category: "government_portal",
    baseUrl: "https://smedan.gov.ng",
    notes: "MSME support programmes and business development services.",
  },
  {
    slug: "lagos-state-employment-trust-fund",
    name: "Lagos State Employment Trust Fund",
    category: "government_portal",
    baseUrl: "https://lsetf.ng",
    notes: "Lagos State loan and grant programmes for residents and small businesses.",
  },
  {
    slug: "nigerian-export-promotion-council",
    name: "Nigerian Export Promotion Council",
    category: "government_portal",
    baseUrl: "https://nepc.gov.ng",
    notes: "Export development and export-oriented SME support programmes.",
  },
  {
    slug: "bank-of-agriculture",
    name: "Bank of Agriculture",
    category: "development_finance",
    baseUrl: "https://www.boanig.com",
    notes: "Agricultural lending and cooperative finance.",
  },
  {
    slug: "african-development-bank-nigeria",
    name: "African Development Bank — Nigeria",
    category: "international_development",
    baseUrl: "https://www.afdb.org",
    notes:
      "Multilateral development finance operating in Nigeria; project and programme calls.",
  },
];

function toInput(seed: NigeriaSourceSeed): DiscoverySourceInput {
  const host = new URL(seed.baseUrl).hostname.toLowerCase();
  return {
    slug: seed.slug,
    name: seed.name,
    category: seed.category,
    baseUrl: seed.baseUrl,
    countryCode: "NG",
    languages: ["en"],
    retrievalMethod: "html",
    strategy: "listing_page",
    allowedDomains: [host],
    pollingIntervalMinutes: 1440,
    reliability: "unknown",
    config: { seededBy: "nigeria-source-registry@1", notes: seed.notes },
  };
}

export interface SeedResult {
  readonly registered: readonly string[];
  readonly skipped: readonly string[];
  /** Why a seed could not be registered, so a failure is never silent. */
  readonly failures: readonly { readonly slug: string; readonly error: string }[];
}

/**
 * Registers the seed sources that are not present yet and leaves existing rows
 * untouched, so an operator's status and reliability changes survive a re-run.
 */
export async function seedNigerianFundingSources(
  db: Database,
  context: AccessContext,
): Promise<SeedResult> {
  requireSystemContext(context, ["admin_console"]);

  const registered: string[] = [];
  const skipped: string[] = [];
  const failures: { slug: string; error: string }[] = [];

  for (const seed of NIGERIAN_FUNDING_SOURCES) {
    try {
      const row = await registerSource(db, context, toInput(seed));
      await db.execute(
        sql`update ${discoverySources} set status = 'paused' where id = ${row.id}`,
      );
      registered.push(seed.slug);
    } catch (error) {
      const cause = (error as { cause?: { message?: string } }).cause;
      const message = (
        cause?.message ?? (error instanceof Error ? error.message : String(error))
      ).slice(0, 400);
      if (/duplicate key|already exists|unique/i.test(message)) {
        skipped.push(seed.slug);
      } else {
        failures.push({ slug: seed.slug, error: message });
      }
    }
  }

  return { registered, skipped, failures };
}

/** Every seeded source, with its live status, for the admin surface. */
export async function listNigeriaSources(
  db: Database,
): Promise<readonly DiscoverySource[]> {
  const slugs = NIGERIAN_FUNDING_SOURCES.map((seed) => seed.slug);
  return db
    .select()
    .from(discoverySources)
    .where(inArray(discoverySources.slug, slugs))
    .orderBy(discoverySources.name);
}
