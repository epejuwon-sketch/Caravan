import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isKnownEventType } from '@/modules/olaji/catalogue';
import { AUDIT_EVENT_MAP } from '@/modules/olaji/from-audit';
import { POLICY_DEFINITIONS, assertPolicyDefinition, evaluatePolicy } from '@/modules/olaji/policy';
import { ANOMALY_RULES } from '@/modules/olaji/anomalies';
import { RISK_RULES } from '@/modules/olaji/risk';
import { CASE_TRANSITIONS, canTransition } from '@/modules/olaji/case-workflow';
import type { SecurityCaseStatus } from '@/server/db/schema/enums';

/**
 * These tests police the edges between the modules: the vocabulary the map may
 * use, the rules the evaluator may run, and the moves a case may make. Each one
 * protects a property that a future change could break silently.
 */

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) sourceFiles(full, found);
    else if (/\.(ts|tsx)$/.test(entry)) found.push(full);
  }
  return found;
}

const EMITTED_ACTIONS = new Set(
  sourceFiles(path.join(process.cwd(), 'src'))
    .filter((file) => !file.includes(path.join('modules', 'olaji')))
    .flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(/action: '([a-z0-9_.]+)'/g)].map(
        (match) => match[1]!,
      ),
    ),
);

describe('audit translation table', () => {
  it('maps every action to a type the catalogue admits', () => {
    for (const [action, mapping] of Object.entries(AUDIT_EVENT_MAP)) {
      expect(isKnownEventType(mapping.category, mapping.type), action).toBe(true);
    }
  });

  it('never maps an action the application does not emit', () => {
    const invented = Object.keys(AUDIT_EVENT_MAP).filter((action) => !EMITTED_ACTIONS.has(action));
    expect(invented).toEqual([]);
  });

  it('does not mark a translation as anything other than authoritative', () => {
    for (const mapping of Object.values(AUDIT_EVENT_MAP)) {
      expect(mapping.trust ?? 'authoritative').toBe('authoritative');
    }
  });

  it('covers the identity, document, payment and organisation actions named in this milestone', () => {
    for (const action of [
      'identity.email_verification_requested',
      'organisation.member_left',
      'organisation.ownership_transferred',
      'document.access_denied',
      'billing.checkout.started',
      'billing.webhook.rejected',
      'provider.programme.submitted',
      'review.reviewer_assigned',
      'integration.client.resumed',
    ]) {
      expect(AUDIT_EVENT_MAP[action], action).toBeDefined();
    }
  });
});

describe('risk rules', () => {
  it('watches only admitted types, each in the rule category', () => {
    for (const rule of RISK_RULES) {
      expect(rule.types.length).toBeGreaterThan(0);
      for (const type of rule.types) {
        expect(isKnownEventType(rule.category, type), `${rule.signalType}: ${type}`).toBe(true);
      }
    }
  });

  it('points every rule at a shipped policy, and ships no unused policy', () => {
    const used = new Set([
      ...RISK_RULES.map((rule) => rule.policy.key),
      ...ANOMALY_RULES.map((rule) => rule.policy.key),
    ]);
    for (const rule of [...RISK_RULES, ...ANOMALY_RULES]) {
      expect(POLICY_DEFINITIONS).toContain(rule.policy);
      expect(rule.policy.key.startsWith('olaji.')).toBe(true);
    }
    const unused = POLICY_DEFINITIONS.filter((policy) => !used.has(policy.key)).map((p) => p.key);
    expect(unused).toEqual([]);
  });

  it('gives each anomaly rule a distinct signal type that no threshold rule reuses', () => {
    const signals = [...RISK_RULES, ...ANOMALY_RULES].map((rule) => rule.signalType);
    expect(new Set(signals).size).toBe(signals.length);
  });

  it('watches only admitted event types from its own anomaly rule', () => {
    for (const rule of ANOMALY_RULES) {
      expect(rule.types.length).toBeGreaterThan(0);
      for (const type of rule.types) {
        expect(isKnownEventType(rule.category, type), `${rule.signalType}: ${type}`).toBe(true);
      }
    }
  });

  it('only compares against a baseline it could actually build', () => {
    for (const rule of ANOMALY_RULES) {
      if (rule.kind !== 'baseline') continue;
      expect(rule.ratioFloor).toBeGreaterThan(1);
      expect(rule.baselineDays).toBeGreaterThanOrEqual(7);
      expect(rule.baselineDays).toBeLessThanOrEqual(90);
      expect(rule.observationMinutes).toBeGreaterThan(0);
      expect(rule.observationMinutes).toBeLessThanOrEqual(7 * 24 * 60);
    }
  });

  it('defers to an absolute rule rather than reporting one behaviour twice', () => {
    const absolute = new Set(RISK_RULES.map((rule) => rule.signalType));
    for (const rule of ANOMALY_RULES) {
      if (rule.kind !== 'baseline') continue;
      for (const covered of rule.coveredBy) {
        expect(absolute.has(covered), `${rule.signalType} -> ${covered}`).toBe(true);
      }
    }
  });

  it('gives each rule a distinct signal type', () => {
    const signals = RISK_RULES.map((rule) => rule.signalType);
    expect(new Set(signals).size).toBe(signals.length);
  });

  it('describes the observation without asserting intent', () => {
    for (const rule of RISK_RULES) {
      const text = rule.describe({ observedCount: 7, windowMinutes: 60 });
      expect(text).toContain('7');
      expect(text.toLowerCase()).not.toContain('fraudulent');
      expect(text.toLowerCase()).not.toContain('guilty');
    }
  });

  it('never ships a policy that may restrict an operation', () => {
    for (const policy of POLICY_DEFINITIONS) {
      expect(policy.mayRestrict, policy.key).toBe(false);
      expect(policy.maxOutcome).not.toBe('restrict_operation');
      assertPolicyDefinition(policy);
    }
  });
});

