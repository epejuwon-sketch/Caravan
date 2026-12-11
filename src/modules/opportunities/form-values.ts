/**
 * Form parsing for the shared opportunity form.
 *
 * Both platform staff and provider members submit the same fields; the provider
 * service overrides the provider and source columns, so this parser stays purely
 * about turning form strings into the shape the validator expects.
 */
import { wallClockToUtc } from '@/lib/datetime';

export const OPPORTUNITY_FIELDS = [
  'slug',
  'title',
  'summary',
  'description',
  'fundingType',
  'fundingModel',
  'categoryId',
  'providerId',
  'sourceId',
  'currencyCode',
  'amountMin',
  'amountMax',
  'amountFixed',
  'fundingCertainty',
  'equityPercent',
  'loanInterestRatePercent',
  'loanRepaymentTerms',
  'disbursementSchedule',
  'programmeBudgetAmount',
  'programmeBudgetCurrencyCode',
  'awardsAvailable',
  'fundingDurationMonths',
  'geographicScope',
  'countryCode',
  'regionCode',
  'eligibilitySummary',
  'opensAt',
  'closesAt',
  'deadlineTimezone',
  'officialUrl',
  'dataConfidence',
] as const;

/** Checkbox values arrive only when ticked, so absence means false. */
export function checkbox(formData: FormData, name: string): boolean {
  const value = formData.get(name);
  return value === 'on' || value === 'true';
}

export function opportunityFormValues(formData: FormData): Record<string, unknown> {
  const base: Record<string, unknown> = {};
  for (const name of OPPORTUNITY_FIELDS) {
    const value = formData.get(name);
    if (typeof value === 'string') base[name] = value;
  }

  base.applicantTypes = formData
    .getAll('applicantTypes')
    .filter((entry) => typeof entry === 'string');
  base.amountIsEstimate = checkbox(formData, 'amountIsEstimate');

  // Deadlines are entered as the provider states them, in the provider's zone.
  const timezone = typeof base.deadlineTimezone === 'string' ? base.deadlineTimezone : null;
  for (const name of ['opensAt', 'closesAt'] as const) {
    const raw = base[name];
    base[name] =
      typeof raw === 'string' && raw.trim() !== '' ? wallClockToUtc(raw, timezone) : undefined;
  }

  return base;
}
