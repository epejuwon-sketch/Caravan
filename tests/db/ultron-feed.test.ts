import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getDatabase } from "@/modules/database/client";
import { runMigrations } from "@/modules/database/migrations";
import { seedReferenceData } from "@/modules/database/seed/reference-data";
import { readPublishedFeed } from "@/modules/integrations/ultron/feed";

import {
  makeDraft,
  makeProvider,
  makePublishedOpportunity,
  truncateRegistry,
} from "./registry-helpers";

beforeAll(async () => {
  await runMigrations(getDatabase());
  await seedReferenceData(getDatabase());
});

beforeEach(async () => {
  await truncateRegistry();
});

describe("ULTRON published feed", () => {
  it("returns published records and nothing else", async () => {
    await makePublishedOpportunity({
      slug: "published-ultron-grant",
      title: "Published grant for the command centre",
      provider: {
        slug: "ultron-published-funder",
        officialName: "Ultron Published Funder",
      },
    });
    const provider = await makeProvider({
      slug: "ultron-draft-funder",
      officialName: "Ultron Draft Funder",
    });
    await makeDraft({
      providerId: provider.id,
      slug: "ultron-draft-grant",
      title: "Draft grant that must stay private",
    });

    const page = await readPublishedFeed(getDatabase());

    expect(page.total).toBe(1);
    expect(page.items.map((item) => item.slug)).toEqual(["published-ultron-grant"]);
    expect(page.items[0]?.title).toBe("Published grant for the command centre");
  });

  it("carries the fields a command centre needs, and no applicant data", async () => {
    await makePublishedOpportunity({
      slug: "ultron-feed-shape",
      title: "Feed shape check",
      closesAt: new Date("2027-02-03T11:00:00Z"),
      currencyCode: "GBP",
      fundingMaxMinor: 500_000_000,
    });

    const page = await readPublishedFeed(getDatabase());
    const item = page.items[0];

    expect(item).toBeDefined();
    expect(Object.keys(item ?? {}).sort()).toEqual(
      [
        "amountFixed",
        "amountMax",
        "amountMin",
        "closesAt",
        "currency",
        "id",
        "lastCheckedAt",
        "opensAt",
        "provider",
        "publishedAt",
        "rollingDeadline",
        "slug",
        "summary",
        "title",
        "type",
      ].sort(),
    );
    expect(item?.closesAt).toBe("2027-02-03T11:00:00.000Z");
    expect(item?.currency).toBe("GBP");
    expect(item?.amountMax).toBe(500_000_000);
  });

  it("clamps the page size", async () => {
    await makePublishedOpportunity({ slug: "ultron-page-clamp" });

    const page = await readPublishedFeed(getDatabase(), { limit: 500 });
    expect(page.limit).toBe(50);
  });

  it("filters by country when asked", async () => {
    await makePublishedOpportunity({
      slug: "ultron-ng-grant",
      countryCodes: ["NG"],
      provider: { slug: "ultron-ng-funder", officialName: "Ultron Nigeria Funder" },
      reviewerEmail: "ultron-ng-reviewer@example.com",
    });
    await makePublishedOpportunity({
      slug: "ultron-gb-grant",
      title: "A British grant",
      countryCodes: ["GB"],
      provider: { slug: "ultron-gb-funder", officialName: "Ultron Britain Funder" },
      reviewerEmail: "ultron-gb-reviewer@example.com",
    });

    const page = await readPublishedFeed(getDatabase(), { countryCode: "GB" });
    expect(page.items.map((item) => item.slug)).toEqual(["ultron-gb-grant"]);
  });
});
