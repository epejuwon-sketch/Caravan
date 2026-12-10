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

export function formatDeadline(value: Date | string | null): string | null {
  const formatted = formatDate(value);
  return formatted ? `${formatted} (UTC)` : null;
}
