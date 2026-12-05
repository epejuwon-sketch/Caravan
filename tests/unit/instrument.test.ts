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

  it("treats an award as money being awarded, not a prize (W-L2)", () => {
    // UKRI calls a research grant round "small awards"; the page states the
    // instrument, and "award" is not evidence of a prize.
    expect(deriveInstrument("award", null)).toBe("grant");
    expect(checkInstrumentConsistency("award", "prize")).toMatch(/grant/);
    expect(checkInstrumentConsistency("award", "grant")).toBeNull();
    expect(deriveInstrument("prize", null)).toBe("prize");
    expect(deriveInstrument("competition", null)).toBe("prize");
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
