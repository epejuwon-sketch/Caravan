import { describe, expect, it } from 'vitest';
import { formatAmountRange, formatDate, formatDeadline } from '@/lib/money';

describe('formatAmountRange', () => {
  it('returns null when no amount is published', () => {
    expect(
      formatAmountRange({
        amountMin: null,
        amountMax: null,
        currencyCode: null,
        isEstimate: false,
      }),
    ).toBeNull();
  });

  it('formats a naira range without decimals', () => {
    const label = formatAmountRange({
      amountMin: '500000.00',
      amountMax: '2500000.00',
      currencyCode: 'NGN',
      isEstimate: false,
    });
    expect(label).toContain('₦');
    expect(label).toContain('500,000');
    expect(label).toContain('2,500,000');
    expect(label).toContain('–');
  });

  it('formats a single maximum amount', () => {
    const label = formatAmountRange({
      amountMin: null,
      amountMax: '10000',
      currencyCode: 'USD',
      isEstimate: false,
    });
    expect(label).toMatch(/^Up to/);
  });

  it('formats a single minimum amount', () => {
    const label = formatAmountRange({
      amountMin: '10000',
      amountMax: null,
      currencyCode: 'EUR',
      isEstimate: false,
    });
    expect(label).toMatch(/^From/);
  });

  it('marks indicative amounts', () => {
    const label = formatAmountRange({
      amountMin: '1000',
      amountMax: '1000',
      currencyCode: 'GBP',
      isEstimate: true,
    });
    expect(label).toContain('(indicative)');
  });

  it('falls back to the raw code for unknown currencies', () => {
    const label = formatAmountRange({
      amountMin: '1000',
      amountMax: null,
      currencyCode: 'ZZZ',
      isEstimate: false,
    });
    expect(label).toContain('ZZZ');
    expect(label).toContain('1,000');
  });

  it('handles amounts without a currency code', () => {
    const label = formatAmountRange({
      amountMin: '500',
      amountMax: null,
      currencyCode: null,
      isEstimate: false,
    });
    expect(label).toBe('From 500');
  });
});

describe('date formatting', () => {
  it('formats dates in UTC for stable rendering', () => {
    expect(formatDate(new Date('2026-03-31T23:30:00Z'))).toBe('31 Mar 2026');
  });

  it('labels deadlines as UTC', () => {
    expect(formatDeadline('2026-03-31T12:00:00Z')).toBe('31 Mar 2026 (UTC)');
  });

  it('returns null for missing or invalid dates', () => {
    expect(formatDate(null)).toBeNull();
    expect(formatDate('not-a-date')).toBeNull();
    expect(formatDeadline(null)).toBeNull();
  });
});
