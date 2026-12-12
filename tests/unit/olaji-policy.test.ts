import { describe, expect, it } from 'vitest';
import {
  POLICY_DEFINITIONS,
  POLICY_OUTCOMES,
  PolicyDefinitionError,
  assertPolicyDefinition,
  evaluatePolicy,
  policyDefinition,
  type SecurityPolicyDefinition,
} from '@/modules/olaji/policy';

const base: SecurityPolicyDefinition = {
  key: 'olaji.test.pressure',
  version: 1,
  name: 'Test pressure',
  description: 'A policy used to pin the evaluation contract.',
  mayRestrict: false,
  windowMinutes: 60,
  thresholds: [
    { minEvents: 5, level: 'low', severity: 2, confidence: 60 },
    { minEvents: 10, level: 'medium', severity: 3, confidence: 75 },
    { minEvents: 20, level: 'high', severity: 4, confidence: 90 },
  ],
  maxOutcome: 'escalate',
};

const context = (
  observedCount: number,
  extra: Partial<Parameters<typeof evaluatePolicy>[1]> = {},
) => ({
  observedCount,
  evidenceCount: observedCount,
  trustLevels: ['authoritative' as const],
  humanReviewed: false,
  ...extra,
});

describe('policy definitions', () => {
  it('accepts every shipped policy', () => {
    for (const policy of POLICY_DEFINITIONS) {
      expect(() => assertPolicyDefinition(policy)).not.toThrow();
    }
  });

  it('refuses an unknown outcome', () => {
    const broken = { ...base, maxOutcome: 'ban_user' } as unknown as SecurityPolicyDefinition;
    expect(() => assertPolicyDefinition(broken)).toThrow(PolicyDefinitionError);
    expect(() => assertPolicyDefinition(broken)).toThrow(/Unknown policy outcome/);
  });

  it('refuses thresholds that do not ascend', () => {
    const broken: SecurityPolicyDefinition = {
      ...base,
      thresholds: [
        { minEvents: 10, level: 'low', severity: 2, confidence: 60 },
        { minEvents: 10, level: 'high', severity: 4, confidence: 90 },
      ],
    };
    expect(() => assertPolicyDefinition(broken)).toThrow(/ascend/);
  });

  it('refuses out-of-range severity and confidence', () => {
    expect(() =>
      assertPolicyDefinition({
        ...base,
        thresholds: [{ minEvents: 1, level: 'low', severity: 9, confidence: 60 }],
      }),
    ).toThrow(/severity/);
    expect(() =>
      assertPolicyDefinition({
        ...base,
        thresholds: [{ minEvents: 1, level: 'low', severity: 2, confidence: 140 }],
      }),
    ).toThrow(/confidence/);
  });

  it('refuses a restriction policy that cannot escalate', () => {
    expect(() =>
      assertPolicyDefinition({ ...base, mayRestrict: true, maxOutcome: 'monitor' }),
    ).toThrow(/may restrict/);
  });

  it('refuses a malformed key or version', () => {
    expect(() => assertPolicyDefinition({ ...base, key: 'NoDots' })).toThrow(/dotted/);
    expect(() => assertPolicyDefinition({ ...base, version: 0 })).toThrow(/version/);
  });
});

describe('policy evaluation', () => {
  it('allows and records nothing below the lowest threshold', () => {
    const decision = evaluatePolicy(base, context(4));
    expect(decision.matched).toBe(false);
    expect(decision.outcome).toBe('allow');
    expect(decision.requiresHumanReview).toBe(false);
  });

  it('maps levels to bounded outcomes', () => {
    expect(evaluatePolicy(base, context(5)).outcome).toBe('monitor');
    expect(evaluatePolicy(base, context(10)).outcome).toBe('require_verification');
    expect(evaluatePolicy(base, context(20)).outcome).toBe('escalate');
    expect(evaluatePolicy(base, context(20)).level).toBe('high');
  });

  it('applies the policy ceiling', () => {
    const capped: SecurityPolicyDefinition = { ...base, maxOutcome: 'monitor' };
    expect(evaluatePolicy(capped, context(20)).outcome).toBe('monitor');
  });

  it('keeps severity and confidence separate', () => {
    const decision = evaluatePolicy(base, context(10));
    expect(decision.severity).toBe(3);
    expect(decision.confidence).toBe(75);
  });

  it('caps reported-only evidence at monitoring', () => {
    const decision = evaluatePolicy(base, context(20, { trustLevels: ['reported'] }));
    expect(decision.outcome).toBe('monitor');
    expect(decision.reason).toMatch(/reported/i);
  });

  it('does not cap when any evidence is authoritative', () => {
    const decision = evaluatePolicy(
      base,
      context(20, { trustLevels: ['reported', 'authoritative'] }),
    );
    expect(decision.outcome).toBe('escalate');
  });

  it('never reaches restriction without a grant, evidence and human review', () => {
    const critical: SecurityPolicyDefinition = {
      ...base,
      thresholds: [{ minEvents: 20, level: 'critical', severity: 5, confidence: 95 }],
      maxOutcome: 'restrict_operation',
    };

    // No grant: refused.
    expect(evaluatePolicy(critical, context(20)).outcome).toBe('escalate');

    // Grant but no human review: refused.
    const granted: SecurityPolicyDefinition = { ...critical, mayRestrict: true };
    expect(evaluatePolicy(granted, context(20)).outcome).toBe('escalate');

    // Grant, review, but no evidence: refused.
    expect(
      evaluatePolicy(granted, context(20, { humanReviewed: true, evidenceCount: 0 })).outcome,
    ).toBe('escalate');

    // All three present: the only path to a restriction.
    const permitted = evaluatePolicy(granted, context(20, { humanReviewed: true }));
    expect(permitted.outcome).toBe('restrict_operation');
    expect(permitted.requiresHumanReview).toBe(true);
  });

  it('refuses to evaluate zero observations', () => {
    expect(() => evaluatePolicy(base, context(0))).toThrow(/zero observations/);
  });

  it('only ever produces documented outcomes', () => {
    for (const count of [1, 5, 9, 10, 19, 20, 500]) {
      const decision = evaluatePolicy(base, context(count));
      expect(POLICY_OUTCOMES).toContain(decision.outcome);
    }
  });

  it('ships no policy that may restrict an operation', () => {
    for (const policy of POLICY_DEFINITIONS) {
      expect(policy.mayRestrict).toBe(false);
      expect(policy.maxOutcome).not.toBe('restrict_operation');
    }
  });

  it('resolves the shipped policies by key', () => {
    expect(policyDefinition('olaji.auth.failed_sign_in_pressure')?.version).toBe(1);
    expect(policyDefinition('olaji.integration.denied_request_pressure')?.version).toBe(1);
    expect(policyDefinition('olaji.not.a.policy')).toBeNull();
  });
});
