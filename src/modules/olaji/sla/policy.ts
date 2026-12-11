import type { RiskLevel, SecuritySlaPriority, SecuritySlaTarget } from '@/server/db/schema/enums';

/**
 * The investigation SLA, versioned in code.
 *
 * Every target is a number of minutes and a clock type. `calendar` counts real
 * time from the moment the clock started; `business` counts only minutes inside
 * the working window below, so a case opened on Friday evening is not late by
 * Monday morning. Changing a target means a new version: clocks store the
 * version they were computed from, and are never recomputed afterwards.
 */

export type SlaClockType = 'calendar' | 'business';

export type SlaTargetDefinition = {
  minutes: number;
  clock: SlaClockType;
  /** What reaching the target means, in the words a reviewer needs. */
  meaning: string;
};

export type SlaPriorityPolicy = Record<SecuritySlaTarget, SlaTargetDefinition>;

export const SLA_POLICY = {
  version: 1,
  key: 'olaji.investigation.sla',
  /**
   * Nigeria has no daylight saving, so a fixed offset is exact rather than an
   * approximation. Business minutes are computed in this wall clock and stored
   * as UTC, which is the only way two servers can agree on a deadline.
   */
  timezone: 'Africa/Lagos',
  utcOffsetMinutes: 60,
  businessHours: { startMinute: 8 * 60, endMinute: 18 * 60, weekdays: [1, 2, 3, 4, 5] },
  /** A warning is raised once this share of the window has elapsed. */
  approachingFraction: 0.75,
  targets: {
    urgent: {
      acknowledgement: {
        minutes: 30,
        clock: 'calendar',
        meaning: 'A person has said they have it.',
      },
      assignment: { minutes: 60, clock: 'calendar', meaning: 'Somebody owns the investigation.' },
      first_update: {
        minutes: 120,
        clock: 'calendar',
        meaning: 'The first real finding, note or status change.',
      },
      review: {
        minutes: 240,
        clock: 'calendar',
        meaning: 'A reviewer has looked at the evidence and recorded a conclusion.',
      },
      escalation: {
        minutes: 60,
        clock: 'calendar',
        meaning: 'Escalation happens when acknowledgement is missed.',
      },
      resolution: {
        minutes: 480,
        clock: 'calendar',
        meaning: 'The case is resolved with a written resolution.',
      },
    },
    high: {
      acknowledgement: {
        minutes: 60,
        clock: 'calendar',
        meaning: 'A person has said they have it.',
      },
      assignment: {
        minutes: 120,
        clock: 'calendar',
        meaning: 'Somebody owns the investigation.',
      },
      first_update: {
        minutes: 240,
        clock: 'business',
        meaning: 'The first real finding, note or status change.',
      },
      review: {
        minutes: 480,
        clock: 'business',
        meaning: 'A reviewer has looked at the evidence and recorded a conclusion.',
      },
      escalation: {
        minutes: 120,
        clock: 'calendar',
        meaning: 'Escalation happens when acknowledgement is missed.',
      },
      resolution: {
        minutes: 1_440,
        clock: 'business',
        meaning: 'The case is resolved with a written resolution.',
      },
    },
    normal: {
      acknowledgement: {
        minutes: 240,
        clock: 'business',
        meaning: 'A person has said they have it.',
      },
      assignment: {
        minutes: 480,
        clock: 'business',
        meaning: 'Somebody owns the investigation.',
      },
      first_update: {
        minutes: 960,
        clock: 'business',
        meaning: 'The first real finding, note or status change.',
      },
      review: {
        minutes: 1_440,
        clock: 'business',
        meaning: 'A reviewer has looked at the evidence and recorded a conclusion.',
      },
      escalation: {
        minutes: 240,
        clock: 'business',
        meaning: 'Escalation happens when acknowledgement is missed.',
      },
      resolution: {
        minutes: 2_880,
        clock: 'business',
        meaning: 'The case is resolved with a written resolution.',
      },
    },
    low: {
      acknowledgement: {
        minutes: 480,
        clock: 'business',
        meaning: 'A person has said they have it.',
      },
      assignment: {
        minutes: 960,
        clock: 'business',
        meaning: 'Somebody owns the investigation.',
      },
      first_update: {
        minutes: 1_920,
        clock: 'business',
        meaning: 'The first real finding, note or status change.',
      },
      review: {
        minutes: 2_880,
        clock: 'business',
        meaning: 'A reviewer has looked at the evidence and recorded a conclusion.',
      },
      escalation: {
        minutes: 480,
        clock: 'business',
        meaning: 'Escalation happens when acknowledgement is missed.',
      },
      resolution: {
        minutes: 5_760,
        clock: 'business',
        meaning: 'The case is resolved with a written resolution.',
      },
    },
  } satisfies Record<SecuritySlaPriority, SlaPriorityPolicy>,
} as const;

