import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { users } from '@/server/db/schema';
import type { RiskLevel, SecurityAlertPriority } from '@/server/db/schema/enums';
import type { NotificationChannel } from './channels/contract';
import type { AppDatabase } from '@/server/db/types';

/**
 * Alert routing and escalation policy.
 *
 * Both are pure functions of stored values and a version number. The same
 * finding, evaluated twice, routes the same way; a later change of threshold
 * ships as a new version and old alerts keep the sentence that justified them.
 *
 * The rules are deliberately conservative in one direction: confidence can only
 * *cap* a priority, never raise it. A 100%-confident informational finding is
 * still informational, and a 30%-confident critical one cannot page anybody.
 */

export const ALERT_ROUTING_POLICY = {
  key: 'olaji.alert.routing',
  version: 1,
  /** Below this confidence, no alert is more urgent than `normal`. */
  confidenceFloor: 40,
} as const;

export const ALERT_ESCALATION_POLICY = {
  key: 'olaji.alert.escalation',
  version: 1,
  /**
   * How long an unresolved, delivered alert may sit before the maintenance run
   * escalates it. Escalation is time-based, not repetition-based.
   */
  windowsMinutes: { urgent: 30, high: 120, normal: 1_440, low: 4_320 } as Record<
    SecurityAlertPriority,
    number
  >,
  /** Automatic escalation happens at most this many times per alert. */
  maxAutomaticEscalations: 1,
} as const;

export const MAX_DELIVERY_ATTEMPTS = 5;

const PRIORITY_ORDER: readonly SecurityAlertPriority[] = ['low', 'normal', 'high', 'urgent'];

const BASE_PRIORITY: Record<RiskLevel, SecurityAlertPriority> = {
  informational: 'low',
  low: 'low',
  medium: 'normal',
  high: 'high',
  critical: 'urgent',
};

export const PRIORITY_LABELS: Record<SecurityAlertPriority, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

export function priorityLabel(priority: SecurityAlertPriority): string {
  return PRIORITY_LABELS[priority];
}

export function priorityRank(priority: SecurityAlertPriority): number {
  return PRIORITY_ORDER.indexOf(priority);
}

export function stepPriority(
  priority: SecurityAlertPriority,
  direction: -1 | 1,
): SecurityAlertPriority {
  const index = Math.min(
    Math.max(priorityRank(priority) + direction, 0),
    PRIORITY_ORDER.length - 1,
  );
  return PRIORITY_ORDER[index]!;
}

export type RoutingInput = {
  level: RiskLevel;
  confidence: number;
  /** The finding is already on an investigation case. */
  caseOpen: boolean;
  /** An earlier alert for this finding has been acknowledged. */
  acknowledged?: boolean;
};

export type RoutingDecision = {
  priority: SecurityAlertPriority;
  policyKey: string;
  policyVersion: number;
  /** One paragraph, stored on the alert, so its priority can be explained later. */
  explanation: string;
};

/**
 * Chooses a priority. Every step appends a sentence, and the sentences are the
 * explanation: there is no separate narrative that could drift from the rule.
 */
export function routeAlert(input: RoutingInput): RoutingDecision {
  const steps: string[] = [];
  let priority = BASE_PRIORITY[input.level];
  steps.push(
    `Finding level ${input.level} routes to ${priorityLabel(priority).toLowerCase()} priority.`,
  );

  if (input.confidence < ALERT_ROUTING_POLICY.confidenceFloor) {
    const capped = priorityRank(priority) > priorityRank('normal') ? 'normal' : priority;
    if (capped !== priority) {
      steps.push(
        `Confidence is ${input.confidence}%, below the ${ALERT_ROUTING_POLICY.confidenceFloor}% floor, so priority is capped at normal.`,
      );
      priority = capped;
    } else {
      steps.push(
        `Confidence is ${input.confidence}%, below the ${ALERT_ROUTING_POLICY.confidenceFloor}% floor; priority is already at or below normal.`,
      );
    }
  } else {
    steps.push(
      `Confidence is ${input.confidence}%, at or above the ${ALERT_ROUTING_POLICY.confidenceFloor}% floor, so no cap applies.`,
    );
  }

  if (input.caseOpen) {
    const lowered = stepPriority(priority, -1);
    if (lowered !== priority) {
      steps.push(
        'The finding is already on an investigation case, so one person is looking; priority steps down one level.',
      );
      priority = lowered;
    } else {
      steps.push(
        'The finding is already on an investigation case; priority is already at its floor.',
      );
    }
  } else {
    steps.push('No investigation case is open on this finding, so priority stands.');
  }

  if (input.acknowledged) {
    const lowered = stepPriority(priority, -1);
    if (lowered !== priority) {
      steps.push(
        'An earlier alert for this finding was acknowledged, so priority steps down one level.',
      );
      priority = lowered;
    }
  }

  return {
    priority,
    policyKey: ALERT_ROUTING_POLICY.key,
    policyVersion: ALERT_ROUTING_POLICY.version,
    explanation: steps.join(' '),
  };
}

export function escalationWindowMinutes(priority: SecurityAlertPriority): number {
  return ALERT_ESCALATION_POLICY.windowsMinutes[priority];
}

export type EscalationCheck = {
  state: string;
  priority: SecurityAlertPriority;
  escalationCount: number;
  createdAt: Date;
  deliveredAt: Date | null;
  now: Date;
};

