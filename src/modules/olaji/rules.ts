import { and, desc, eq, sql } from 'drizzle-orm';
import { auditEvents, securityPolicies } from '@/server/db/schema';
import type { SecurityEventCategory } from '@/server/db/schema/enums';
import type { AppDatabase } from '@/server/db/types';
import type { Actor } from '@/modules/identity/permissions';
import { ANOMALY_RULES } from './anomalies';
import { BASELINE_LIMITS } from './baselines';
import type { PolicyThreshold } from './policy';
import { RISK_RULES, type RiskSubject } from './risk';
import {
  loadRuleSettings,
  ruleIsEnabled,
  setRuleEnabled,
  type SetRuleStateResult,
} from './rule-settings';

export type { SetRuleStateResult };

/**
 * The rule registry.
 *
 * One view over everything this build can detect, whatever its method: the
 * absolute threshold rules, the baseline comparisons and the sequence rule.
 * Each entry carries the rule's version, what it watches, the evidence it
 * needs, and whether an operator has paused it.
 *
 * Rules are code. Their thresholds, windows and evidence requirements change
 * only in a release, which is what prevents a runtime edit from quietly
 * widening what counts as suspicious. The one runtime control is pausing, and
 * it requires a reason that is kept with the change and in the audit trail.
 */

export type RuleKind = 'threshold' | 'baseline' | 'sequence';

export type RuleRegistryEntry = {
  /** The policy key this rule is versioned under. */
  key: string;
  signalType: string;
  name: string;
  description: string;
  kind: RuleKind;
  category: SecurityEventCategory;
  subject: RiskSubject;
  eventTypes: readonly string[];
  version: number;
  windowMinutes: number;
  thresholds: readonly PolicyThreshold[];
  /** Baseline-specific parameters, null for other kinds. */
  baseline: {
    observationMinutes: number;
    baselineDays: number;
    ratioFloor: number;
    minWindows: number;
    minEvents: number;
  } | null;
  /** Plain-language statement of what has to be true before a finding is raised. */
  evidenceRequirement: string;
  enabled: boolean;
  pausedReason: string | null;
  pausedAt: Date | null;
  /** When the policy version was registered in the database, if it is. */
  registeredAt: Date | null;
};

function describeEvidence(entry: {
  kind: RuleKind;
  thresholds: readonly PolicyThreshold[];
  windowMinutes: number;
  eventTypes: readonly string[];
  minOccurrences?: number;
  baseline?: { observationMinutes: number; ratioFloor: number } | null;
}): string {
  const types = entry.eventTypes.join(', ');
  const floor = entry.thresholds[0]?.minEvents ?? 1;
  if (entry.kind === 'sequence') {
    return `At least ${entry.minOccurrences ?? floor} recorded ${types} events for the same subject and the same record inside ${entry.windowMinutes} minutes.`;
  }
  if (entry.kind === 'baseline') {
    return `A baseline of at least ${BASELINE_LIMITS.minWindows} windows and ${BASELINE_LIMITS.minEvents} events, then at least ${floor} ${types} events in one ${entry.baseline?.observationMinutes ?? entry.windowMinutes}-minute window, above ${entry.baseline?.ratioFloor ?? 1.5}× the subject's ordinary upper bound.`;
  }
  return `At least ${floor} ${types} events for one subject inside ${entry.windowMinutes} minutes, drawn from stored events only.`;
}

