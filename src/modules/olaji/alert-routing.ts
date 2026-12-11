import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { users } from '@/server/db/schema';
import type { RiskLevel, SecurityAlertPriority } from '@/server/db/schema/enums';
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