export const SLA_TARGETS: readonly SecuritySlaTarget[] = [
  'acknowledgement',
  'assignment',
  'first_update',
  'review',
  'escalation',
  'resolution',
];

// Names read as deadlines inside the case page, where "Resolution" already
// labels the conclusion recorded when a case closes.
export const SLA_TARGET_LABELS: Record<SecuritySlaTarget, string> = {
  acknowledgement: 'Acknowledge finding',
  assignment: 'Assign an owner',
  first_update: 'First investigation update',
  review: 'Review findings',
  escalation: 'Escalate',
  resolution: 'Resolve the case',
};

export const SLA_PRIORITY_LABELS: Record<SecuritySlaPriority, string> = {
  urgent: 'Urgent',
  high: 'High',
  normal: 'Normal',
  low: 'Low',
};

/**
 * Severity is the only priority a case carries, so the SLA priority is derived
 * from it rather than stored twice. `informational` is treated as `low`: a case
 * with no impact still needs a clock, but not an urgent one.
 */
export function slaPriorityForSeverity(severity: RiskLevel): SecuritySlaPriority {
  switch (severity) {
    case 'critical':
      return 'urgent';
    case 'high':
      return 'high';
    case 'medium':
      return 'normal';
    default:
      return 'low';
  }
}

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

function toLocalMs(date: Date): number {
  return date.getTime() + SLA_POLICY.utcOffsetMinutes * MINUTE_MS;
}

function fromLocalMs(localMs: number): Date {
  return new Date(localMs - SLA_POLICY.utcOffsetMinutes * MINUTE_MS);
}

function weekdayOf(localMs: number): number {
  return new Date(localMs).getUTCDay();
}

function minuteOfDay(localMs: number): number {
  const date = new Date(localMs);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
}

function isBusinessDay(localMs: number): boolean {
  return (SLA_POLICY.businessHours.weekdays as readonly number[]).includes(weekdayOf(localMs));
}

function startOfNextBusinessDay(localMs: number): number {
  let cursor = Math.floor(localMs / DAY_MS) * DAY_MS + DAY_MS;
  for (let guard = 0; guard < 14; guard += 1) {
    if (isBusinessDay(cursor)) return cursor;
    cursor += DAY_MS;
  }
  return cursor;
}

/**
 * Adds working minutes to a moment. Minutes outside the working window are
 * skipped, so the answer is always inside business hours. The loop advances by
 * whole working days, so it terminates even for a target of several weeks.
 */
export function addBusinessMinutes(start: Date, minutes: number): Date {
  const { startMinute, endMinute } = SLA_POLICY.businessHours;
  let remaining = Math.max(0, Math.floor(minutes));
  let cursor = toLocalMs(start);

  for (let guard = 0; remaining > 0 && guard < 10_000; guard += 1) {
    if (!isBusinessDay(cursor)) {
      cursor = startOfNextBusinessDay(cursor);
      continue;
    }
    const minute = minuteOfDay(cursor);
    if (minute < startMinute) {
      cursor += (startMinute - minute) * MINUTE_MS;
      continue;
    }
    if (minute >= endMinute) {
      cursor = startOfNextBusinessDay(cursor);
      continue;
    }
    const availableToday = endMinute - minute;
    const take = Math.min(availableToday, remaining);
    cursor += take * MINUTE_MS;
    remaining -= take;
  }

  return fromLocalMs(cursor);
}

/** Adds a target's minutes on its own clock. */
export function addSlaMinutes(start: Date, minutes: number, clock: SlaClockType): Date {
  return clock === 'business'
    ? addBusinessMinutes(start, minutes)
    : new Date(start.getTime() + minutes * MINUTE_MS);
}

export type SlaDeadlines = Record<SecuritySlaTarget, Date>;

/** The six deadlines a clock stores, computed once from the policy. */
export function computeSlaDeadlines(priority: SecuritySlaPriority, startedAt: Date): SlaDeadlines {
  const policy = SLA_POLICY.targets[priority];
  const deadlines = {} as SlaDeadlines;
  for (const target of SLA_TARGETS) {
    const definition = policy[target];
    deadlines[target] = addSlaMinutes(startedAt, definition.minutes, definition.clock);
  }
  return deadlines;
}

/** How long a window is, in milliseconds, on its own clock. */
export function slaWindowMs(priority: SecuritySlaPriority, target: SecuritySlaTarget): number {
  const definition = SLA_POLICY.targets[priority][target];
  return addSlaMinutes(new Date(0), definition.minutes, definition.clock).getTime();
}

/**
 * The deadline as judged now: the stored due time plus every paused second. The
 * stored due time is never rewritten, so a pause history and a deadline can
 * always be reconciled.
 */
