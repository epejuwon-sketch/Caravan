import { describe, expect, it } from 'vitest';
import { comparisonValue, COMPARISON_ROWS } from '@/modules/billing/capabilities';
import {
  cheapestPlanGranting,
  decideEntitlement,
  type EffectiveEntitlements,
} from '@/modules/billing/entitlements';
import { annualSavingMinor, PLAN_CATALOGUE, planRank } from '@/modules/billing/plans';
import { calendarMonthPeriod, usagePeriodFor } from '@/modules/billing/usage';

const plan = (code: string) => {
  const found = PLAN_CATALOGUE.find((entry) => entry.code === code);
  if (!found) throw new Error(`missing plan ${code}`);
  return found;
};

describe('approved commercial catalogue', () => {
  it('prices every self-serve plan exactly as approved, in kobo', () => {
    const expected: Record<string, [number, number]> = {
      free: [0, 0],
      starter: [350_000, 3_500_000],
      pro: [950_000, 9_500_000],
      business: [2_500_000, 25_000_000],
      enterprise: [7_500_000, 75_000_000],
      institutional: [15_000_000, 150_000_000],
    };

    for (const [code, [monthly, yearly]] of Object.entries(expected)) {
      expect(plan(code).monthlyPriceMinor, `${code} monthly`).toBe(monthly);
      expect(plan(code).yearlyPriceMinor, `${code} yearly`).toBe(yearly);
      expect(plan(code).currencyCode).toBe('NGN');
    }

    expect(plan('custom').monthlyPriceMinor).toBeNull();
    expect(plan('custom').yearlyPriceMinor).toBeNull();
  });

  it('charges annual billing as ten months', () => {
    for (const entry of PLAN_CATALOGUE) {
      const saving = annualSavingMinor(entry);
      if (entry.monthlyPriceMinor === null || entry.monthlyPriceMinor === 0) {
        expect(saving === null || saving === 0).toBe(true);
        continue;
      }
      expect(saving, `${entry.code} annual saving`).toBe(entry.monthlyPriceMinor * 2);
    }
  });

  it('carries the approved allowances', () => {
    const expected: Record<string, [number, number, number, number]> = {
      // saved, active applications, AURIELA turns, seats
      free: [10, 3, 20, 1],
      starter: [25, 10, 50, 1],
      pro: [100, 50, 200, 1],
      business: [250, 100, 500, 5],
      enterprise: [1_000, 500, 2_000, 20],
      institutional: [1_000, 1_000, 5_000, 25],
    };

    for (const [code, [saved, applications, turns, seats]] of Object.entries(expected)) {
      expect(plan(code).limits, code).toEqual({
        savedOpportunities: saved,
        activeApplications: applications,
        aurielaTurnsPerMonth: turns,
        organisationSeats: seats,
      });
    }

    // Custom is negotiated: no published ceiling, which is not the same as zero.
    expect(plan('custom').limits).toEqual({
      savedOpportunities: null,
      activeApplications: null,
      aurielaTurnsPerMonth: null,
      organisationSeats: null,
    });
  });

  it('uses the approved one-line descriptions', () => {
    expect(plan('free').description).toBe('Start exploring.');
    expect(plan('starter').description).toBe('For individuals.');
    expect(plan('pro').description).toBe('Most popular.');
    expect(plan('business').description).toBe('For growing teams.');
    expect(plan('enterprise').description).toBe('For established organisations.');
    expect(plan('institutional').description).toBe('For institutions.');
    expect(plan('custom').description).toBe('Tailored agreement.');
  });

  it('grants the catalogue capabilities at the right tier and no earlier', () => {
    const boundary: Array<[string, string]> = [
      ['matching.advanced', 'pro'],
      ['applications.insights', 'pro'],
      ['organisation.seats', 'business'],
      ['organisation.shared_workspace', 'business'],
      ['organisation.roles', 'business'],
      ['organisation.review_workflow', 'enterprise'],
      ['organisation.administration.advanced', 'enterprise'],
      ['audit.export', 'enterprise'],
      ['institution.configuration', 'institutional'],
      ['integration.api', 'institutional'],
    ];

    for (const [entitlement, firstPlan] of boundary) {
      const granting = PLAN_CATALOGUE.filter((entry) => entry.entitlements.includes(entitlement));
      expect(granting[0]?.code, entitlement).toBe(firstPlan);
    }
  });

  it('includes AURIELA on every plan, because every plan carries turns', () => {
    for (const entry of PLAN_CATALOGUE) {
      expect(entry.entitlements, entry.code).toContain('auriela.assistant');
    }
  });

  it('ranks plans in commercial order', () => {
    expect(planRank('free')).toBeLessThan(planRank('starter'));
    expect(planRank('business')).toBeLessThan(planRank('enterprise'));
    expect(planRank('institutional')).toBeLessThan(planRank('custom'));
    expect(planRank('not-a-plan')).toBe(0);
  });
});

