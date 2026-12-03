import { describe, expect, it } from "vitest";

import {
  computeAvailability,
  formatDate,
  formatFunding,
  isSourceFresh,
  SOURCE_FRESHNESS_DAYS,
} from "@/modules/opportunities/availability";
import {
  evidenceClaimSchema,
  opportunityDraftSchema,
  opportunitySourceSchema,
  catalogueQuerySchema,
} from "@/modules/opportunities/validation";

const NOW = new Date("2026-12-03T12:00:00Z");

const base = {
  status: "published" as const,
  opensAt: null,
  closesAt: null,
  rollingDeadline: false,
  lastSourceCheckedAt: new Date("2026-11-30T12:00:00Z"),
  deadlineTimezone: "Africa/Lagos",
};

describe("availability", () => {
  it("reports an open listing when the deadline is in the future and the source is fresh", () => {
    const result = computeAvailability(
      { ...base, closesAt: new Date("2027-03-31T12:00:00Z") },
      NOW,
    );
    expect(result.state).toBe("open");
    expect(result.acceptsApplications).toBe(true);
    expect(result.detail).toContain("31 March 2027");
  });

  it("never says open when the source has not been checked recently", () => {
    const result = computeAvailability(
      {
        ...base,
        closesAt: new Date("2027-03-31T12:00:00Z"),
        lastSourceCheckedAt: new Date("2025-01-01T00:00:00Z"),
      },
      NOW,
    );
    expect(result.state).toBe("unconfirmed");
    expect(result.acceptsApplications).toBe(false);
    expect(result.label).toBe("Check the official source");
  });

  it("treats a missing check date as unconfirmed", () => {
    const result = computeAvailability(
      { ...base, lastSourceCheckedAt: null, closesAt: new Date("2027-01-01T00:00:00Z") },
      NOW,
    );
    expect(result.state).toBe("unconfirmed");
  });

  it("closes a listing whose deadline has passed even if the row is still published", () => {
    const result = computeAvailability(
      { ...base, closesAt: new Date("2026-11-01T00:00:00Z") },
      NOW,
    );
    expect(result.state).toBe("closed");
    expect(result.acceptsApplications).toBe(false);
  });

  it("reports a future opening date without implying applications are open", () => {
    const result = computeAvailability(
      {
        ...base,
        opensAt: new Date("2027-01-15T00:00:00Z"),
        closesAt: new Date("2027-03-31T00:00:00Z"),
      },
      NOW,
    );
    expect(result.state).toBe("opening_soon");
    expect(result.acceptsApplications).toBe(false);
  });

  it("supports rolling programmes", () => {
    const result = computeAvailability({ ...base, rollingDeadline: true }, NOW);
    expect(result.state).toBe("rolling");
    expect(result.acceptsApplications).toBe(true);
  });

  it("treats archived and expired records as unavailable", () => {
    expect(computeAvailability({ ...base, status: "archived" }, NOW).state).toBe(
      "withdrawn",
    );
    expect(computeAvailability({ ...base, status: "expired" }, NOW).state).toBe("closed");
    expect(computeAvailability({ ...base, status: "draft" }, NOW).state).toBe(
      "unconfirmed",
    );
  });

  it("measures freshness against the documented window", () => {
    const fresh = new Date(NOW.getTime() - (SOURCE_FRESHNESS_DAYS - 1) * 86_400_000);
    const stale = new Date(NOW.getTime() - (SOURCE_FRESHNESS_DAYS + 1) * 86_400_000);
    expect(isSourceFresh(fresh, NOW)).toBe(true);
    expect(isSourceFresh(stale, NOW)).toBe(false);
  });
});

