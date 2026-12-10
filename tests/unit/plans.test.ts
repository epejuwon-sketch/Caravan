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

  it('marks every plan as not purchasable while billing is unbuilt', () => {
    for (const plan of PLAN_CATALOGUE) {
      expect(plan.purchasable).toBe(false);
    }
  });

  it('has unique codes and at least one entitlement each', () => {
    const codes = new Set(PLAN_CATALOGUE.map((plan) => plan.code));
    expect(codes.size).toBe(PLAN_CATALOGUE.length);
    for (const plan of PLAN_CATALOGUE) {
      expect(plan.entitlements.length).toBeGreaterThan(0);
    }
  });
});
