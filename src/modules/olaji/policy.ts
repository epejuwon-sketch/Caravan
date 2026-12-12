import type { RiskLevel, SecurityEventTrust } from '@/server/db/schema/enums';

/**
 * The OLAJI policy interface.
 *
 * A policy is a versioned, deterministic rule set. Given the same observation it
 * always reaches the same decision, and it can explain that decision in one
 * sentence a reviewer can check. Nothing in this file calls an AI provider,
 * reads a request, or changes a permission: it maps evidence to a bounded
 * outcome, and a human decides what happens next.
 *
 * Outcomes are deliberately coarse. `restrict_operation` exists in the
 * vocabulary so a future milestone can implement a narrow, pre-authorised
 * restriction, but no policy in this milestone may reach it, and no code path
 * applies one.
 */

export const POLICY_OUTCOMES = [
  'allow',
  'monitor',
  'require_verification',
  'escalate',
  'restrict_operation',
] as const;

export type PolicyOutcome = (typeof POLICY_OUTCOMES)[number];

/** Ordered by how much they intrude, so a ceiling is a simple comparison. */
const OUTCOME_RANK: Record<PolicyOutcome, number> = {
  allow: 0,
  monitor: 1,
  require_verification: 2,
  escalate: 3,
  restrict_operation: 4,
};

export type PolicyThreshold = {
  /** Fires at or above this many observations inside the window. */
  readonly minEvents: number;
  readonly level: RiskLevel;
  /** 1-5: potential impact if the behaviour is real. */
  readonly severity: number;
  /** 0-100: how sure the rule is that the observation means what it says. */
  readonly confidence: number;
};

export type SecurityPolicyDefinition = {
  readonly key: string;
  readonly version: number;
  readonly name: string;
  readonly description: string;
  /** Whether this policy may ever restrict an operation. False everywhere today. */
  readonly mayRestrict: boolean;
  readonly windowMinutes: number;
  /** Ascending by `minEvents`. */
  readonly thresholds: readonly PolicyThreshold[];
  /** The most intrusive outcome this policy may produce, whatever the level. */
  readonly maxOutcome: PolicyOutcome;
};

export type PolicyContext = {
  readonly observedCount: number;
  readonly evidenceCount: number;
  /** Trust classification of the evidence behind the observation. */
  readonly trustLevels: readonly SecurityEventTrust[];
  /** True only when a person has already examined this subject. */
  readonly humanReviewed: boolean;
};

export type PolicyDecision = {
  readonly policyKey: string;
  readonly policyVersion: number;
  /** False when no threshold was reached; nothing is recorded in that case. */
  readonly matched: boolean;
  readonly outcome: PolicyOutcome;
  readonly level: RiskLevel;
  readonly severity: number;
  readonly confidence: number;
  readonly requiresHumanReview: boolean;
  readonly reason: string;
};

export class PolicyDefinitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyDefinitionError';
  }
}

/**
 * A level maps to the most intrusive outcome it can justify. Only `critical`
 * can name a restriction, and a restriction still has to clear the three gates
 * in `evaluatePolicy`. No shipped policy reaches `critical`, so today the
 * branch is reachable only by a synthetic policy in tests.
 */
const LEVEL_OUTCOME: Record<RiskLevel, PolicyOutcome> = {
  informational: 'monitor',
  low: 'monitor',
  medium: 'require_verification',
  high: 'escalate',
  critical: 'restrict_operation',
};

/**
 * Rejects a definition that could not be evaluated predictably. Called when a
 * policy is registered and again when it is used, so a hand-edited definition
 * fails loudly instead of silently changing a decision.
 */
export function assertPolicyDefinition(definition: SecurityPolicyDefinition): void {
  if (!/^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$/.test(definition.key) || definition.key.length > 100) {
    throw new PolicyDefinitionError(
      `Policy key "${definition.key}" is not a dotted lowercase key.`,
    );
  }
  if (!Number.isInteger(definition.version) || definition.version < 1) {
    throw new PolicyDefinitionError('Policy version must be a positive integer.');
  }
  if (!POLICY_OUTCOMES.includes(definition.maxOutcome)) {
    throw new PolicyDefinitionError(
      `Unknown policy outcome "${String(definition.maxOutcome)}". Admitted outcomes: ${POLICY_OUTCOMES.join(', ')}.`,
    );
  }
  if (!Number.isInteger(definition.windowMinutes) || definition.windowMinutes < 1) {
    throw new PolicyDefinitionError('Policy window must be at least one minute.');
  }
  if (definition.thresholds.length === 0) {
    throw new PolicyDefinitionError('A policy needs at least one threshold.');
  }

  let previous = 0;
  for (const threshold of definition.thresholds) {
    if (!Number.isInteger(threshold.minEvents) || threshold.minEvents < 1) {
      throw new PolicyDefinitionError('Thresholds must fire at one observation or more.');
    }
    if (threshold.minEvents <= previous) {
      throw new PolicyDefinitionError(
        'Thresholds must ascend; equal or descending steps are ambiguous.',
      );
    }
    if (!Number.isInteger(threshold.severity) || threshold.severity < 1 || threshold.severity > 5) {
      throw new PolicyDefinitionError('Threshold severity must be between 1 and 5.');
    }
    if (
      !Number.isInteger(threshold.confidence) ||
      threshold.confidence < 0 ||
      threshold.confidence > 100
    ) {
      throw new PolicyDefinitionError('Threshold confidence must be between 0 and 100.');
    }
    previous = threshold.minEvents;
  }

  if (definition.mayRestrict && OUTCOME_RANK[definition.maxOutcome] < OUTCOME_RANK.escalate) {
    throw new PolicyDefinitionError(
      'A policy that may restrict must allow at least the escalate outcome.',
    );
  }
}