describe("formatting", () => {
  it("formats a fixed award, a range, and open-ended amounts without inventing figures", () => {
    expect(
      formatFunding({
        fixedAwardMinor: 500_000_000,
        fundingMinMinor: null,
        fundingMaxMinor: null,
        currencyCode: "NGN",
      }),
    ).toContain("5,000,000");

    expect(
      formatFunding({
        fixedAwardMinor: null,
        fundingMinMinor: 100_000_000,
        fundingMaxMinor: 500_000_000,
        currencyCode: "NGN",
      }),
    ).toContain("–");

    expect(
      formatFunding({
        fixedAwardMinor: null,
        fundingMinMinor: 100_000_000,
        fundingMaxMinor: null,
        currencyCode: "GBP",
      }),
    ).toMatch(/^From /);

    expect(
      formatFunding({
        fixedAwardMinor: null,
        fundingMinMinor: null,
        fundingMaxMinor: 100_000_000,
        currencyCode: "GBP",
      }),
    ).toMatch(/^Up to /);

    expect(
      formatFunding({
        fixedAwardMinor: null,
        fundingMinMinor: null,
        fundingMaxMinor: null,
        currencyCode: null,
      }),
    ).toBe("Amount not stated");
  });

  it("formats dates in the deadline timezone", () => {
    const value = new Date("2027-03-31T23:30:00Z");
    expect(formatDate(value, "Africa/Lagos")).toBe("1 April 2027");
    expect(formatDate(value, "UTC")).toBe("31 March 2027");
  });

  it("falls back instead of throwing on an unknown timezone", () => {
    expect(() => formatDate(new Date("2027-03-31T12:00:00Z"), "Not/AZone")).not.toThrow();
  });
});

describe("validation", () => {
  const validDraft = {
    slug: "lagos-sme-grant",
    title: "Lagos SME grant",
    summary: "A grant for Lagos SMEs.",
    description: "Full description of the grant.",
    providerId: "00000000-0000-4000-8000-000000000000",
    opportunityType: "grant" as const,
    fundingMinMinor: 100_000_00,
    fundingMaxMinor: 500_000_00,
    currencyCode: "NGN",
  };

  it("accepts a well-formed draft", () => {
    expect(opportunityDraftSchema.safeParse(validDraft).success).toBe(true);
  });

  it("rejects an amount without a currency", () => {
    const result = opportunityDraftSchema.safeParse({
      ...validDraft,
      currencyCode: null,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a fixed award combined with a range", () => {
    const result = opportunityDraftSchema.safeParse({
      ...validDraft,
      fixedAwardMinor: 100,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a rolling programme with a closing date", () => {
    const result = opportunityDraftSchema.safeParse({
      ...validDraft,
      rollingDeadline: true,
      closesAt: new Date("2027-01-01T00:00:00Z"),
    });
    expect(result.success).toBe(false);
  });

  it("rejects a closing date before the opening date", () => {
    const result = opportunityDraftSchema.safeParse({
      ...validDraft,
      opensAt: new Date("2027-02-01T00:00:00Z"),
      closesAt: new Date("2027-01-01T00:00:00Z"),
    });
    expect(result.success).toBe(false);
  });

  it("rejects a non-http source URL", () => {
    const result = opportunitySourceSchema.safeParse({
      opportunityId: "00000000-0000-4000-8000-000000000000",
      sourceUrl: "javascript:alert(1)",
      sourceTitle: "Source",
      sourceType: "provider_page",
      retrievedAt: new Date("2026-12-01T00:00:00Z"),
      lastCheckedAt: new Date("2026-12-02T00:00:00Z"),
    });
    expect(result.success).toBe(false);
  });

  it("rejects a check that precedes retrieval", () => {
    const result = opportunitySourceSchema.safeParse({
      opportunityId: "00000000-0000-4000-8000-000000000000",
      sourceUrl: "https://example.com/source",
      sourceTitle: "Source",
      sourceType: "provider_page",
      retrievedAt: new Date("2026-12-02T00:00:00Z"),
      lastCheckedAt: new Date("2026-12-01T00:00:00Z"),
    });
    expect(result.success).toBe(false);
  });

  it("requires an excerpt or a value on evidence", () => {
    const result = evidenceClaimSchema.safeParse({
      opportunityId: "00000000-0000-4000-8000-000000000000",
      sourceId: "00000000-0000-4000-8000-000000000000",
      claim: "deadline",
    });
    expect(result.success).toBe(false);
  });

  it("normalises catalogue query parameters", () => {
    const parsed = catalogueQuerySchema.parse({ countryCode: "ng", page: "3" });
    expect(parsed.countryCode).toBe("NG");
    expect(parsed.page).toBe(3);
  });
});
