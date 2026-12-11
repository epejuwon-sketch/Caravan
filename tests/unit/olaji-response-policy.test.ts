import { describe, expect, it } from 'vitest';
import { PERMISSIONS } from '@/modules/identity/permissions';
import {
  RESPONSE_ACTIONS,
  RESPONSE_POLICY,
  clampContainmentMinutes,
  describeApproval,
  describeContainment,
  describeExecution,
  findResponseAction,
  isResponseAction,
} from '@/modules/olaji/response/catalogue';
import {
  canonicalPayload,
  computePayloadHash,
  describeStateDifference,
  normaliseState,
  payloadHashMatches,
  sameState,
  shortHash,
} from '@/modules/olaji/response/payload';
import { RESPONSE_TRANSITIONS, canTransitionResponse } from '@/modules/olaji/response/proposals';
import type { SecurityResponseStatus } from '@/server/db/schema/enums';

/**
 * The rules that hold without a database: what may be proposed, how a payload is
 * bound, and which transitions exist. These are the checks that a reviewer can
 * read without running anything.
 */

const STATUSES: SecurityResponseStatus[] = [
  'draft',
  'submitted',
  'approved',
  'rejected',
  'expired',
  'executing',
  'completed',
  'failed',
  'reversed',
];

describe('action allowlist', () => {
  it('is small, unique and fully described', () => {
    const actions = RESPONSE_ACTIONS.map((definition) => definition.action);
    expect(new Set(actions).size).toBe(actions.length);

    for (const definition of RESPONSE_ACTIONS) {
      expect(definition.label.length).toBeGreaterThan(3);
      expect(definition.summary.length).toBeGreaterThan(20);
      expect(definition.consequences.length).toBeGreaterThan(60);
      expect(definition.recoveryNote.length).toBeGreaterThan(30);
      expect([1, 2]).toContain(definition.requiredApprovals);
    }
  });

  it('never exposes an action that suspends accounts, moves money or deletes records', () => {
    const forbidden = [
      'user_suspend',
      'user_ban',
      'organisation_delete',
      'membership_change',
      'billing_change',
      'opportunity_unpublish',
      'document_delete',
    ];
    for (const action of forbidden) {
      expect(isResponseAction(action)).toBe(false);
      expect(findResponseAction(action)).toBeNull();
    }
  });

  it('pairs every action with a target type and only real permissions', () => {
    const permissions = new Set<string>(PERMISSIONS);
    for (const definition of RESPONSE_ACTIONS) {
      expect(definition.targetType).toBeTruthy();
      for (const permission of definition.executorPermissions) {
        expect(permissions.has(permission)).toBe(true);
      }
    }
  });

  it('only lets the runner take actions that need no operator permission', () => {
    for (const definition of RESPONSE_ACTIONS) {
      if (!definition.autoExecute) continue;
      expect(definition.executorPermissions).toHaveLength(0);
      expect(definition.requiredApprovals).toBeGreaterThanOrEqual(1);
    }
  });

  it('gives every reversible action a bounded window, and none to permanent ones', () => {
    for (const definition of RESPONSE_ACTIONS) {
      if (definition.reversible) {
        expect(definition.containment).not.toBeNull();
        expect(definition.containment!.maxMinutes).toBeGreaterThan(
          definition.containment!.defaultMinutes,
        );
      } else {
        expect(definition.containment).toBeNull();
      }
    }
  });

  it('clamps a requested window to the catalogue bounds', () => {
    const definition = findResponseAction('integration_principal_suspend')!;
    expect(clampContainmentMinutes(definition, null)).toBe(definition.containment!.defaultMinutes);
    expect(clampContainmentMinutes(definition, 1)).toBe(5);
    expect(clampContainmentMinutes(definition, 10_000)).toBe(definition.containment!.maxMinutes);
    expect(clampContainmentMinutes(definition, 45)).toBe(45);

    const permanent = findResponseAction('session_revoke')!;
    expect(clampContainmentMinutes(permanent, 30)).toBe(0);
  });

  it('describes approval, execution and containment in words a reviewer can act on', () => {
    const broad = findResponseAction('session_revoke_all')!;
    expect(describeApproval(broad)).toContain('Two independent approvers');
    expect(describeExecution(broad)).toContain('operator');
    expect(describeContainment(broad)).toContain('Permanent');

    const reversible = findResponseAction('integration_principal_suspend')!;
    expect(describeContainment(reversible)).toContain('at most 24 hours');
  });
});

