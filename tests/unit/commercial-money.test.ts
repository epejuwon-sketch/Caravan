import { describe, expect, it } from "vitest";

import {
  MAX_MINOR,
  MoneyError,
  assertMinor,
  formatMoney,
  multiplyMinor,
  sumMinor,
} from "@/modules/commercial/money";

describe("money arithmetic", () => {
  it("refuses fractional, negative and oversized minor amounts", () => {
    expect(() => assertMinor(12.5)).toThrow(MoneyError);
    expect(() => assertMinor(-1)).toThrow(MoneyError);
    expect(() => assertMinor(MAX_MINOR + 1)).toThrow(MoneyError);
    expect(assertMinor(0)).toBe(0);
  });

  it("sums minor units without floating point drift", () => {
    expect(sumMinor([10, 20, 30])).toBe(60);
    expect(sumMinor([0.1 * 1000, 0.2 * 1000])).toBe(300);
  });

  it("multiplies by a decimal quantity and rounds half away from zero", () => {
    expect(multiplyMinor(1000, "1.5")).toBe(1500);
    expect(multiplyMinor(999, "1")).toBe(999);
    expect(multiplyMinor(1, "0.5")).toBe(1);
    expect(multiplyMinor(3, "0.5")).toBe(2);
    expect(() => multiplyMinor(100, "1.2345")).toThrow(MoneyError);
    expect(() => multiplyMinor(100, "-1")).toThrow(MoneyError);
  });

  it("formats minor units without converting through a float", () => {
    expect(formatMoney(1_500_000, "NGN")).toBe("₦15,000.00");
    expect(formatMoney(99, "USD")).toBe("$0.99");
    expect(formatMoney(-250, "NGN")).toBe("-₦2.50");
    expect(formatMoney(1_000, "JPY", 0, "en-NG")).toBe("¥1,000");
  });
});
