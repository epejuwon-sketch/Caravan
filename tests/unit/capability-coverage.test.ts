import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_COVERAGE,
  advertisedButNotOperational,
  coverageFor,
  lowestPlanGranting,
  plannedCapabilityLabels,
} from '@/modules/billing/gates';
import { PLAN_CATALOGUE } from '@/modules/billing/plans';

const catalogueKeys = [...new Set(PLAN_CATALOGUE.flatMap((plan) => plan.entitlements))].sort();

describe('capability coverage', () => {
  it('documents every entitlement the catalogue advertises', () => {
    const documented = CAPABILITY_COVERAGE.map((row) => row.entitlement).sort();
    expect(documented).toEqual(catalogueKeys);
  });

  it('names the same lowest plan the catalogue grants', () => {
    for (const row of CAPABILITY_COVERAGE) {
      expect({ entitlement: row.entitlement, plan: row.requiredPlan }).toEqual({
        entitlement: row.entitlement,
        plan: lowestPlanGranting(row.entitlement),
      });
    }
  });

  it('never claims enforcement for a capability that does not exist', () => {
    for (const row of CAPABILITY_COVERAGE) {
      if (row.enforcedAt.length > 0) {
        expect({ entitlement: row.entitlement, operational: row.operational }).toEqual({
          entitlement: row.entitlement,
          operational: true,
        });
      }
    }
  });

  it('names a real location for every enforced capability', () => {
    for (const row of CAPABILITY_COVERAGE) {
      for (const location of row.enforcedAt) {
        expect(location).toMatch(/^src\//);
      }
    }
  });

  it('keeps the advertised-but-missing list explicit', () => {
    const missing = advertisedButNotOperational()
      .map((row) => row.entitlement)
      .sort();
    expect(missing).toEqual([
      'institution.configuration',
      'matching.advanced',
      'organisation.administration.advanced',
      'organisation.reporting.advanced',
      'reminders.advanced',
      'support.dedicated',
    ]);
    for (const row of advertisedButNotOperational()) {
      expect(row.notes.length).toBeGreaterThan(20);
      expect(row.enforcedAt).toHaveLength(0);
    }
  });

  it('labels the promised-but-missing parts of a plan, and only those', () => {
    expect(plannedCapabilityLabels(['reminders.advanced', 'opportunity.discovery'])).toEqual([
      'Advanced reminders',
    ]);
    // Nothing built is ever labelled as planned.
    expect(plannedCapabilityLabels(['opportunity.discovery', 'audit.export'])).toEqual([]);
    // An unknown key is not a promise, so it is not labelled either.
    expect(plannedCapabilityLabels(['not.a.capability'])).toEqual([]);

    // Every paid plan that carries a missing capability must show it.
    for (const plan of PLAN_CATALOGUE) {
      const promised = plan.entitlements.filter(
        (entitlement) => coverageFor(entitlement)?.operational === false,
      );
      expect(plannedCapabilityLabels(plan.entitlements)).toHaveLength(promised.length);
    }
  });

  it('looks up a single capability', () => {
    expect(coverageFor('audit.export')?.enforcedAt.length).toBe(1);
    expect(coverageFor('not.a.capability')).toBeUndefined();
  });
});
