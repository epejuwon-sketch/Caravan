import { describe, expect, it } from "vitest";

import { statusPath } from "@/modules/discovery/governance/manifest-apply";
import {
  isReviewStale,
  parseManifest,
  reviewExpiry,
  sourceGovernanceManifestSchema,
} from "@/modules/discovery/governance/manifest";

/**
 * The manifest is the only committed record of why a source may be crawled, so
 * these tests cover the rules that keep an unsafe entry out of the file.
 */

function entry(overrides: Record<string, unknown> = {}) {
  return {
    slug: "example-source",
    publisher: "Example Publisher",
    countryCode: "NG",
    domains: ["example.org"],
    opportunitiesUrl: "https://example.org/grants",
    retrieval: {
      method: "html",
      strategy: "listing_page",
      pollingIntervalMinutes: 1440,
      restrictions: ["Public listing pages only."],
    },
    decision: "approved",
    terms: {
      status: "permitted",
      evidenceUrl: "https://example.org/terms",
      observed: "The terms permit reuse with attribution.",
    },
    robots: {
      status: "permitted",
      evidenceUrl: "https://example.org/robots.txt",
      observed: "disallowed_paths",
    },
    review: {
      reviewedBy: "Reviewer",
      reviewedAt: "2026-12-05",
      reason: "Reviewed the terms and robots policy before approving retrieval.",
    },
    evidenceMaxAgeDays: 180,
    ...overrides,
  };
}

function manifest(sources: unknown[]) {
  return {
    manifestVersion: "1.0.0",
    updatedAt: "2026-12-05",
    reviewerPolicy: "Reviews name the accountable reviewer and the evidence date.",
    sources,
  };
}

describe("governance manifest schema", () => {
  it("accepts a well-formed entry", () => {
    const parsed = parseManifest(manifest([entry()]));
    expect(parsed.sources[0]?.slug).toBe("example-source");
    expect(parsed.sources[0]?.decision).toBe("approved");
  });

  it("rejects a duplicate slug", () => {
    const result = sourceGovernanceManifestSchema.safeParse(manifest([entry(), entry()]));
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("Duplicate manifest entry");
  });

  it("refuses to approve a source whose terms are not permitted", () => {
    const result = sourceGovernanceManifestSchema.safeParse(
      manifest([
        entry({
          terms: {
            status: "prohibited",
            evidenceUrl: "https://example.org/terms",
            observed: "The terms prohibit republication.",
          },
        }),
      ]),
    );
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("permitted terms");
  });

  it("refuses to approve a source whose robots.txt is not a robots file", () => {
    const result = sourceGovernanceManifestSchema.safeParse(
      manifest([
        entry({
          robots: {
            status: "permitted",
            evidenceUrl: "https://example.org/robots.txt",
            observed: "not_a_robots_file",
          },
        }),
      ]),
    );
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain(
      "robots.txt is not a robots file",
    );
  });

  it("rejects an unknown field instead of silently dropping it", () => {
    const result = sourceGovernanceManifestSchema.safeParse(
      manifest([entry({ apiKey: "sk-live-should-not-be-here" })]),
    );
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("Unrecognized key");
  });

  it("refuses to parse a document that carries a secret", () => {
    expect(() =>
      parseManifest(manifest([entry({ credentials: { token: "abc" } })])),
    ).toThrow(/must not contain secrets/);
  });

  it("rejects an opportunities URL outside the entry's domains", () => {
    const result = sourceGovernanceManifestSchema.safeParse(
      manifest([entry({ opportunitiesUrl: "https://other.example/grants" })]),
    );
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain(
      "not inside the entry's domains",
    );
  });

  it("rejects a review dated after the manifest", () => {
    const result = sourceGovernanceManifestSchema.safeParse(
      manifest([
        entry({
          review: {
            reviewedBy: "Reviewer",
            reviewedAt: "2027-01-01",
            reason: "Reviewed the terms and robots policy before approving retrieval.",
          },
        }),
      ]),
    );
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("cannot be newer");
  });

  it("accepts a blocked entry with an unreadable robots file", () => {
    const parsed = parseManifest(
      manifest([
        entry({
          decision: "blocked",
          terms: {
            status: "not_reviewed",
            evidenceUrl: "https://example.org/privacy",
            observed: "No terms of use could be reviewed.",
          },
          robots: {
            status: "not_reviewed",
            evidenceUrl: "https://example.org/robots.txt",
            observed: "not_a_robots_file",
          },
        }),
      ]),
    );
    expect(parsed.sources[0]?.decision).toBe("blocked");
  });
});

describe("manifest review freshness", () => {
  it("expires a review after its window", () => {
    expect(reviewExpiry("2026-01-01", 90).toISOString()).toBe("2026-04-01T00:00:00.000Z");
  });

  it("treats an old review as stale and a recent one as current", () => {
    const parsed = parseManifest(manifest([entry()]));
    const source = parsed.sources[0]!;
    expect(isReviewStale(source, new Date("2026-12-10T00:00:00Z"))).toBe(false);
    expect(isReviewStale(source, new Date("2027-06-04T00:00:00Z"))).toBe(true);
  });
});

describe("lifecycle paths", () => {
  it("takes one step from paused to active", () => {
    expect(statusPath("paused", "active")).toEqual(["active"]);
  });

  it("walks through review before activation from discovered", () => {
    expect(statusPath("discovered", "active")).toEqual(["under_review", "active"]);
  });

  it("allows a first-decision refusal", () => {
    expect(statusPath("discovered", "blocked")).toEqual(["blocked"]);
    expect(statusPath("paused", "blocked")).toEqual(["blocked"]);
  });

  it("returns an empty path for a source already in the target state", () => {
    expect(statusPath("active", "active")).toEqual([]);
  });

  it("has no path out of retired", () => {
    expect(statusPath("retired", "active")).toBeNull();
  });
});