function capOutcome(outcome: PolicyOutcome, ceiling: PolicyOutcome): PolicyOutcome {
  return OUTCOME_RANK[outcome] <= OUTCOME_RANK[ceiling] ? outcome : ceiling;
}

/**
 * Evaluates one policy against one observation.
 *
 * Order matters and is part of the contract:
 * 1. no threshold reached -> allow, nothing recorded;
 * 2. the level maps to an outcome, then the policy ceiling applies;
 * 3. evidence that is only `reported` cannot escalate past monitoring;
 * 4. restriction needs an explicit policy grant, named evidence and a human.
 */
export function evaluatePolicy(
  definition: SecurityPolicyDefinition,
  context: PolicyContext,
): PolicyDecision {
  assertPolicyDefinition(definition);

  if (context.observedCount < 1) {
    throw new PolicyDefinitionError('A policy cannot be evaluated against zero observations.');
  }
  if (context.evidenceCount < 0) {
    throw new PolicyDefinitionError('Evidence count cannot be negative.');
  }

  const matched = [...definition.thresholds]
    .reverse()
    .find((threshold) => context.observedCount >= threshold.minEvents);

  if (!matched) {
    return {
      policyKey: definition.key,
      policyVersion: definition.version,
      matched: false,
      outcome: 'allow',
      level: 'informational',
      severity: 1,
      confidence: 0,
      requiresHumanReview: false,
      reason: `${context.observedCount} observation(s) is below the lowest threshold of ${definition.thresholds[0]!.minEvents}.`,
    };
  }

  const reasons: string[] = [];
  let outcome = capOutcome(LEVEL_OUTCOME[matched.level], definition.maxOutcome);
  reasons.push(`${context.observedCount} observation(s) in ${definition.windowMinutes} minutes.`);

  const onlyReported =
    context.trustLevels.length > 0 && context.trustLevels.every((trust) => trust === 'reported');
  if (onlyReported) {
    const capped = capOutcome(outcome, 'monitor');
    if (capped !== outcome) {
      reasons.push(
        'Evidence is reported rather than authoritative, so the outcome is capped at monitoring.',
      );
    }
    outcome = capped;
  }

  if (outcome === 'restrict_operation') {
    const permitted = definition.mayRestrict && context.humanReviewed && context.evidenceCount > 0;
    if (!permitted) {
      outcome = 'escalate';
      reasons.push(
        'A restriction needs an explicit policy grant, named evidence and prior human review; escalating instead.',
      );
    }
  }

  return {
    policyKey: definition.key,
    policyVersion: definition.version,
    matched: true,
    outcome,
    level: matched.level,
    severity: matched.severity,
    confidence: matched.confidence,
    requiresHumanReview: outcome === 'escalate' || outcome === 'restrict_operation',
    reason: reasons.join(' '),
  };
}

/**
 * Policies known to this build. A finding records the key and version that
 * produced it, so adding a version here never rewrites an earlier decision.
 *
 * Every policy describes pressure, not intent: a burst of failed sign-ins is a
 * fact about a window, and it may equally be a person mistyping a password. The
 * descriptions name the benign explanation for the same pattern, because a
 * reviewer's first question is always "what else looks like this?".
 */
