import { readFileSync } from "node:fs";
import path from "node:path";

import { asc, eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { systemContext } from "@/modules/auth/access";
import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import {
  opportunities,
  opportunityFundingAmounts,
  opportunitySources,
} from "@/modules/database/schema";
import { replaceFundingAmounts } from "@/modules/database/repositories";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { runSource } from "@/modules/discovery/ingestion/pipeline";
import { publisherRuleForSource } from "@/modules/discovery/publishers";
import {
  planRemediationFromPage,
  type DraftSnapshot,
  type StoredAmount,
} from "@/modules/discovery/remediation";
import { findSourceById, registerSource } from "@/modules/discovery/repositories/sources";
import type { Fetcher, FetchResult } from "@/modules/discovery/retrieval/fetcher";
import type { DiscoverySourceInput } from "@/modules/discovery/schemas";
import { updateOpportunityDraftRecord } from "@/modules/opportunities/service";

import { truncateRegistry } from "./registry-helpers";
import { activateSource } from "./source-helpers";

const ADMIN = systemContext("admin_console");
const FIXTURES = path.join(process.cwd(), "tests/fixtures/publishers");

function fixture(name: string): string {
  return readFileSync(path.join(FIXTURES, name), "utf8");
}

function page(body: string, url: string): FetchResult {
  return {
    requestedUrl: url,
    finalUrl: url,
    status: 200,
    contentType: "text/html; charset=utf-8",
    body,
    bytes: body.length,
    redirects: [],
    retrievedAt: new Date("2026-12-05T09:00:00Z"),
    attempts: 1,
  };
}

function fetcherFor(pages: Record<string, FetchResult>): Fetcher {
  return {
    async fetch(url) {
      const entry = pages[url];
      if (!entry) throw new Error(`Unexpected fetch: ${url}`);
      return { ...entry, requestedUrl: url, finalUrl: url };
    },
  };
}

const LSETF_URL = "https://lsetf.ng/content/msme-loan-programme";
const BOI_LISTING_URL = "https://www.boi.ng/";
const BOI_ADAPTATION_URL = "https://www.boi.ng/sustainability/adaptation-fund/";

const LSETF_SOURCE: DiscoverySourceInput = {
  slug: "lagos-state-employment-trust-fund",
  name: "Lagos State Employment Trust Fund",
  category: "government_portal",
  baseUrl: LSETF_URL,
  countryCode: "NG",
  languages: ["en"],
  retrievalMethod: "html",
  strategy: "single_page",
  allowedDomains: ["lsetf.ng"],
  pollingIntervalMinutes: 1440,
  reliability: "official_primary",
  config: {},
};

const BOI_SOURCE: DiscoverySourceInput = {
  slug: "bank-of-industry",
  name: "Bank of Industry",
  category: "government_portal",
  baseUrl: BOI_LISTING_URL,
  countryCode: "NG",
  languages: ["en"],
  retrievalMethod: "html",
  strategy: "listing_page",
  allowedDomains: ["boi.ng"],
  pollingIntervalMinutes: 1440,
  reliability: "official_primary",
  config: {},
};

async function activate(input: DiscoverySourceInput) {
  const source = await registerSource(getDatabase(), ADMIN, input);
  await activateSource(source.id);
  const refreshed = await findSourceById(getDatabase(), ADMIN, source.id);
  return refreshed ?? source;
}

async function snapshotOf(opportunityId: string): Promise<DraftSnapshot> {
  const [row] = await getDatabase()
    .select()
    .from(opportunities)
    .where(eq(opportunities.id, opportunityId));
  if (!row) throw new Error("Draft disappeared.");
  const amounts: StoredAmount[] = await getDatabase()
    .select({
      kind: opportunityFundingAmounts.kind,
      amountMinor: opportunityFundingAmounts.amountMinor,
      currencyCode: opportunityFundingAmounts.currencyCode,
      tierLabel: opportunityFundingAmounts.tierLabel,
      qualifier: opportunityFundingAmounts.qualifier,
      sourceWording: opportunityFundingAmounts.sourceWording,
      sortOrder: opportunityFundingAmounts.sortOrder,
    })
    .from(opportunityFundingAmounts)
    .where(eq(opportunityFundingAmounts.opportunityId, opportunityId))
    .orderBy(asc(opportunityFundingAmounts.sortOrder));
  return {
    id: row.id,
    title: row.title,
    opportunityType: row.opportunityType,
    financialInstrument: row.financialInstrument,
    fundingStructure: row.fundingStructure,
    currencyCode: row.currencyCode,
    fundingMinMinor: row.fundingMinMinor,
    fundingMaxMinor: row.fundingMaxMinor,
    fixedAwardMinor: row.fixedAwardMinor,
    opensAt: row.opensAt,
    closesAt: row.closesAt,
    amounts,
  };
}

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("draft remediation", () => {
  it("restores the statement set of a draft that predates the current rule", async () => {
    const source = await activate(LSETF_SOURCE);
    await runSource(
      getDatabase(),
      systemContext("discovery"),
      source,
      { trigger: "manual" },
      {
        fetcher: fetcherFor({ [LSETF_URL]: page(fixture("lsetf-msme.html"), LSETF_URL) }),
      },
    );

    const [draft] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.title, "MSME Loan Programme"));
    expect(draft).toBeDefined();

    // A draft created before the rule carried one stale figure and no tiers.
    await getDatabase()
      .delete(opportunityFundingAmounts)
      .where(eq(opportunityFundingAmounts.opportunityId, draft!.id));
    await replaceFundingAmounts(getDatabase(), ADMIN, draft!.id, [
      {
        kind: "maximum",
        amountMinor: 1_000_000,
        currencyCode: "NGN",
        sourceWording: "Up to ₦10,000.",
        sortOrder: 0,
      },
    ]);

    const planned = planRemediationFromPage({
      rule: publisherRuleForSource(source.slug),
      html: fixture("lsetf-msme.html"),
      url: LSETF_URL,
      sectionKey: "",
      draft: await snapshotOf(draft!.id),
    });
    if ("missingSection" in planned) throw new Error("Unexpected missing section.");
    expect(planned.plan.amountsChanged).toBe(true);
    expect(planned.plan.amounts).toHaveLength(6);

    await replaceFundingAmounts(getDatabase(), ADMIN, draft!.id, planned.plan.amounts);

    const restored = await snapshotOf(draft!.id);
    expect(restored.amounts).toHaveLength(6);
    expect(restored.amounts[0]?.tierLabel).toBe("LSETF Micro Enterprise Loan");

    // Running the same plan again is a no-op, so the command can be re-run.
    const again = planRemediationFromPage({
      rule: publisherRuleForSource(source.slug),
      html: fixture("lsetf-msme.html"),
      url: LSETF_URL,
      sectionKey: "",
      draft: restored,
    });
    if ("missingSection" in again) throw new Error("Unexpected missing section.");
    expect(again.plan.patch).toEqual({});
    expect(again.plan.amountsChanged).toBe(false);
  });

  it("re-derives one call of a sectioned page from its own text", async () => {
    const source = await activate(BOI_SOURCE);
    const listing = `<html><body>
      <a href="${BOI_ADAPTATION_URL}">Adaptation Fund</a>
    </body></html>`;
    await runSource(
      getDatabase(),
      systemContext("discovery"),
      source,
      { trigger: "manual" },
      {
        fetcher: fetcherFor({
          [BOI_LISTING_URL]: page(listing, BOI_LISTING_URL),
          [BOI_ADAPTATION_URL]: page(
            fixture("boi-adaptation-fund.html"),
            BOI_ADAPTATION_URL,
          ),
        }),
      },
    );

    const drafts = await getDatabase().select().from(opportunities);
    expect(drafts).toHaveLength(2);
    const first = drafts.find((row) => row.title.includes("EE1")) ?? drafts[0]!;

    const [sourceRow] = await getDatabase()
      .select({ sectionKey: opportunitySources.sectionKey })
      .from(opportunitySources)
      .where(eq(opportunitySources.opportunityId, first.id));
    expect(sourceRow?.sectionKey).toBeTruthy();

    const planned = planRemediationFromPage({
      rule: publisherRuleForSource(source.slug),
      html: fixture("boi-adaptation-fund.html"),
      url: BOI_ADAPTATION_URL,
      sectionKey: sourceRow!.sectionKey,
      draft: await snapshotOf(first.id),
    });
    if ("missingSection" in planned) throw new Error("Unexpected missing section.");
    // The draft was written by the same rule, so re-deriving it changes nothing.
    expect(planned.plan.patch).toEqual({});
    expect(planned.plan.amountsChanged).toBe(false);
  });

  it("refuses to rewrite the statements of a record that is no longer a draft", async () => {
    const source = await activate(LSETF_SOURCE);
    await runSource(
      getDatabase(),
      systemContext("discovery"),
      source,
      { trigger: "manual" },
      {
        fetcher: fetcherFor({ [LSETF_URL]: page(fixture("lsetf-msme.html"), LSETF_URL) }),
      },
    );
    const [draft] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.title, "MSME Loan Programme"));

    await getDatabase()
      .update(opportunities)
      // A record that has left the draft state must not be rewritten. Publishing
      // needs accepted evidence, which is not what this test is about.
      .set({ status: "verified" })
      .where(eq(opportunities.id, draft!.id));

    await expect(
      replaceFundingAmounts(getDatabase(), ADMIN, draft!.id, []),
    ).rejects.toThrow(/draft or rejected/);

    const remaining = await getDatabase()
      .select()
      .from(opportunityFundingAmounts)
      .where(eq(opportunityFundingAmounts.opportunityId, draft!.id));
    expect(remaining).toHaveLength(6);
  });
});

