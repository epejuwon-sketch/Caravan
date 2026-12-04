import type { SubscriptionSource, SubscriptionStatus } from "@/modules/database/schema";

import {
  ENTITLEMENT_CATALOGUE,
  entitlementDefinition,
  type EntitlementDefinition,
  type EntitlementKey,
} from "./catalog";

/**
 * Deterministic entitlement evaluation.
 *
 * This function is pure: given a plan's entitlement rows, the subject's
 * subscription state and a usage snapshot, it says what is allowed and why.
 * Every server-side check and every screen reads the same answer, so a limit
 * shown in the interface cannot drift from the limit the API enforces.
 */

export interface PlanEntitlementRecord {
  readonly featureKey: string;
  readonly enabled: boolean;
  readonly limitValue: number | null;
}

export interface EntitlementSubject {
  readonly status: SubscriptionStatus;
  readonly source: SubscriptionSource;
  readonly cancelAtPeriodEnd: boolean;
  readonly currentPeriodEnd: Date | null;
  readonly trialEndsAt: Date | null;
}

export interface EntitlementPlan {
  readonly slug: string;
  readonly name: string;
}

export interface EntitlementEvaluationInput {
  readonly plan: EntitlementPlan | null;
  readonly entitlements: readonly PlanEntitlementRecord[];
  /** Counts keyed by entitlement key, e.g. `{ "applications.active": 2 }`. */
  readonly usage: Readonly<Record<string, number>>;
  readonly subscription: EntitlementSubject | null;
  readonly now?: Date;
}

/**
 * `paid` — full plan access. `grace` — payment is late but access continues
 * while the provider retries. `read_only` — no new paid work; existing records
 * remain readable. `free` — no subscription, so the free allowance applies.
 */
export type AccessState = "paid" | "grace" | "read_only" | "free";

export interface EntitlementDecision {
  readonly key: EntitlementKey;
  readonly label: string;
  readonly description: string;
  readonly kind: EntitlementDefinition["kind"];
  readonly unit: string | null;
  readonly capability: EntitlementDefinition["capability"];
  readonly available: boolean;
  readonly included: boolean;
  readonly limit: number | null;
  readonly used: number;
  readonly remaining: number | null;
  readonly exhausted: boolean;
  readonly allowed: boolean;
  readonly upgradeRequired: boolean;
  readonly reason: string;
}

export interface EntitlementEvaluation {
  readonly access: AccessState;
  readonly plan: EntitlementPlan | null;
  readonly decisions: readonly EntitlementDecision[];
  readonly warnings: readonly string[];
}

export function resolveAccessState(
  subject: EntitlementSubject | null,
  now: Date,
): AccessState {
  if (!subject) return "free";
  switch (subject.status) {
    case "active":
      return "paid";
    case "trial":
      return subject.trialEndsAt && subject.trialEndsAt.getTime() > now.getTime()
        ? "paid"
        : "read_only";
    case "past_due":
      return "grace";
    case "cancelled":
      return subject.currentPeriodEnd &&
        subject.currentPeriodEnd.getTime() > now.getTime()
        ? "paid"
        : "read_only";
    case "suspended":
    case "expired":
      return "read_only";
    case "pending":
      return "free";
  }
}

const READ_ONLY_REASON =
  "Your subscription is not active. Existing records stay readable; new paid work needs a live plan.";
const GRACE_REASON =
  "Your last payment is late. Access continues while the provider retries; update payment details to avoid suspension.";

export function evaluateEntitlements(
  input: EntitlementEvaluationInput,
): EntitlementEvaluation {
  const now = input.now ?? new Date();
  const access = resolveAccessState(input.subscription, now);
  const paidAccess = access === "paid" || access === "grace";
  const rows = new Map(input.entitlements.map((row) => [row.featureKey, row]));

  const decisions = ENTITLEMENT_CATALOGUE.map((definition) =>
    decide(definition, {
      row: rows.get(definition.key),
      paidAccess,
      access,
      used: Math.max(0, Math.trunc(input.usage[definition.key] ?? 0)),
    }),
  );

  const warnings: string[] = [];
  if (access === "grace") warnings.push(GRACE_REASON);
  if (access === "read_only") {
    warnings.push(
      input.plan
        ? `${input.plan.name} is no longer active. ${READ_ONLY_REASON}`
        : READ_ONLY_REASON,
    );
  }

  // A lapsed plan is history, not a current entitlement. Reporting it as the
  // current plan would show a plan name beside free-plan limits.
  const plan = access === "read_only" ? null : input.plan;

  return { access, plan, decisions, warnings };
}