describe('comparison table', () => {
  const row = COMPARISON_ROWS.find((entry) => entry.label === 'Team seats');
  if (!row) throw new Error('Team seats row missing');

  it('reads allowances straight from the plan', () => {
    expect(
      comparisonValue(
        { code: 'business', name: 'Business', entitlements: [], limits: { organisationSeats: 5 } },
        row,
      ),
    ).toEqual({ kind: 'amount', value: 5 });
  });

  it('shows a dash when a plan does not carry the allowance at all', () => {
    expect(comparisonValue({ code: 'x', name: 'X', entitlements: [], limits: {} }, row)).toEqual({
      kind: 'no',
    });
  });

  it('shows negotiated rather than zero for a null ceiling', () => {
    expect(
      comparisonValue(
        { code: 'custom', name: 'Custom', entitlements: [], limits: { organisationSeats: null } },
        row,
      ),
    ).toEqual({ kind: 'amount', value: null });
  });
});

describe('entitlement decisions', () => {
  const effectiveFor = (code: string): EffectiveEntitlements => {
    const entry = plan(code);
    return {
      plan: {
        planId: entry.code,
        code: entry.code,
        tier: entry.tier,
        name: entry.name,
        description: entry.description,
        source: 'default',
        subscriptionId: null,
        status: null,
        interval: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        priceMinor: entry.monthlyPriceMinor,
        currencyCode: entry.currencyCode,
      },
      entitlements: [...entry.entitlements],
      limits: entry.limits,
      fromSubscription: false,
    };
  };

  it('allows what the plan grants', () => {
    expect(decideEntitlement(effectiveFor('business'), 'organisation.seats')).toEqual({
      allowed: true,
      entitlement: 'organisation.seats',
      planCode: 'business',
    });
  });

  it('names the cheapest plan that would grant a missing capability', () => {
    const decision = decideEntitlement(effectiveFor('free'), 'matching.advanced');
    expect(decision.allowed).toBe(false);
    if (decision.allowed) return;
    expect(decision.reason).toBe('not_included');
    expect(decision.upgradeTo).toBe('pro');
  });

  it('never offers an unpriced plan as a self-serve upgrade', () => {
    // Only Custom and Institutional grant the API, and Custom is quoted by staff.
    expect(cheapestPlanGranting('integration.api', 'enterprise')).toBe('institutional');
    expect(cheapestPlanGranting('support.dedicated', 'institutional')).toBeNull();
  });
});

describe('usage periods', () => {
  it('resets the free allowance with the UTC calendar month', () => {
    const period = calendarMonthPeriod(new Date('2026-03-31T23:59:59.000Z'));
    expect(period.start.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(period.end.toISOString()).toBe('2026-04-01T00:00:00.000Z');
  });

  it('prefers a subscription period over the calendar month', () => {
    const start = new Date('2026-03-20T09:00:00.000Z');
    const end = new Date('2026-04-20T09:00:00.000Z');
    const period = usagePeriodFor(
      { currentPeriodStart: start, currentPeriodEnd: end },
      new Date('2026-03-25T00:00:00.000Z'),
    );
    expect(period.start).toEqual(start);
    expect(period.end).toEqual(end);
  });

  it('falls back to the calendar month without a subscription period', () => {
    const period = usagePeriodFor(null, new Date('2026-03-25T00:00:00.000Z'));
    expect(period.start.toISOString()).toBe('2026-03-01T00:00:00.000Z');
  });
});

describe('plan lookup', () => {
  it('keeps codes unique and stable', () => {
    expect(new Set(PLAN_CATALOGUE.map((entry) => entry.code)).size).toBe(PLAN_CATALOGUE.length);
    expect(plan('pro').name).toBe('Pro');
  });
});