export async function listRuleRegistry(db: AppDatabase): Promise<RuleRegistryEntry[]> {
  const [settings, policies] = await Promise.all([
    loadRuleSettings(db),
    db
      .select({
        key: securityPolicies.key,
        version: securityPolicies.version,
        createdAt: securityPolicies.createdAt,
      })
      .from(securityPolicies),
  ]);

  const registeredAt = new Map(policies.map((row) => [`${row.key}@${row.version}`, row.createdAt]));
  const entries: RuleRegistryEntry[] = [];

  for (const rule of RISK_RULES) {
    const setting = settings.get(rule.policy.key);
    entries.push({
      key: rule.policy.key,
      signalType: rule.signalType,
      name: rule.policy.name,
      description: rule.policy.description,
      kind: 'threshold',
      category: rule.category,
      subject: rule.subject,
      eventTypes: rule.types,
      version: rule.policy.version,
      windowMinutes: rule.policy.windowMinutes,
      thresholds: rule.policy.thresholds,
      baseline: null,
      evidenceRequirement: describeEvidence({
        kind: 'threshold',
        thresholds: rule.policy.thresholds,
        windowMinutes: rule.policy.windowMinutes,
        eventTypes: rule.types,
      }),
      enabled: ruleIsEnabled(settings, rule.policy.key),
      pausedReason: setting && !setting.enabled ? setting.reason : null,
      pausedAt: setting && !setting.enabled ? setting.updatedAt : null,
      registeredAt: registeredAt.get(`${rule.policy.key}@${rule.policy.version}`) ?? null,
    });
  }

  for (const rule of ANOMALY_RULES) {
    const setting = settings.get(rule.policy.key);
    const baseline =
      rule.kind === 'baseline'
        ? {
            observationMinutes: rule.observationMinutes,
            baselineDays: rule.baselineDays,
            ratioFloor: rule.ratioFloor,
            minWindows: BASELINE_LIMITS.minWindows,
            minEvents: BASELINE_LIMITS.minEvents,
          }
        : null;
    entries.push({
      key: rule.policy.key,
      signalType: rule.signalType,
      name: rule.policy.name,
      description: rule.policy.description,
      kind: rule.kind,
      category: rule.category,
      subject: rule.subject,
      eventTypes: rule.types,
      version: rule.policy.version,
      windowMinutes: rule.kind === 'baseline' ? rule.observationMinutes : rule.windowMinutes,
      thresholds: rule.policy.thresholds,
      baseline,
      evidenceRequirement: describeEvidence({
        kind: rule.kind,
        thresholds: rule.policy.thresholds,
        windowMinutes: rule.kind === 'baseline' ? rule.observationMinutes : rule.windowMinutes,
        eventTypes: rule.types,
        minOccurrences: rule.kind === 'sequence' ? rule.minOccurrences : undefined,
        baseline,
      }),
      enabled: ruleIsEnabled(settings, rule.policy.key),
      pausedReason: setting && !setting.enabled ? setting.reason : null,
      pausedAt: setting && !setting.enabled ? setting.updatedAt : null,
      registeredAt: registeredAt.get(`${rule.policy.key}@${rule.policy.version}`) ?? null,
    });
  }

  return entries.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

/** Every signal type this build implements. A key outside this set is refused. */
export const KNOWN_RULE_KEYS: ReadonlySet<string> = new Set([
  ...RISK_RULES.map((rule) => rule.policy.key),
  ...ANOMALY_RULES.map((rule) => rule.policy.key),
]);

export async function setRuleState(
  db: AppDatabase,
  input: { actor: Actor; ruleKey: string; enabled: boolean; reason: string; now?: Date },
): Promise<SetRuleStateResult> {
  return setRuleEnabled(db, {
    actor: input.actor,
    key: input.ruleKey,
    enabled: input.enabled,
    reason: input.reason,
    knownKeys: KNOWN_RULE_KEYS,
    now: input.now,
  });
}

export type RuleChange = {
  at: Date;
  action: string;
  actorUserId: string | null;
  metadata: Record<string, unknown>;
};

/**
 * The recorded history of one rule's state changes, newest first.
 *
 * Read from the audit trail rather than a separate table, because the trail is
 * already the system of record for "who changed what, when and why".
 */
export async function listRuleHistory(
  db: AppDatabase,
  options: { ruleKey: string; limit?: number },
): Promise<RuleChange[]> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 100);

  const rows = await db
    .select({
      at: auditEvents.createdAt,
      action: auditEvents.action,
      actorUserId: auditEvents.actorUserId,
      metadata: auditEvents.metadata,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.entityType, 'security_rule'),
        sql`${auditEvents.metadata} ->> 'key' = ${options.ruleKey}`,
      ),
    )
    .orderBy(desc(auditEvents.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    at: row.at,
    action: row.action,
    actorUserId: row.actorUserId,
    metadata: row.metadata,
  }));
}
