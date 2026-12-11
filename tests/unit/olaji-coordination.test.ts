import { describe, expect, it } from 'vitest';
import { groupFindings } from '@/modules/olaji/coordination';
import type { RiskLevel } from '@/server/db/schema/enums';

/**
 * Grouping decides whether a reviewer is shown two findings as one situation.
 * The tests pin the two limits that keep it honest: a group needs findings from
 * more than one rule, and a group never crosses a tenant boundary.
 */

type Row = Parameters<typeof groupFindings>[0][number];

let counter = 0;

function finding(input: {
  level?: RiskLevel;
  signalType?: string;
  organisationId?: string | null;
  integrationId?: string | null;
  userId?: string | null;
}): Row {
  counter += 1;
  return {
    id: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
    signalType: input.signalType ?? `signal_${counter}`,
    level: input.level ?? 'medium',
    explanation: 'A stored observation.',
    evaluatedAt: new Date('2026-03-01T10:00:00.000Z'),
    reviewStatus: 'open',
    subjectUserId: input.userId ?? null,
    subjectOrganisationId: input.organisationId ?? null,
    subjectIntegrationId: input.integrationId ?? null,
  };
}

describe('groupFindings', () => {
  it('groups findings that share an organisation and come from different rules', () => {
    const signals = groupFindings([
      finding({ organisationId: 'org-1', signalType: 'a', level: 'low' }),
      finding({ organisationId: 'org-1', signalType: 'b', level: 'high' }),
    ]);

    expect(signals).toHaveLength(1);
    expect(signals[0]!.subject).toBe('organisation');
    expect(signals[0]!.organisationId).toBe('org-1');
    expect(signals[0]!.distinctSignalTypes).toBe(2);
    // The group reads at the seriousness of its worst member.
    expect(signals[0]!.level).toBe('high');
    expect(signals[0]!.explanation).toContain('2 findings');
  });

  it('does not call a repetition of one rule a coordination', () => {
    const signals = groupFindings([
      finding({ organisationId: 'org-1', signalType: 'same_rule' }),
      finding({ organisationId: 'org-1', signalType: 'same_rule' }),
    ]);
    expect(signals).toEqual([]);
  });

  it('never joins two organisations into one group', () => {
    const signals = groupFindings([
      finding({ organisationId: 'org-1', signalType: 'a' }),
      finding({ organisationId: 'org-2', signalType: 'b' }),
    ]);
    expect(signals).toEqual([]);
  });

  it('keeps a platform-level finding out of an organisation group', () => {
    const signals = groupFindings([
      finding({ organisationId: 'org-1', signalType: 'a' }),
      finding({ organisationId: null, signalType: 'b', userId: 'user-9' }),
    ]);
    expect(signals).toEqual([]);
  });

  it('groups integration clients separately from organisations', () => {
    const signals = groupFindings([
      finding({ integrationId: 'client-1', signalType: 'a' }),
      finding({ integrationId: 'client-1', signalType: 'b' }),
      finding({ organisationId: 'org-1', signalType: 'c' }),
      finding({ organisationId: 'org-1', signalType: 'd' }),
    ]);

    expect(signals.map((signal) => signal.subject).sort()).toEqual(['integration', 'organisation']);
    expect(
      signals.every(
        (signal) => signal.organisationId === null || signal.subject === 'organisation',
      ),
    ).toBe(true);
  });

  it('orders the most serious group first', () => {
    const signals = groupFindings([
      finding({ organisationId: 'org-low', signalType: 'a', level: 'low' }),
      finding({ organisationId: 'org-low', signalType: 'b', level: 'low' }),
      finding({ organisationId: 'org-critical', signalType: 'c', level: 'medium' }),
      finding({ organisationId: 'org-critical', signalType: 'd', level: 'critical' }),
    ]);

    expect(signals[0]!.organisationId).toBe('org-critical');
  });

  it('returns nothing for a single finding', () => {
    expect(groupFindings([finding({ organisationId: 'org-1' })])).toEqual([]);
    expect(groupFindings([])).toEqual([]);
  });
});
