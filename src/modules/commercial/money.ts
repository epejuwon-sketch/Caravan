/**
 * Exact money arithmetic for commercial records.
 *
 * Amounts are integer minor units. Multiplication by a decimal quantity and
 * formatting both go through `BigInt`, so no authoritative figure is ever the
 * result of binary floating point.
 */

export const MAX_MINOR = 10_000_000_000_000;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

export function assertMinor(value: number, label = "amount"): number {
  if (!Number.isInteger(value)) {
    throw new MoneyError(`The ${label} must be a whole number of minor units.`);
  }
  if (value < 0) throw new MoneyError(`The ${label} cannot be negative.`);
  if (value > MAX_MINOR) throw new MoneyError(`The ${label} is too large.`);
  return value;
}

export function sumMinor(values: readonly number[]): number {
  return Number(values.reduce((total, value) => total + BigInt(assertMinor(value)), 0n));
}

/**
 * Multiplies a unit amount by a decimal quantity such as "1.5", rounding half
 * away from zero at the minor unit. Quantities are read as strings so a caller
 * cannot smuggle a float in.
 */
export function multiplyMinor(unitAmountMinor: number, quantity: string): number {
  assertMinor(unitAmountMinor, "unit amount");
  const match = /^(\d{1,9})(?:\.(\d{1,3}))?$/.exec(quantity.trim());
  if (!match) throw new MoneyError(`"${quantity}" is not a valid quantity.`);
  const whole = BigInt(match[1] ?? "0");
  const fraction = BigInt((match[2] ?? "").padEnd(3, "0"));
  const scale = 1000n;
  const numerator = BigInt(unitAmountMinor) * (whole * scale + fraction);
  const rounded = (numerator + scale / 2n) / scale;
  const result = Number(rounded);
  if (result > MAX_MINOR) throw new MoneyError("That amount is too large.");
  return result;
}

/** Formats minor units without floating point, e.g. 1500000 → "₦15,000.00". */
export function formatMoney(
  minor: number,
  currency: string,
  minorUnit = 2,
  locale = "en-NG",
): string {
  const negative = minor < 0;
  const absolute = BigInt(Math.abs(minor));
  const divisor = 10n ** BigInt(minorUnit);
  const whole = absolute / divisor;
  const fraction = absolute % divisor;
  const fractionText =
    minorUnit === 0 ? "" : `.${fraction.toString().padStart(minorUnit, "0")}`;
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const symbol = currencySymbol(currency, locale);
  return `${negative ? "-" : ""}${symbol}${grouped}${fractionText}`;
}

function currencySymbol(currency: string, locale: string): string {
  try {
    const parts = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      currencyDisplay: "narrowSymbol",
    }).formatToParts(0);
    return parts.find((part) => part.type === "currency")?.value ?? `${currency} `;
  } catch {
    return `${currency} `;
  }
}