/**
 * Whether the clock alone has made this alert due for escalation.
 *
 * Only delivered or acknowledged alerts qualify: an alert nobody has been told
 * about is a delivery problem, which is reported separately, not an escalation.
 * The count bound makes the check idempotent — a second maintenance pass over
 * the same alert escalates nothing.
 */
export function isEscalationDue(input: EscalationCheck): boolean {
  if (input.state !== 'delivered' && input.state !== 'acknowledged') return false;
  if (input.escalationCount >= ALERT_ESCALATION_POLICY.maxAutomaticEscalations) return false;

  const since = input.deliveredAt ?? input.createdAt;
  const dueAt = since.getTime() + escalationWindowMinutes(input.priority) * 60 * 1000;
  return input.now.getTime() >= dueAt;
}

export function describeEscalation(priority: SecurityAlertPriority): string {
  const minutes = escalationWindowMinutes(priority);
  return `The ${priorityLabel(priority).toLowerCase()} escalation window of ${minutes} minutes passed while the alert was unresolved, so it was escalated once.`;
}

/**
 * People who may receive an operational alert: active platform staff holding the
 * security read permission. The subject of the finding is excluded even if they
 * hold that permission — nobody is alerted about themselves.
 *
 * Ordered by address and bounded, so a fan-out cannot grow without limit.
 */
export const MAX_ALERT_RECIPIENTS = 25;

export async function resolveAlertRecipients(
  db: AppDatabase,
  options: { subjectUserId?: string | null; limit?: number } = {},
): Promise<{ id: string; email: string }[]> {
  const limit = Math.min(Math.max(options.limit ?? MAX_ALERT_RECIPIENTS, 1), MAX_ALERT_RECIPIENTS);
  const conditions = [eq(users.status, 'active'), inArray(users.platformRole, ['owner', 'admin'])];
  if (options.subjectUserId) conditions.push(ne(users.id, options.subjectUserId));

  return db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(...conditions))
    .orderBy(asc(users.email))
    .limit(limit);
}

/* ------------------------------------------------- notification channels */

/**
 * Which outbound channels an alert uses, by priority. Versioned like routing and
 * escalation: an alert records the version that decided its channels, so a later
 * change cannot rewrite why an old alert did or did not page somebody.
 *
 * `in_app` is first for every priority and is never withheld. External channels
 * only ever add to it, so an unreachable phone cannot make an alert invisible.
 */
export const SECURITY_CHANNEL_POLICY = {
  key: 'olaji.notification.channels',
  version: 1,
  channelsForPriority: {
    low: ['in_app'],
    normal: ['in_app'],
    high: ['in_app', 'email'],
    urgent: ['in_app', 'email', 'sms', 'pager'],
  } as Record<SecurityAlertPriority, readonly NotificationChannel[]>,
  /**
   * Outside working hours, non-urgent external channels wait until the window
   * closes. Deferred, never dropped: the row keeps its place and its retry
   * budget. An urgent alert ignores quiet hours, because the whole point of an
   * urgent alert is that it cannot wait for morning.
   */
  quietHours: { timeZone: 'Africa/Lagos', startHour: 22, endHour: 6 },
  /** A bound, so one alert cannot fan out into an unbounded number of messages. */
  maxChannelsPerAlert: 4,
} as const;

export function channelPlan(priority: SecurityAlertPriority): readonly NotificationChannel[] {
  const plan = SECURITY_CHANNEL_POLICY.channelsForPriority[priority];
  return plan.slice(0, SECURITY_CHANNEL_POLICY.maxChannelsPerAlert);
}

function localHour(now: Date, timeZone: string): number {
  return Math.floor(localMinutes(now, timeZone) / 60);
}

function localMinutes(now: Date, timeZone: string): number {
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(now);
  const [hours, minutes] = formatted.split(':').map(Number);
  return ((hours ?? 0) % 24) * 60 + (minutes ?? 0);
}

export function isQuietHour(now: Date, policy = SECURITY_CHANNEL_POLICY): boolean {
  const hour = localHour(now, policy.quietHours.timeZone);
  const { startHour, endHour } = policy.quietHours;
  // A window that wraps midnight is the normal case; a non-wrapping window is
  // still handled rather than assumed away.
  return startHour <= endHour
    ? hour >= startHour && hour < endHour
    : hour >= startHour || hour < endHour;
}

/**
 * When a deferred message may be sent, or null when quiet hours do not apply.
 * Urgent alerts and in-app notifications are never deferred.
 */
export function deferredUntil(
  priority: SecurityAlertPriority,
  channel: NotificationChannel,
  now: Date,
  policy = SECURITY_CHANNEL_POLICY,
): Date | null {
  if (channel === 'in_app' || priority === 'urgent') return null;
  if (!isQuietHour(now, policy)) return null;

  // Lands on the boundary minute, not on a whole-hour offset from now.
  const minutesNow = localMinutes(now, policy.quietHours.timeZone);
  const openAt = policy.quietHours.endHour * 60;
  const minutesUntilOpen =
    minutesNow < openAt ? openAt - minutesNow : 24 * 60 - minutesNow + openAt;
  return new Date(now.getTime() + minutesUntilOpen * 60 * 1000);
}