interface DecideInput {
  readonly row: PlanEntitlementRecord | undefined;
  readonly paidAccess: boolean;
  readonly access: AccessState;
  readonly used: number;
}

function decide(
  definition: EntitlementDefinition,
  input: DecideInput,
): EntitlementDecision {
  const base = {
    key: definition.key,
    label: definition.label,
    description: definition.description,
    kind: definition.kind,
    unit: definition.unit,
    capability: definition.capability,
    used: input.used,
  } as const;

  if (definition.capability === "planned") {
    return {
      ...base,
      used: 0,
      available: false,
      included: false,
      limit: null,
      remaining: null,
      exhausted: false,
      allowed: false,
      upgradeRequired: false,
      reason: "Not available yet. This is positioned on the plan but is not built.",
    };
  }

  if (definition.key === "catalogue.access") {
    return {
      ...base,
      used: 0,
      available: true,
      included: true,
      limit: null,
      remaining: null,
      exhausted: false,
      allowed: true,
      upgradeRequired: false,
      reason: "The public catalogue is free on every plan.",
    };
  }

  if (!input.paidAccess) {
    const freeLimit = definition.freeLimit;
    const included = freeLimit !== null;
    const exhausted = included && freeLimit !== null && input.used >= freeLimit;
    return {
      ...base,
      available: true,
      included,
      limit: freeLimit,
      remaining: freeLimit === null ? null : Math.max(0, freeLimit - input.used),
      exhausted,
      allowed: included && !exhausted,
      upgradeRequired: true,
      reason: !included
        ? `${READ_ONLY_REASON} This feature is not part of the free allowance.`
        : exhausted
          ? `You have used ${input.used} of ${freeLimit} ${definition.unit ?? "allowed"}. Existing records stay readable.`
          : `Free allowance: ${freeLimit} ${definition.unit ?? "allowed"}.`,
    };
  }

  const row = input.row;
  const included = row?.enabled ?? false;
  const limit = row?.limitValue ?? null;

  if (!included) {
    return {
      ...base,
      available: true,
      included: false,
      limit: null,
      remaining: null,
      exhausted: false,
      allowed: false,
      upgradeRequired: true,
      reason: "Not included in your current plan.",
    };
  }

  if (definition.kind === "boolean") {
    return {
      ...base,
      available: true,
      included: true,
      limit: null,
      remaining: null,
      exhausted: false,
      allowed: true,
      upgradeRequired: false,
      reason: "Included in your plan.",
    };
  }

  const exhausted = limit !== null && input.used >= limit;
  const remaining = limit === null ? null : Math.max(0, limit - input.used);
  const limitText =
    limit === null ? "No limit on your plan" : `${input.used} of ${limit} used`;

  return {
    ...base,
    available: true,
    included: true,
    limit,
    remaining,
    exhausted,
    allowed: !exhausted,
    upgradeRequired: exhausted,
    reason: exhausted
      ? `${limitText}. You have reached this limit; existing records stay readable.`
      : `${limitText}.`,
  };
}

export function decisionFor(
  evaluation: EntitlementEvaluation,
  key: EntitlementKey,
): EntitlementDecision {
  const decision = evaluation.decisions.find((entry) => entry.key === key);
  if (!decision) {
    throw new Error(`Unknown entitlement key: ${key}`);
  }
  return decision;
}

export function canConsume(decision: EntitlementDecision, quantity = 1): boolean {
  if (!decision.allowed) return false;
  if (decision.limit === null) return true;
  return decision.used + quantity <= decision.limit;
}

/**
 * Returns the definition for a key, or throws when a plan references a feature
 * the catalogue does not know. Unknown keys must fail loudly: a silent typo in a
 * plan would otherwise become an unenforced limit.
 */
export function requireDefinition(key: string): EntitlementDefinition {
  const definition = entitlementDefinition(key);
  if (!definition) throw new Error(`Unknown entitlement key: ${key}`);
  return definition;
}
