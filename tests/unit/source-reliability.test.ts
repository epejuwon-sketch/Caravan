import { describe, expect, it } from "vitest";

import {
  assessReliability,
  type ReliabilitySignals,
} from "@/modules/discovery/governance/reliability";

const STRONG: ReliabilitySignals = {
  officialDomain: true,
  publisherIdentified: true,
  primarySourceAvailable: true,
  retrievalSuccessRate: 1,
  evidenceCompleteness: 1,
  materialCorrections: 0,
  brokenLinks: 0,
  attributionClear: true,
};

describe("source reliability", () => {
  it("returns unknown for a source with no evidence behind it", () => {
    const result = assessReliability({
      officialDomain: false,
      publisherIdentified: false,
      primarySourceAvailable: false,
      retrievalSuccessRate: 0,
      evidenceCompleteness: 0,
      materialCorrections: 0,
      brokenLinks: 0,
      attributionClear: false,
    });
    expect(result.grade).toBe("unknown");
    expect(result.score).toBeLessThan(30);
    expect(result.limitations.length).toBeGreaterThan(1);
  });

  it("does not award high on the strength of an official domain alone", () => {
    const result = assessReliability({
      ...STRONG,
      publisherIdentified: false,
      primarySourceAvailable: false,
      retrievalSuccessRate: 0,
      evidenceCompleteness: 0,
      attributionClear: false,
    });
    expect(result.grade).not.toBe("high");
  });

  it("awards high only when every strong signal is present", () => {
    expect(assessReliability(STRONG).grade).toBe("high");
  });

  it("drops below high when material corrections or broken links are observed", () => {
    expect(assessReliability({ ...STRONG, materialCorrections: 3 }).grade).not.toBe(
      "high",
    );
    expect(assessReliability({ ...STRONG, brokenLinks: 4 }).grade).not.toBe("high");
  });

  it("never awards high to a third-party republisher", () => {
    const result = assessReliability({ ...STRONG, officialDomain: false });
    expect(result.grade).not.toBe("high");
    expect(result.limitations.join(" ")).toMatch(/not the publisher's own domain/);
  });

  it("explains the grade and clamps out-of-range inputs", () => {
    const result = assessReliability({
      ...STRONG,
      retrievalSuccessRate: 42,
      evidenceCompleteness: -3,
    });
    expect(result.reasons.length).toBeGreaterThan(2);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.limitations[0]).toMatch(/heuristic/);
  });
});