describe("draft remediation: reviewer edits are not overwritten by a stale page", () => {
  it("leaves a field the page no longer states alone", async () => {
    const source = await activate(LSETF_SOURCE);
    await runSource(
      getDatabase(),
      systemContext("discovery"),
      source,
      { trigger: "manual" },
      {
        fetcher: fetcherFor({ [LSETF_URL]: page(fixture("lsetf-msme.html"), LSETF_URL) }),
      },
    );
    const [draft] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.title, "MSME Loan Programme"));

    const bare = "<html><body><h1>MSME Loan Programme</h1></body></html>";
    const planned = planRemediationFromPage({
      rule: publisherRuleForSource(source.slug),
      html: bare,
      url: LSETF_URL,
      sectionKey: "",
      draft: await snapshotOf(draft!.id),
    });
    if ("missingSection" in planned) throw new Error("Unexpected missing section.");
    expect(planned.plan.patch.closesAt).toBeUndefined();
    expect(planned.plan.amountsChanged).toBe(false);
  });
});

describe("draft remediation: updates go through the draft-only path", () => {
  it("accepts a patch on a draft and refuses it once the draft has moved on", async () => {
    const source = await activate(LSETF_SOURCE);
    await runSource(
      getDatabase(),
      systemContext("discovery"),
      source,
      { trigger: "manual" },
      {
        fetcher: fetcherFor({ [LSETF_URL]: page(fixture("lsetf-msme.html"), LSETF_URL) }),
      },
    );
    const [draft] = await getDatabase()
      .select()
      .from(opportunities)
      .where(eq(opportunities.title, "MSME Loan Programme"));

    await updateOpportunityDraftRecord(getDatabase(), ADMIN, draft!.id, {
      summary: "Re-derived from the source page.",
    });
    await getDatabase()
      .update(opportunities)
      // A record that has left the draft state must not be rewritten. Publishing
      // needs accepted evidence, which is not what this test is about.
      .set({ status: "verified" })
      .where(eq(opportunities.id, draft!.id));

    await expect(
      updateOpportunityDraftRecord(getDatabase(), ADMIN, draft!.id, {
        summary: "Should not be written.",
      }),
    ).rejects.toThrow(/draft or rejected/);
  });
});
