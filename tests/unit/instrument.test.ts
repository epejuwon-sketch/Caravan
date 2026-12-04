import { describe, expect, it } from "vitest";

import {
  checkInstrumentConsistency,
  deriveInstrument,
} from "@/modules/opportunities/instrument";

describe("financial instrument derivation", () => {
  it("derives a procurement contract from a tender", () => {
    expect(deriveInstrument("tender", null)).toBe("procurement_contract");
  });

  it("derives a scholarship award from a scholarship", () => {
    expect(deriveInstrument("scholarship", "grant")).toBe("scholarship_award");
  });

  it("derives a grant from a grant funding structure", () => {
    expect(deriveInstrument("government_grant", "grant")).toBe("grant");
  });

  it("derives equity from an equity funding structure", () => {
    expect(deriveInstrument("other", "equity")).toBe("equity_investment");
  });

  it("returns null rather than guessing when nothing determines the instrument", () => {
    expect(deriveInstrument("support_programme", null)).toBeNull();
  });

  it("rejects an instrument that contradicts the category", () => {
    expect(checkInstrumentConsistency("tender", "grant")).toMatch(/procurement_contract/);
    expect(checkInstrumentConsistency("tender", "procurement_contract")).toBeNull();
    expect(checkInstrumentConsistency("grant", "loan")).toBeNull();
  });
});
