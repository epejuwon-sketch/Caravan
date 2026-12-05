import "server-only";

import { requireSystemContext, type AccessContext } from "@/modules/auth/access";
import type { Database } from "@/modules/database/client";

import { registerSource } from "./repositories/sources";
import type { DiscoverySourceInput } from "./schemas";

/**
 * The register a person assembles by reading each funder's own page.
 *
 * It is a source like any other, so the import path is the ordinary one: a run
 * is recorded, each row becomes a candidate with its URL and evidence, and
 * nothing is published. It differs from a crawl only in how the pages were
 * reached — by hand, one funder at a time — and that is what the slug says.
 */
export const CURATED_REGISTER_SOURCE: DiscoverySourceInput = {
  slug: "caravan-curated-register",
  name: "CARAVAN curated opportunity register",
  category: "directory",
  baseUrl:
    "https://github.com/epejuwon-sketch/Caravan/blob/feat/caravan-foundation/governance/opportunity-register.json",
  countryCode: null,
  languages: ["en"],
  retrievalMethod: "text",
  strategy: "single_page",
  allowedDomains: ["github.com"],
  pollingIntervalMinutes: 10080,
  reliability: "official_primary",
  description:
    "Opportunities a reviewer read on the funder's own page and recorded with that URL, the retrieval date and the wording that supports each field. Imported through the curated path; no page is crawled under this slug.",
  publisher: "CARAVAN",
  jurisdictions: [],
  // The register is imported from its committed file; `runSource` refuses to
  // crawl this slug.
  config: { importOnly: true },
};

export interface CuratedSeedResult {
  readonly slug: string;
  readonly created: boolean;
}

export async function seedCuratedRegisterSource(
  db: Database,
  context: AccessContext,
): Promise<CuratedSeedResult> {
  requireSystemContext(context, ["admin_console"]);

  try {
    const row = await registerSource(db, context, CURATED_REGISTER_SOURCE);
    return { slug: row.slug, created: true };
  } catch (error) {
    const cause = (error as { cause?: { message?: string } }).cause;
    const message = cause?.message ?? (error instanceof Error ? error.message : "");
    if (/duplicate key|already exists|unique/i.test(message)) {
      return { slug: CURATED_REGISTER_SOURCE.slug, created: false };
    }
    throw error;
  }
}
