import { describe, expect, it } from 'vitest';
import { PLAN_CATALOGUE } from '@/modules/billing/plans';

describe('PLAN_CATALOGUE', () => {
  it('defines the seven commercial tiers in order', () => {
    expect(PLAN_CATALOGUE.map((plan) => plan.code)).toEqual([
      'free',
      'starter',
      'pro',
      'business',
      'enterprise',
      'institutional',
      'custom',
    ]);
  });

  it('prices every self-serve plan in whole minor units', () => {
    for (const plan of PLAN_CATALOGUE) {
      for (const amount of [plan.monthlyPriceMinor, plan.yearlyPriceMinor]) {
        if (amount === null) continue;
        expect(Number.isSafeInteger(amount)).toBe(true);
        expect(amount).toBeGreaterThanOrEqual(0);
      }
      // Custom is quoted by staff: an unpriced plan cannot be checked out.
      if (plan.code === 'custom') {
        expect(plan.monthlyPriceMinor).toBeNull();
        expect(plan.yearlyPriceMinor).toBeNull();
      } else {
        expect(plan.monthlyPriceMinor).not.toBeNull();
        expect(plan.yearlyPriceMinor).not.toBeNull();
      }
    }
  });

  it('keeps organisation seats out of individual plans', () => {
    for (const plan of PLAN_CATALOGUE) {
      if (!plan.requiresOrganisation) {
        expect(plan.entitlements).not.toContain('organisation.seats');
      }
    }
    const business = PLAN_CATALOGUE.find((plan) => plan.code === 'business');
    expect(business?.entitlements).toContain('organisation.seats');
  });

  it('has unique codes and at least one entitlement each', () => {
    const codes = new Set(PLAN_CATALOGUE.map((plan) => plan.code));
    expect(codes.size).toBe(PLAN_CATALOGUE.length);
    for (const plan of PLAN_CATALOGUE) {
      expect(plan.entitlements.length).toBeGreaterThan(0);
    }
  });
});
