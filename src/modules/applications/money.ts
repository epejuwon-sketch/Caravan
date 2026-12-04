/**
 * Money arithmetic for application budgets and awards.
 *
 * Every amount is an integer count of minor units, which is how the rest of the
 * schema stores money. Parsing and multiplication go through `BigInt` so a
 * large budget cannot drift by a cent, and a decimal with more precision than
 * the currency allows is refused rather than silently rounded.
 */

/** Ten trillion minor units; beyond this a value is almost certainly a typo. */
export const MAX_AMOUNT_MINOR = 10_000_000_000_000;

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyError";
  }
}

export function assertAmountMinor(value: number, label = "amount"): number {
  if (!Number.isInteger(value)) {
    throw new MoneyError(`The ${label} must be a whole number of minor units.`);
  }
  if (value < 0) throw new MoneyError(`The ${label} cannot be negative.`);
  if (value > MAX_AMOUNT_MINOR) throw new MoneyError(`The ${label} is too large.`);
  return value;
}

/** Parses "1,234.50" into 123450 minor units at the given scale. */
export function parseDecimalToMinor(input: string, scale = 2): number {
  const trimmed = input.trim().replaceAll(",", "").replace(/^\+/, "");
  if (trimmed === "") throw new MoneyError("Enter an amount.");
  const match = /^(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) throw new MoneyError(`"${input}" is not a valid amount.`);

  const whole = match[1] ?? "0";
  const fraction = match[2] ?? "";
  if (fraction.length > scale) {
    throw new MoneyError(`Use at most ${scale} decimal places.`);
  }

  const padded = fraction.padEnd(scale, "0");
  const minor = BigInt(`${whole}${padded}`);
  if (minor > BigInt(MAX_AMOUNT_MINOR)) throw new MoneyError("That amount is too large.");
  return Number(minor);
}

export function formatMinorUnits(minor: number, currency: string): string {
  const digits = minor / 100;
  try {
    return new Intl.NumberFormat("en-NG", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(digits);
  } catch {
    return `${currency} ${digits.toFixed(2)}`;
  }
}

/**
 * Multiplies a unit cost by a quantity with up to three decimal places.
 * Rounds half away from zero, matching the arithmetic a reviewer would do by
 * hand, and does it in `BigInt` so no floating-point error can creep in.
 */
export function multiplyQuantity(unitCostMinor: number, quantity: string): number {
  assertAmountMinor(unitCostMinor, "unit cost");

  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(quantity.trim());
  if (!match) throw new MoneyError("The quantity must be a positive number.");
  const whole = match[1] ?? "0";
  const fraction = (match[2] ?? "").padEnd(3, "0");
  const milli = BigInt(`${whole}${fraction}`);
  if (milli <= 0n) throw new MoneyError("The quantity must be greater than zero.");

  const product = BigInt(unitCostMinor) * milli;
  const rounded = (product + 500n) / 1000n;
  if (rounded > BigInt(MAX_AMOUNT_MINOR))
    throw new MoneyError("That total is too large.");
  return Number(rounded);
}

export type Contribution = "requested" | "applicant" | "other";

export interface BudgetLine {
  readonly contribution: Contribution;
  readonly totalMinor: number;
}

export interface BudgetTotals {
  readonly requested: number;
  readonly applicant: number;
  readonly other: number;
  readonly total: number;
}

export function budgetTotals(lines: readonly BudgetLine[]): BudgetTotals {
  const totals = { requested: 0, applicant: 0, other: 0, total: 0 };
  for (const line of lines) {
    assertAmountMinor(line.totalMinor, "line total");
    totals[line.contribution] += line.totalMinor;
    totals.total += line.totalMinor;
  }
  return totals;
}

/** Planned, confirmed and received money are separate sums, never one figure. */
export function disbursementTotals(
  rows: readonly {
    readonly status: "planned" | "confirmed" | "received";
    readonly amountMinor: number;
  }[],
): { readonly planned: number; readonly confirmed: number; readonly received: number } {
  const totals = { planned: 0, confirmed: 0, received: 0 };
  for (const row of rows) {
    assertAmountMinor(row.amountMinor, "instalment");
    totals[row.status] += row.amountMinor;
  }
  return totals;
}
