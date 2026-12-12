import { describe, expect, it } from 'vitest';
import {
  ALERT_ESCALATION_POLICY,
  ALERT_ROUTING_POLICY,
  MAX_DELIVERY_ATTEMPTS,
  escalationWindowMinutes,
  isEscalationDue,
  priorityLabel,
  routeAlert,
  stepPriority,
} from '@/modules/olaji/alert-routing';
import { ALERT_TRANSITIONS, canAlertTransition } from '@/modules/olaji/alert-workflow';
import type { SecurityAlertState } from '@/server/db/schema/enums';

/**
 * The routing policy is the one place that decides how loudly CARAVAN speaks.
 * These tests pin the properties a future edit could quietly break: confidence
 * never escalates, priority is bounded, the explanation always exists, and the
 * escalation clock is idempotent.
 */

const STATES: readonly SecurityAlertState[] = [
  'pending',
  'ready',
  'delivered',
  'acknowledged',
  'escalated',
  'resolved',
  'delivery_failed',
  'suppressed',
];

describe('alert routing', () => {
  it('maps each finding level to a starting priority', () => {
    const cases = [
      ['informational', 'low'],
      ['low', 'low'],
      ['medium', 'normal'],
      ['high', 'high'],
      ['critical', 'urgent'],
    ] as const;

    for (const [level, expected] of cases) {
      expect(routeAlert({ level, confidence: 80, caseOpen: false }).priority, level).toBe(expected);
    }
  });

  it('never lets confidence raise a priority', () => {
    expect(routeAlert({ level: 'informational', confidence: 100, caseOpen: false }).priority).toBe(
      'low',
    );
    expect(routeAlert({ level: 'low', confidence: 100, caseOpen: false }).priority).toBe('low');
  });

  it('caps a low-confidence finding at normal, so a guess cannot page anyone', () => {
    const decision = routeAlert({ level: 'critical', confidence: 10, caseOpen: false });
    expect(decision.priority).toBe('normal');
    expect(decision.explanation).toContain('capped at normal');
  });

  it('steps down when a case is already open, never below low', () => {
    expect(routeAlert({ level: 'critical', confidence: 90, caseOpen: true }).priority).toBe('high');
    expect(routeAlert({ level: 'low', confidence: 90, caseOpen: true }).priority).toBe('low');
  });

  it('is deterministic for the same input', () => {
    const input = { level: 'high', confidence: 55, caseOpen: true } as const;
    expect(routeAlert(input)).toEqual(routeAlert(input));
  });

  it('always explains itself in at least a sentence, with the policy version', () => {
    for (const level of ['informational', 'low', 'medium', 'high', 'critical'] as const) {
      for (const confidence of [0, 39, 40, 100]) {
        const decision = routeAlert({ level, confidence, caseOpen: confidence % 80 === 0 });
        expect(decision.explanation.length).toBeGreaterThanOrEqual(20);
        expect(decision.explanation).toMatch(/priority/i);
        expect(decision.policyKey).toBe(ALERT_ROUTING_POLICY.key);
        expect(decision.policyVersion).toBe(ALERT_ROUTING_POLICY.version);
      }
    }
  });

  it('keeps priority inside the four known levels', () => {
    const levels = ['low', 'normal', 'high', 'urgent'] as const;
    for (const level of levels) {
      expect(stepPriority(level, 1)).toBe(
        level === 'urgent' ? 'urgent' : levels[levels.indexOf(level) + 1],
      );
      expect(stepPriority(level, -1)).toBe(
        level === 'low' ? 'low' : levels[levels.indexOf(level) - 1],
      );
      expect(priorityLabel(level).length).toBeGreaterThan(0);
    }
  });
});

describe('escalation policy', () => {
  const base = {
    priority: 'high' as const,
    escalationCount: 0,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    deliveredAt: new Date('2026-01-01T00:05:00Z'),
  };

  it('is due once the window has passed for a delivered alert', () => {
    const minutes = escalationWindowMinutes('high');
    const justBefore = new Date(base.deliveredAt.getTime() + (minutes - 1) * 60_000);
    const justAfter = new Date(base.deliveredAt.getTime() + minutes * 60_000);

    expect(isEscalationDue({ ...base, state: 'delivered', now: justBefore })).toBe(false);
    expect(isEscalationDue({ ...base, state: 'delivered', now: justAfter })).toBe(true);
    expect(isEscalationDue({ ...base, state: 'acknowledged', now: justAfter })).toBe(true);
  });

  it('never escalates an alert nobody was told about', () => {
    const later = new Date(base.deliveredAt.getTime() + 10 * 24 * 60 * 60_000);
    expect(isEscalationDue({ ...base, state: 'ready', now: later })).toBe(false);
    expect(isEscalationDue({ ...base, state: 'delivery_failed', now: later })).toBe(false);
    expect(isEscalationDue({ ...base, state: 'resolved', now: later })).toBe(false);
    expect(isEscalationDue({ ...base, state: 'suppressed', now: later })).toBe(false);
  });

  it('escalates at most once, so a repeated pass is idempotent', () => {
    const later = new Date(base.deliveredAt.getTime() + 10 * 24 * 60 * 60_000);
    expect(
      isEscalationDue({
        ...base,
        state: 'escalated',
        escalationCount: ALERT_ESCALATION_POLICY.maxAutomaticEscalations,
        now: later,
      }),
    ).toBe(false);
  });

  it('gives the urgent window the shortest deadline', () => {
    expect(escalationWindowMinutes('urgent')).toBeLessThan(escalationWindowMinutes('high'));
    expect(escalationWindowMinutes('high')).toBeLessThan(escalationWindowMinutes('normal'));
    expect(escalationWindowMinutes('normal')).toBeLessThan(escalationWindowMinutes('low'));
  });

  it('bounds delivery retries', () => {
    expect(MAX_DELIVERY_ATTEMPTS).toBeGreaterThan(1);
    expect(MAX_DELIVERY_ATTEMPTS).toBeLessThanOrEqual(10);
  });
});

describe('alert lifecycle', () => {
  it('describes every state', () => {
    expect(Object.keys(ALERT_TRANSITIONS).sort()).toEqual([...STATES].sort());
  });

  it('never allows a no-op move', () => {
    for (const state of STATES) {
      expect(canAlertTransition(state, state), state).toBe(false);
    }
  });

  it('treats suppression as terminal and requires acknowledgement before resolution', () => {
    expect(ALERT_TRANSITIONS.suppressed).toEqual([]);
    expect(canAlertTransition('ready', 'resolved')).toBe(false);
    expect(canAlertTransition('delivered', 'resolved')).toBe(false);
    expect(canAlertTransition('acknowledged', 'resolved')).toBe(true);
    expect(canAlertTransition('escalated', 'resolved')).toBe(true);
  });

  it('allows reopening a resolved alert but not resurrecting a suppressed one', () => {
    expect(canAlertTransition('resolved', 'acknowledged')).toBe(true);
    expect(ALERT_TRANSITIONS.suppressed).toHaveLength(0);
  });

  it('only suppresses before delivery', () => {
    expect(canAlertTransition('pending', 'suppressed')).toBe(true);
    expect(canAlertTransition('ready', 'suppressed')).toBe(true);
    expect(canAlertTransition('delivery_failed', 'suppressed')).toBe(true);
    expect(canAlertTransition('delivered', 'suppressed')).toBe(false);
  });
});
