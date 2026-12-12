import { describe, expect, it } from 'vitest';
import {
  SLA_POLICY,
  SLA_TARGETS,
  addBusinessMinutes,
  computeSlaDeadlines,
  computeSlaStatus,
  describeSlaState,
  effectiveDueAt,
  formatDuration,
  slaPriorityForSeverity,
  slaWindowMs,
  type SlaDeadlines,
} from '@/modules/olaji/sla/policy';

/**
 * The SLA policy, tested as arithmetic.
 *
 * Business time is the part that goes wrong quietly, so the cases here are the
 * ones a reviewer would ask about: a Friday evening open, a weekend open, a
 * target that crosses a day boundary, and a target larger than a working week.
 * Africa/Lagos is UTC+1 with no daylight saving, so every expected value below
 * is exact rather than approximate.
 */

function lagos(iso: string): Date {
  // Lagos is UTC+1 all year: 09:00 Lagos is 08:00 UTC.
  return new Date(iso);
}

describe('SLA policy', () => {
  it('is versioned and keyed so a clock can record which targets it used', () => {
    expect(SLA_POLICY.version).toBeGreaterThanOrEqual(1);
    expect(SLA_POLICY.key).toBe('olaji.investigation.sla');
    expect(SLA_POLICY.timezone).toBe('Africa/Lagos');
  });

  it('defines every target for every priority', () => {
    for (const priority of ['urgent', 'high', 'normal', 'low'] as const) {
      for (const target of SLA_TARGETS) {
        const definition = SLA_POLICY.targets[priority][target];
        expect(definition.minutes).toBeGreaterThan(0);
        expect(['calendar', 'business']).toContain(definition.clock);
        expect(definition.meaning.length).toBeGreaterThan(10);
      }
    }
  });

  it('tightens as priority rises', () => {
    const acknowledgement = (['urgent', 'high', 'normal', 'low'] as const).map(
      (priority) => SLA_POLICY.targets[priority].acknowledgement.minutes,
    );
    expect(acknowledgement).toEqual([...acknowledgement].sort((a, b) => a - b));
  });

  it('maps severity to priority without inventing a second field', () => {
    expect(slaPriorityForSeverity('critical')).toBe('urgent');
    expect(slaPriorityForSeverity('high')).toBe('high');
    expect(slaPriorityForSeverity('medium')).toBe('normal');
    expect(slaPriorityForSeverity('low')).toBe('low');
    expect(slaPriorityForSeverity('informational')).toBe('low');
  });
});

describe('business time', () => {
  it('adds minutes inside the working day without moving the clock', () => {
    // Wednesday 10:00 Lagos + 120 minutes = Wednesday 12:00 Lagos.
    expect(addBusinessMinutes(lagos('2026-05-06T09:00:00Z'), 120).toISOString()).toBe(
      '2026-05-06T11:00:00.000Z',
    );
  });

  it('rolls a Friday evening target to Monday morning', () => {
    // Friday 17:00 Lagos (16:00 UTC): one hour left Friday, then one hour Monday.
    expect(addBusinessMinutes(lagos('2026-05-08T16:00:00Z'), 120).toISOString()).toBe(
      '2026-05-11T08:00:00.000Z',
    );
  });

  it('starts a weekend target on Monday morning', () => {
    // Saturday 10:00 Lagos + 60 minutes = Monday 09:00 Lagos.
    expect(addBusinessMinutes(lagos('2026-05-09T09:00:00Z'), 60).toISOString()).toBe(
      '2026-05-11T08:00:00.000Z',
    );
  });

  it('waits for opening time when the target starts before hours', () => {
    // Wednesday 06:00 Lagos + 30 minutes = Wednesday 08:30 Lagos.
    expect(addBusinessMinutes(lagos('2026-05-06T05:00:00Z'), 30).toISOString()).toBe(
      '2026-05-06T07:30:00.000Z',
    );
  });

  it('spans several working days without counting the night', () => {
    // Thursday 09:00 Lagos + 1 working day (600 minutes) = Friday 09:00 Lagos.
    expect(addBusinessMinutes(lagos('2026-05-07T08:00:00Z'), 600).toISOString()).toBe(
      '2026-05-08T08:00:00.000Z',
    );
  });

  it('counts real time on a calendar target', () => {
    const start = lagos('2026-05-08T16:00:00Z');
    const deadlines = computeSlaDeadlines('urgent', start);
    // Urgent acknowledgement is 30 calendar minutes, across the evening.
    expect(deadlines.acknowledgement.toISOString()).toBe('2026-05-08T16:30:00.000Z');
  });

  it('measures a business window by its own clock', () => {
    const calendar = slaWindowMs('urgent', 'acknowledgement');
    const business = slaWindowMs('normal', 'acknowledgement');
    expect(calendar).toBe(30 * 60_000);
    // 240 business minutes is four hours of working time, so the wall-clock
    // window is at least that long.
    expect(business).toBeGreaterThanOrEqual(240 * 60_000);
  });
});