export function effectiveDueAt(dueAt: Date, pausedSeconds: number): Date {
  return new Date(dueAt.getTime() + pausedSeconds * 1_000);
}

export type SlaTargetState =
  | { target: SecuritySlaTarget; state: 'met'; metAt: Date; dueAt: Date; marginMs: number }
  | { target: SecuritySlaTarget; state: 'due_soon'; dueAt: Date; remainingMs: number }
  | { target: SecuritySlaTarget; state: 'pending'; dueAt: Date; remainingMs: number }
  | { target: SecuritySlaTarget; state: 'breached'; dueAt: Date; lateMs: number }
  | { target: SecuritySlaTarget; state: 'missing'; dueAt: Date; note: string };

export type SlaStatus = {
  priority: SecuritySlaPriority;
  state: 'running' | 'paused' | 'met' | 'breached';
  paused: boolean;
  pausedSeconds: number;
  targets: SlaTargetState[];
  /** The most urgent unmet deadline, for the queue. */
  nextDue: { target: SecuritySlaTarget; dueAt: Date; remainingMs: number } | null;
  breached: SecuritySlaTarget[];
};

export type SlaClockInput = {
  priority: SecuritySlaPriority;
  pausedSeconds: number;
  paused: boolean;
  deadlines: SlaDeadlines;
  met: Partial<Record<SecuritySlaTarget, Date | null>>;
  /** True when the case is resolved or closed. */
  caseClosed: boolean;
  now: Date;
};

/**
 * Judges a clock.
 *
 * A target is `met` only when its timestamp exists and is at or before its
 * deadline. A target with no timestamp and a passed deadline is `breached`. A
 * target with no timestamp on a closed case is `missing`, never `met` — the
 * distinction is the whole point of the report.
 */
export function computeSlaStatus(input: SlaClockInput): SlaStatus {
  const targets: SlaTargetState[] = [];
  const breached: SecuritySlaTarget[] = [];
  let nextDue: SlaStatus['nextDue'] = null;

  for (const target of SLA_TARGETS) {
    const dueAt = effectiveDueAt(input.deadlines[target], input.pausedSeconds);
    const metAt = input.met[target] ?? null;

    if (metAt && metAt.getTime() <= dueAt.getTime()) {
      targets.push({
        target,
        state: 'met',
        metAt,
        dueAt,
        marginMs: dueAt.getTime() - metAt.getTime(),
      });
      continue;
    }

    // A step recorded after its deadline was still missed. Calling it met
    // because a timestamp exists would be the exact dishonesty this reports on.
    if (metAt) {
      targets.push({
        target,
        state: 'breached',
        dueAt,
        lateMs: metAt.getTime() - dueAt.getTime(),
      });
      breached.push(target);
      continue;
    }

    if (input.caseClosed) {
      targets.push({
        target,
        state: 'missing',
        dueAt,
        note: 'The case closed without this step being recorded.',
      });
      breached.push(target);
      continue;
    }

    const remainingMs = dueAt.getTime() - input.now.getTime();
    if (remainingMs < 0) {
      targets.push({ target, state: 'breached', dueAt, lateMs: -remainingMs });
      breached.push(target);
      continue;
    }

    const windowMs = slaWindowMs(input.priority, target);
    const dueSoon = remainingMs <= windowMs * (1 - SLA_POLICY.approachingFraction);
    targets.push({ target, state: dueSoon ? 'due_soon' : 'pending', dueAt, remainingMs });
    if (!nextDue || dueAt.getTime() < nextDue.dueAt.getTime()) {
      nextDue = { target, dueAt, remainingMs };
    }
  }

  const state: SlaStatus['state'] = input.paused
    ? 'paused'
    : breached.length > 0
      ? 'breached'
      : nextDue
        ? 'running'
        : 'met';

  return {
    priority: input.priority,
    state,
    paused: input.paused,
    pausedSeconds: input.pausedSeconds,
    targets,
    nextDue,
    breached,
  };
}

/** A short, honest sentence for a queue row. */
export function describeSlaState(status: SlaStatus): string {
  if (status.state === 'met') return 'Every target was reached inside its deadline.';
  if (status.state === 'breached') {
    const names = status.breached.map((target) => SLA_TARGET_LABELS[target]).join(', ');
    return `Missed: ${names}.`;
  }
  if (status.state === 'paused') {
    return 'Paused. Remaining time is frozen until it is resumed.';
  }
  if (!status.nextDue) return 'No deadline outstanding.';
  return `Next: ${SLA_TARGET_LABELS[status.nextDue.target]}.`;
}

/** Formats a duration as `2h 15m`, never as a rounded-down hour. */
export function formatDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / MINUTE_MS));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}