describe('policy decisions on benign activity', () => {
  const recovery = POLICY_DEFINITIONS.find(
    (policy) => policy.key === 'olaji.identity.recovery_request_pressure',
  )!;

  it('records nothing below the lowest threshold', () => {
    const decision = evaluatePolicy(recovery, {
      observedCount: 2,
      evidenceCount: 2,
      trustLevels: ['authoritative'],
      humanReviewed: false,
    });
    expect(decision.matched).toBe(false);
    expect(decision.outcome).toBe('allow');
    expect(decision.severity).toBe(1);
  });

  it('reaches exactly the documented level at the threshold', () => {
    const low = evaluatePolicy(recovery, {
      observedCount: 3,
      evidenceCount: 3,
      trustLevels: ['authoritative'],
      humanReviewed: false,
    });
    expect(low.matched).toBe(true);
    expect(low.level).toBe('low');
    expect(low.outcome).toBe('monitor');

    const high = evaluatePolicy(recovery, {
      observedCount: 10,
      evidenceCount: 10,
      trustLevels: ['authoritative'],
      humanReviewed: false,
    });
    expect(high.level).toBe('high');
    expect(high.outcome).toBe('escalate');
    expect(high.requiresHumanReview).toBe(true);
  });

  it('caps a decision built only on reported evidence at monitoring', () => {
    const decision = evaluatePolicy(recovery, {
      observedCount: 12,
      evidenceCount: 12,
      trustLevels: ['reported'],
      humanReviewed: false,
    });
    expect(decision.level).toBe('high');
    expect(decision.outcome).toBe('monitor');
    expect(decision.reason).toContain('reported');
  });

  it('refuses to restrict even when every gate is open', () => {
    const permissive = {
      ...recovery,
      mayRestrict: true,
      maxOutcome: 'restrict_operation' as const,
      thresholds: [{ minEvents: 1, level: 'critical' as const, severity: 5, confidence: 95 }],
    };
    const decision = evaluatePolicy(permissive, {
      observedCount: 1,
      evidenceCount: 1,
      trustLevels: ['authoritative'],
      humanReviewed: false,
    });
    expect(decision.outcome).toBe('escalate');

    const withReview = evaluatePolicy(permissive, {
      observedCount: 1,
      evidenceCount: 1,
      trustLevels: ['authoritative'],
      humanReviewed: true,
    });
    expect(withReview.outcome).toBe('restrict_operation');
  });

  it('rejects an ambiguous definition where thresholds do not ascend', () => {
    expect(() =>
      assertPolicyDefinition({
        ...recovery,
        thresholds: [
          { minEvents: 5, level: 'low', severity: 2, confidence: 50 },
          { minEvents: 5, level: 'medium', severity: 3, confidence: 60 },
        ],
      }),
    ).toThrow(/ascend/i);
  });
});

describe('case transitions', () => {
  const statuses = Object.keys(CASE_TRANSITIONS) as SecurityCaseStatus[];

  it('never allows a case to stay where it is', () => {
    for (const status of statuses) {
      expect(CASE_TRANSITIONS[status]).not.toContain(status);
    }
  });

  it('allows exactly one way back from a closed case', () => {
    expect(CASE_TRANSITIONS.closed).toEqual(['investigating']);
  });

  it('reaches resolution only from investigation', () => {
    const resolvers = statuses.filter((status) => CASE_TRANSITIONS[status].includes('resolved'));
    expect(resolvers).toEqual(['investigating']);
  });

  it('refuses a jump that skips the work', () => {
    expect(canTransition('open', 'resolved')).toBe(false);
    expect(canTransition('open', 'triaged')).toBe(true);
    expect(canTransition('resolved', 'open')).toBe(false);
  });
});