describe('payload binding', () => {
  const base = {
    action: 'session_revoke' as const,
    targetType: 'session' as const,
    targetId: '11111111-1111-4111-8111-111111111111',
    subjectUserId: '22222222-2222-4222-8222-222222222222',
    expectedState: { expiresAt: '2026-05-01T10:00:00.000Z', revokedAt: null },
  };

  it('produces a stable sha-256 digest', () => {
    const first = computePayloadHash(base);
    const second = computePayloadHash({
      ...base,
      expectedState: { revokedAt: null, expiresAt: '2026-05-01T10:00:00.000Z' },
    });

    expect(first).toMatch(/^[a-f0-9]{64}$/);
    expect(second).toBe(first);
    expect(shortHash(first)).toHaveLength(12);
  });

  it('changes when any bound fact changes', () => {
    const baseHash = computePayloadHash(base);
    expect(computePayloadHash({ ...base, targetId: base.targetId.replace('1', '3') })).not.toBe(
      baseHash,
    );
    expect(computePayloadHash({ ...base, subjectUserId: null })).not.toBe(baseHash);
    expect(
      computePayloadHash({ ...base, expectedState: { ...base.expectedState, revokedAt: 'x' } }),
    ).not.toBe(baseHash);
  });

  it('is insensitive to key order but sensitive to value types', () => {
    expect(
      canonicalPayload({
        ...base,
        expectedState: { a: '1', b: '2' },
      }),
    ).toBe(
      canonicalPayload({
        ...base,
        expectedState: { b: '2', a: '1' },
      }),
    );

    expect(canonicalPayload({ ...base, expectedState: { a: '1' } })).not.toBe(
      canonicalPayload({ ...base, expectedState: { a: 1 } }),
    );
  });

  it('detects a stored row that no longer matches its digest', () => {
    const payloadHash = computePayloadHash(base);
    expect(
      payloadHashMatches({
        action: base.action,
        targetType: base.targetType,
        targetId: base.targetId,
        subjectUserId: base.subjectUserId,
        expectedState: base.expectedState,
        payloadHash,
      }),
    ).toBe(true);

    expect(
      payloadHashMatches({
        action: base.action,
        targetType: base.targetType,
        targetId: '99999999-9999-4999-8999-999999999999',
        subjectUserId: base.subjectUserId,
        expectedState: base.expectedState,
        payloadHash,
      }),
    ).toBe(false);
  });

  it('compares observed state across date and string representations', () => {
    const when = new Date('2026-05-01T10:00:00Z');
    expect(sameState({ revokedAt: when }, { revokedAt: '2026-05-01T10:00:00.000Z' })).toBe(true);
    expect(sameState({ revokedAt: null }, { revokedAt: '2026-05-01T10:00:00.000Z' })).toBe(false);
    expect(sameState({ activeSessions: 2 }, { activeSessions: '2' })).toBe(false);
  });

  it('names the fields that changed without echoing their values', () => {
    const difference = describeStateDifference(
      { revokedAt: null, expiresAt: 'a' },
      { revokedAt: 'b', expiresAt: 'a' },
    );
    expect(difference).toBe('revokedAt');
    expect(difference).not.toContain('b');

    expect(describeStateDifference({ a: 1 }, { a: 1 })).toBe('none');
  });

  it('drops anything that is not a scalar when normalising state', () => {
    expect(normaliseState({ a: 1, b: { nested: true }, c: [1, 2], d: null })).toEqual({
      a: 1,
      d: null,
    });
    expect(normaliseState('nonsense')).toEqual({});
  });
});

describe('transition matrix', () => {
  it('covers every status', () => {
    for (const status of STATUSES) {
      expect(RESPONSE_TRANSITIONS[status]).toBeDefined();
    }
  });

  it('only reaches execution from an approved proposal', () => {
    for (const status of STATUSES) {
      if (status === 'approved') continue;
      expect(RESPONSE_TRANSITIONS[status]).not.toContain('executing');
    }
    expect(RESPONSE_TRANSITIONS.approved).toContain('executing');
  });

  it('treats rejected, expired and failed as final', () => {
    expect(RESPONSE_TRANSITIONS.rejected).toHaveLength(0);
    expect(RESPONSE_TRANSITIONS.expired).toHaveLength(0);
    expect(RESPONSE_TRANSITIONS.failed).toHaveLength(0);
    expect(RESPONSE_TRANSITIONS.reversed).toHaveLength(0);
  });

  it('answers the same question as the matrix', () => {
    expect(canTransitionResponse('draft', 'submitted')).toBe(true);
    expect(canTransitionResponse('submitted', 'completed')).toBe(false);
    expect(canTransitionResponse('executing', 'completed')).toBe(true);
    expect(canTransitionResponse('completed', 'reversed')).toBe(true);
  });

  it('keeps the approval window and attempt limits finite', () => {
    expect(RESPONSE_POLICY.approvalWindowMinutes).toBeGreaterThan(0);
    expect(RESPONSE_POLICY.approvalWindowMinutes).toBeLessThanOrEqual(7 * 24 * 60);
    expect(RESPONSE_POLICY.maxExecutionAttempts).toBeGreaterThan(1);
    expect(RESPONSE_POLICY.maxExecutionAttempts).toBeLessThanOrEqual(5);
    expect(RESPONSE_POLICY.claimTimeoutMinutes).toBeGreaterThan(0);
  });
});
