export type AmountRangeInput = {
  amountMin: string | null;
  amountMax: string | null;
  /** A single confirmed award amount, when the provider states one figure. */
  amountFixed?: string | null;
  currencyCode: string | null;
  isEstimate: boolean;
};

function formatAmount(amount: string, currencyCode: string | null): string {
  const value = Number(amount);
  if (!Number.isFinite(value)) {
    return currencyCode ? `${currencyCode} ${amount}` : amount;
  }

  if (currencyCode) {
    try {
      return new Intl.NumberFormat('en-NG', {
        style: 'currency',
        currency: currencyCode,
        maximumFractionDigits: 0,
      }).format(value);
    } catch {
      return `${currencyCode} ${new Intl.NumberFormat('en-NG', { maximumFractionDigits: 0 }).format(value)}`;
    }
  }

  return new Intl.NumberFormat('en-NG', { maximumFractionDigits: 0 }).format(value);
}

/** Human-readable funding amount. Returns null when the opportunity publishes no amount. */
export function formatAmountRange(input: AmountRangeInput): string | null {
  const { amountMin, amountMax, amountFixed, currencyCode, isEstimate } = input;

  if (!amountMin && !amountMax && amountFixed) {
    const label = formatAmount(amountFixed, currencyCode);
    return isEstimate ? `${label} (indicative)` : label;
  }

  if (!amountMin && !amountMax) {
    return null;
  }

  let label: string;
  if (amountMin && amountMax) {
    label =
      amountMin === amountMax
        ? formatAmount(amountMin, currencyCode)
        : `${formatAmount(amountMin, currencyCode)} – ${formatAmount(amountMax, currencyCode)}`;
  } else {
    const single = (amountMin ?? amountMax) as string;
    label = amountMin
      ? `From ${formatAmount(single, currencyCode)}`
      : `Up to ${formatAmount(single, currencyCode)}`;
  }

  return isEstimate ? `${label} (indicative)` : label;
}

export function formatDate(value: Date | string | null): string | null {
  if (!value) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * Billing amounts are integers in the currency's minor unit (kobo, cents). The
 * helpers below never convert through a float: the integer part is formatted as
 * an integer and the fraction is appended from the digit string.
 */
export function formatMinorUnits(
  amountMinor: number,
  currencyCode: string | null,
  minorUnits = 2,
): string {
  if (!Number.isSafeInteger(amountMinor)) {
    return currencyCode ? `${currencyCode} ${amountMinor}` : String(amountMinor);
  }

  const negative = amountMinor < 0;
  const absolute = Math.abs(amountMinor);
  const divisor = 10 ** minorUnits;
  const whole = Math.trunc(absolute / divisor);
  const fraction = String(absolute % divisor).padStart(minorUnits, '0');

  const wholeLabel = new Intl.NumberFormat('en-NG').format(whole);
  const amountLabel = minorUnits > 0 ? `${wholeLabel}.${fraction}` : wholeLabel;
  const sign = negative ? '-' : '';

  if (!currencyCode) {
    return `${sign}${amountLabel}`;
  }

  try {
    const symbol = new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: currencyCode,
      minimumFractionDigits: minorUnits,
      maximumFractionDigits: minorUnits,
    })
      .formatToParts(0)
      .find((part) => part.type === 'currency')?.value;
    return symbol ? `${sign}${symbol}${amountLabel}` : `${sign}${currencyCode} ${amountLabel}`;
  } catch {
    return `${sign}${currencyCode} ${amountLabel}`;
  }
}

/**
 * Parses a human price such as "12.50" into minor units without floating point
 * arithmetic. Returns null for anything that is not a non-negative amount with
 * at most `minorUnits` decimal places.
 */
export function parseMinorUnits(input: string, minorUnits = 2): number | null {
  const trimmed = input.trim();
  const match = new RegExp(`^(\\d+)(?:\\.(\\d{1,${minorUnits}}))?$`).exec(trimmed);
  if (!match) return null;

  const whole = Number.parseInt(match[1] ?? '0', 10);
  const fraction = Number.parseInt((match[2] ?? '').padEnd(minorUnits, '0') || '0', 10);
  const value = whole * 10 ** minorUnits + fraction;
  return Number.isSafeInteger(value) ? value : null;
}

export function sumMinorUnits(amounts: readonly number[]): number {
  return amounts.reduce((total, amount) => total + amount, 0);
}
