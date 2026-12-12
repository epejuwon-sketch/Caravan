import { describe, expect, it } from 'vitest';
import { formatMinorUnits, parseMinorUnits } from '@/lib/money';
import {
  addInterval,
  canTransition,
  isSubscriptionEntitled,
  isSubscriptionLive,
} from '@/modules/billing/lifecycle';
import { PLAN_CATALOGUE, priceForInterval, type PlanRow } from '@/modules/billing/plans';

const NOW = new Date('2026-03-15T10:00:00.000Z');

describe('money helpers', () => {
  it('parses decimal prices into minor units without floating point', () => {
    expect(parseMinorUnits('12.50')).toBe(1250);
    expect(parseMinorUnits('12.5')).toBe(1250);
    expect(parseMinorUnits('2500')).toBe(250000);
    expect(parseMinorUnits('0')).toBe(0);
    expect(parseMinorUnits('0.01')).toBe(1);
  });

  it('rejects malformed or over-precise amounts', () => {
    expect(parseMinorUnits('12.505')).toBeNull();
    expect(parseMinorUnits('-1')).toBeNull();
    expect(parseMinorUnits('1,000')).toBeNull();
    expect(parseMinorUnits('')).toBeNull();
    expect(parseMinorUnits('abc')).toBeNull();
  });

  it('formats minor units exactly, with grouping and fraction digits', () => {
    expect(formatMinorUnits(250_000, 'NGN')).toBe('₦2,500.00');
    expect(formatMinorUnits(1, 'NGN')).toBe('₦0.01');
    expect(formatMinorUnits(0, 'NGN')).toBe('₦0.00');
    expect(formatMinorUnits(-123_456, 'NGN')).toBe('-₦1,234.56');
    expect(formatMinorUnits(123_456, null)).toBe('1,234.56');
  });

  it('formats currencies with zero minor units', () => {
    expect(formatMinorUnits(500, 'JPY', 0)).toBe('JP¥500');
  });

  it('is exact for amounts beyond float precision', () => {
    // 0.1 + 0.2 in floats is 0.30000000000000004; integers are not.
    expect(formatMinorUnits(10 + 20, 'NGN')).toBe('₦0.30');
    expect(parseMinorUnits('99999999.99')).toBe(9_999_999_999);
  });
});

describe('subscription lifecycle', () => {
  it('allows the documented transitions and refuses the rest', () => {
    expect(canTransition('pending', 'active')).toBe(true);
    expect(canTransition('pending', 'expired')).toBe(true);
    expect(canTransition('active', 'past_due')).toBe(true);
    expect(canTransition('past_due', 'active')).toBe(true);
    expect(canTransition('cancelled', 'active')).toBe(true);
    expect(canTransition('cancelled', 'expired')).toBe(true);

    expect(canTransition('pending', 'past_due')).toBe(false);
    expect(canTransition('expired', 'active')).toBe(false);
    expect(canTransition('active', 'pending')).toBe(false);
    expect(canTransition('active', 'active')).toBe(false);
  });

  it('treats expired as terminal', () => {
    expect(isSubscriptionLive('expired')).toBe(false);
    expect(isSubscriptionLive('cancelled')).toBe(true);
  });

  it('keeps entitlements after cancellation until the paid-through date', () => {
    const paidThrough = new Date('2026-04-15T10:00:00.000Z');
    expect(
      isSubscriptionEntitled(
        { status: 'cancelled', currentPeriodEnd: paidThrough, graceEndsAt: null },
        NOW,
      ),
    ).toBe(true);
    expect(
      isSubscriptionEntitled(
        { status: 'cancelled', currentPeriodEnd: paidThrough, graceEndsAt: null },
        paidThrough,
      ),
    ).toBe(false);
  });

  it('grants past_due access only inside the grace period', () => {
    const graceEndsAt = new Date('2026-03-20T10:00:00.000Z');
    expect(
      isSubscriptionEntitled(
        { status: 'past_due', currentPeriodEnd: NOW, graceEndsAt },
        new Date('2026-03-19T10:00:00.000Z'),
      ),
    ).toBe(true);
    expect(
      isSubscriptionEntitled(
        { status: 'past_due', currentPeriodEnd: NOW, graceEndsAt },
        new Date('2026-03-21T10:00:00.000Z'),
      ),
    ).toBe(false);
    expect(
      isSubscriptionEntitled({ status: 'past_due', currentPeriodEnd: NOW, graceEndsAt: null }, NOW),
    ).toBe(false);
  });

  it('never entitles a pending, suspended or expired subscription', () => {
    for (const status of ['pending', 'suspended', 'expired'] as const) {
      expect(
        isSubscriptionEntitled(
          { status, currentPeriodEnd: new Date('2027-01-01T00:00:00Z'), graceEndsAt: null },
          NOW,
        ),
      ).toBe(false);
    }
  });
});

describe('billing periods', () => {
  it('adds a month and clamps to the end of a short month', () => {
    expect(addInterval(new Date('2026-01-31T00:00:00Z'), 'month').toISOString()).toBe(
      '2026-02-28T00:00:00.000Z',
    );
    expect(addInterval(new Date('2026-03-31T00:00:00Z'), 'month').toISOString()).toBe(
      '2026-04-30T00:00:00.000Z',
    );
    expect(addInterval(new Date('2026-02-15T12:00:00Z'), 'month').toISOString()).toBe(
      '2026-03-15T12:00:00.000Z',
    );
  });

  it('adds a year, including a leap-day purchase', () => {
    expect(addInterval(new Date('2026-02-15T00:00:00Z'), 'year').toISOString()).toBe(
      '2027-02-15T00:00:00.000Z',
    );
    expect(addInterval(new Date('2028-02-29T00:00:00Z'), 'year').toISOString()).toBe(
      '2029-02-28T00:00:00.000Z',
    );
  });
});

describe('plan pricing', () => {
  const plan = {
    ...PLAN_CATALOGUE[1],
    id: 'plan-id',
    createdAt: NOW,
  } as unknown as PlanRow;

  it('returns the price for the chosen interval', () => {
    expect(priceForInterval(plan, 'month')).toEqual({
      amountMinor: plan.monthlyPriceMinor,
      currencyCode: 'NGN',
    });
    expect(priceForInterval(plan, 'year')?.amountMinor).toBe(plan.yearlyPriceMinor);
  });

  it('returns null for an unpriced plan', () => {
    const custom = {
      ...PLAN_CATALOGUE[6],
      id: 'custom-id',
      createdAt: NOW,
    } as unknown as PlanRow;
    expect(priceForInterval(custom, 'month')).toBeNull();
    expect(priceForInterval(custom, 'year')).toBeNull();
  });
});