const started = new Date('2026-05-06T09:00:00Z'); // Wednesday 10:00 Lagos

function deadlinesFor(priority: 'urgent' | 'high' | 'normal' | 'low' = 'urgent'): SlaDeadlines {
  return computeSlaDeadlines(priority, started);
}

describe('judging a clock', () => {
  it('marks a target met only when the timestamp is inside the deadline', () => {
    const deadlines = deadlinesFor();
    const status = computeSlaStatus({
      priority: 'urgent',
      pausedSeconds: 0,
      paused: false,
      deadlines,
      met: { acknowledgement: new Date('2026-05-06T09:10:00Z') },
      caseClosed: false,
      now: new Date('2026-05-06T09:20:00Z'),
    });
    const acknowledgement = status.targets.find((row) => row.target === 'acknowledgement');
    expect(acknowledgement?.state).toBe('met');
  });

  it('treats a step recorded after its deadline as a miss, not a success', () => {
    const deadlines = deadlinesFor();
    const status = computeSlaStatus({
      priority: 'urgent',
      pausedSeconds: 0,
      paused: false,
      deadlines,
      met: { acknowledgement: new Date('2026-05-06T10:00:00Z') },
      caseClosed: false,
      now: new Date('2026-05-06T10:05:00Z'),
    });
    const acknowledgement = status.targets.find((row) => row.target === 'acknowledgement');
    expect(acknowledgement?.state).toBe('breached');
    expect(status.state).toBe('breached');
  });

  it('never reports a closed case as met when a required step is missing', () => {
    const deadlines = deadlinesFor();
    const status = computeSlaStatus({
      priority: 'urgent',
      pausedSeconds: 0,
      paused: false,
      deadlines,
      met: { acknowledgement: new Date('2026-05-06T09:10:00Z') },
      caseClosed: true,
      now: new Date('2026-05-06T12:00:00Z'),
    });
    const assignment = status.targets.find((row) => row.target === 'assignment');
    expect(assignment?.state).toBe('missing');
    expect(status.state).toBe('breached');
    expect(status.breached).toContain('assignment');
  });

  it('warns once three quarters of a window have passed', () => {
    const deadlines = deadlinesFor();
    // 30-minute window: 24 minutes in is past the warning threshold.
    const status = computeSlaStatus({
      priority: 'urgent',
      pausedSeconds: 0,
      paused: false,
      deadlines,
      met: {},
      caseClosed: false,
      now: new Date('2026-05-06T09:24:00Z'),
    });
    const acknowledgement = status.targets.find((row) => row.target === 'acknowledgement');
    expect(acknowledgement?.state).toBe('due_soon');
  });

  it('shifts every deadline by the time spent paused', () => {
    const deadlines = deadlinesFor();
    const shifted = effectiveDueAt(deadlines.acknowledgement, 600);
    expect(shifted.getTime() - deadlines.acknowledgement.getTime()).toBe(600_000);

    const status = computeSlaStatus({
      priority: 'urgent',
      pausedSeconds: 600,
      paused: false,
      deadlines,
      met: {},
      caseClosed: false,
      now: new Date('2026-05-06T09:35:00Z'),
    });
    const acknowledgement = status.targets.find((row) => row.target === 'acknowledgement');
    // 35 minutes elapsed against a 30-minute target plus 10 paused minutes.
    expect(acknowledgement?.state).not.toBe('breached');
  });

  it('reports a paused clock as paused rather than met or breached', () => {
    const status = computeSlaStatus({
      priority: 'urgent',
      pausedSeconds: 0,
      paused: true,
      deadlines: deadlinesFor(),
      met: {},
      caseClosed: false,
      now: new Date('2026-05-06T09:05:00Z'),
    });
    expect(status.state).toBe('paused');
    expect(describeSlaState(status)).toContain('Paused');
  });

  it('is met only when every target was reached', () => {
    const deadlines = deadlinesFor();
    const met = {
      acknowledgement: new Date('2026-05-06T09:05:00Z'),
      assignment: new Date('2026-05-06T09:30:00Z'),
      first_update: new Date('2026-05-06T10:00:00Z'),
      review: new Date('2026-05-06T11:00:00Z'),
      escalation: new Date('2026-05-06T09:05:00Z'),
      resolution: new Date('2026-05-06T14:00:00Z'),
    };
    const status = computeSlaStatus({
      priority: 'urgent',
      pausedSeconds: 0,
      paused: false,
      deadlines,
      met,
      caseClosed: true,
      now: new Date('2026-05-06T14:00:00Z'),
    });
    expect(status.state).toBe('met');
    expect(status.breached).toHaveLength(0);
  });
});

describe('formatting', () => {
  it('formats durations without rounding hours down', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(90 * 60_000)).toBe('1h 30m');
    expect(formatDuration(25 * 3_600_000)).toBe('1d 1h');
  });
});