export const POLICY_DEFINITIONS: readonly SecurityPolicyDefinition[] = [
  {
    key: 'olaji.auth.failed_sign_in_pressure',
    version: 1,
    name: 'Repeated failed sign-in',
    description:
      'Several failed sign-in attempts for one account inside an hour. Consistent with mistyping as much as with guessing.',
    mayRestrict: false,
    windowMinutes: 60,
    thresholds: [
      { minEvents: 5, level: 'low', severity: 2, confidence: 60 },
      { minEvents: 10, level: 'medium', severity: 3, confidence: 75 },
      { minEvents: 20, level: 'high', severity: 4, confidence: 90 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.integration.denied_request_pressure',
    version: 1,
    name: 'Repeated denied integration request',
    description:
      'Several requests refused at the integration boundary for one principal inside an hour. Consistent with a misconfigured client as well as probing.',
    mayRestrict: false,
    windowMinutes: 60,
    thresholds: [
      { minEvents: 3, level: 'low', severity: 2, confidence: 60 },
      { minEvents: 10, level: 'medium', severity: 3, confidence: 75 },
      { minEvents: 25, level: 'high', severity: 4, confidence: 85 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.identity.recovery_request_pressure',
    version: 1,
    name: 'Repeated account recovery requests',
    description:
      'Several password-reset or address-verification requests for one account in a day. A person locked out of their own account produces this pattern, and so does someone trying to take it over.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 3, level: 'low', severity: 2, confidence: 60 },
      { minEvents: 6, level: 'medium', severity: 3, confidence: 75 },
      { minEvents: 10, level: 'high', severity: 4, confidence: 85 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.application.removal_pressure',
    version: 1,
    name: 'Repeated application deletion',
    description:
      'Several applications deleted by one account in a day. Withdrawing one application is normal; repeatedly deleting and resubmitting can reset a review that was going badly.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 2, level: 'low', severity: 2, confidence: 60 },
      { minEvents: 4, level: 'medium', severity: 3, confidence: 75 },
      { minEvents: 6, level: 'high', severity: 4, confidence: 85 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.document.replacement_pressure',
    version: 1,
    name: 'Repeated document replacement',
    description:
      'Many document updates or deletions by one account in a day. Applicants correct uploads, and a reviewer asking for a clearer scan produces the same count, so the severity stays low.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 5, level: 'low', severity: 2, confidence: 55 },
      { minEvents: 10, level: 'medium', severity: 3, confidence: 70 },
      { minEvents: 20, level: 'high', severity: 3, confidence: 80 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.document.access_denial_pressure',
    version: 1,
    name: 'Repeated refused document access',
    description:
      'Several refusals to open documents that exist but belong to another account or organisation. A stale bookmark or a shared device explains one; a run of them is worth reading.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 3, level: 'low', severity: 2, confidence: 65 },
      { minEvents: 6, level: 'medium', severity: 3, confidence: 80 },
      { minEvents: 12, level: 'high', severity: 4, confidence: 90 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.organisation.ownership_churn',
    version: 1,
    name: 'Repeated organisation ownership transfer',
    description:
      'Ownership of one organisation transferred more than once in a month. A genuine handover happens once; repetition can indicate a disputed takeover or a compromised owner account.',
    mayRestrict: false,
    windowMinutes: 30 * 24 * 60,
    thresholds: [
      { minEvents: 2, level: 'medium', severity: 4, confidence: 70 },
      { minEvents: 3, level: 'high', severity: 4, confidence: 80 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.organisation.privilege_churn',
    version: 1,
    name: 'Repeated organisation role changes',
    description:
      'Several role changes or member removals in one organisation within a day. Reorganising a team produces this, and so does someone quietly escalating their own access.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 5, level: 'low', severity: 2, confidence: 55 },
      { minEvents: 10, level: 'medium', severity: 3, confidence: 70 },
      { minEvents: 20, level: 'high', severity: 4, confidence: 80 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.payment.webhook_rejection_pressure',
    version: 1,
    name: 'Repeated rejected payment webhook',
    description:
      'Several provider webhooks refused for one organisation in a day. A rotated secret or a misconfigured endpoint explains it; so does a forged callback attempting to settle a payment.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 3, level: 'low', severity: 2, confidence: 60 },
      { minEvents: 6, level: 'medium', severity: 3, confidence: 75 },
      { minEvents: 12, level: 'high', severity: 4, confidence: 85 },
    ],
    maxOutcome: 'escalate',
  },
  // ------------------------------------------------------------------
  // Baseline rules.
  //
  // These compare a subject's recent activity with that subject's own
  // ordinary pattern rather than with a fixed count, so they can fire on a
  // small number of events that is unusual for *this* account. Their first
  // threshold therefore sits below the matching absolute rule's: a quiet
  // account that suddenly produces three failed sign-ins is worth reading,
  // while an account that routinely produces four is not. Where an absolute
  // rule already reported the same window, the baseline rule defers to it
  // instead of raising a second finding for one behaviour.
  // ------------------------------------------------------------------
  {
    key: 'olaji.baseline.auth_failure_spike',
    version: 1,
    name: "Failed sign-ins above this account's normal",
    description:
      'More failed sign-ins in an hour than this account usually produces. A person mistyping several times is the ordinary explanation; the point is that the pattern changed.',
    mayRestrict: false,
    windowMinutes: 60,
    thresholds: [
      { minEvents: 3, level: 'low', severity: 2, confidence: 55 },
      { minEvents: 8, level: 'medium', severity: 3, confidence: 70 },
      { minEvents: 15, level: 'high', severity: 4, confidence: 85 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.baseline.recovery_request_spike',
    version: 1,
    name: "Recovery requests above this account's normal",
    description:
      'More password-reset or address-verification requests in a day than this account usually makes. Being locked out of your own account produces this too.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 2, level: 'low', severity: 2, confidence: 55 },
      { minEvents: 5, level: 'medium', severity: 3, confidence: 70 },
      { minEvents: 8, level: 'high', severity: 4, confidence: 85 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.baseline.document_replacement_spike',
    version: 1,
    name: "Document changes above this account's normal",
    description:
      'More document updates or deletions in a day than this account usually makes. A reviewer asking for a clearer scan produces the same count.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 3, level: 'low', severity: 2, confidence: 55 },
      { minEvents: 8, level: 'medium', severity: 3, confidence: 70 },
      { minEvents: 15, level: 'high', severity: 3, confidence: 80 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.baseline.privilege_change_spike',
    version: 1,
    name: "Role changes above this organisation's normal",
    description:
      'More membership, role or ownership changes in an organisation in a day than that organisation usually makes. Reorganising a team produces the same pattern.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 3, level: 'low', severity: 2, confidence: 55 },
      { minEvents: 8, level: 'medium', severity: 3, confidence: 70 },
      { minEvents: 15, level: 'high', severity: 4, confidence: 80 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.baseline.webhook_rejection_spike',
    version: 1,
    name: "Rejected webhooks above this organisation's normal",
    description:
      'More refused payment webhooks in a day than this organisation usually sees. A rotated secret explains it; so does a forged callback.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 2, level: 'low', severity: 2, confidence: 55 },
      { minEvents: 5, level: 'medium', severity: 3, confidence: 70 },
      { minEvents: 10, level: 'high', severity: 4, confidence: 85 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.baseline.admin_action_spike',
    version: 1,
    name: "Administrative actions above this person's normal",
    description:
      'More staff actions that change platform state or read sensitive records in a day than this person usually performs. A busy day is the ordinary explanation; the pattern is what changed.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 4, level: 'low', severity: 2, confidence: 55 },
      { minEvents: 8, level: 'medium', severity: 3, confidence: 70 },
      { minEvents: 15, level: 'high', severity: 4, confidence: 80 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.baseline.review_transition_spike',
    version: 1,
    name: "Review state changes above this reviewer's normal",
    description:
      'More application state changes in a day than this reviewer usually makes. Clearing a backlog looks like this; so does rushing decisions.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 4, level: 'low', severity: 2, confidence: 55 },
      { minEvents: 8, level: 'medium', severity: 3, confidence: 70 },
      { minEvents: 15, level: 'high', severity: 4, confidence: 80 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.baseline.integration_failure_spike',
    version: 1,
    name: "Integration action failures above this client's normal",
    description:
      'More failed integration actions in an hour than this client usually produces. A client bug or a revoked permission explains most of them.',
    mayRestrict: false,
    windowMinutes: 60,
    thresholds: [
      { minEvents: 3, level: 'low', severity: 2, confidence: 55 },
      { minEvents: 8, level: 'medium', severity: 3, confidence: 70 },
      { minEvents: 15, level: 'high', severity: 4, confidence: 80 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.sequence.repeated_review_reopen',
    version: 1,
    name: 'Same application reopened repeatedly',
    description:
      'One reviewer reopened the same application more than once in a week. A genuine correction explains a second review; repetition on one record is worth a look.',
    mayRestrict: false,
    windowMinutes: 7 * 24 * 60,
    thresholds: [
      { minEvents: 2, level: 'low', severity: 2, confidence: 60 },
      { minEvents: 3, level: 'medium', severity: 3, confidence: 75 },
    ],
    maxOutcome: 'escalate',
  },
  {
    key: 'olaji.integration.payload_tampering',
    version: 1,
    name: 'Integration request payload mismatch',
    description:
      'A signed integration request whose body did not match its signature, or a proposed action altered after approval. A client bug can cause one; the rule still asks for a human read.',
    mayRestrict: false,
    windowMinutes: 24 * 60,
    thresholds: [
      { minEvents: 1, level: 'medium', severity: 4, confidence: 75 },
      { minEvents: 3, level: 'high', severity: 5, confidence: 90 },
    ],
    maxOutcome: 'escalate',
  },
];

export function policyDefinition(key: string): SecurityPolicyDefinition | null {
  return POLICY_DEFINITIONS.find((policy) => policy.key === key) ?? null;
}
