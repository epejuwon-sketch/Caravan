import "server-only";

import { AppError } from "@/lib/errors";
import type { Database } from "@/modules/database/client";

import type { GeminiConfiguration } from "./gemini/config";
import { usageWindow } from "./repository";

/**
 * Spend and request ceilings, measured from stored invocation rows.
 *
 * The window is rolling and derived from the database rather than from process
 * memory, so restarting the process does not reset the day's usage and two
 * instances cannot each spend the full daily allowance.
 */

export const BUDGET_WINDOW_HOURS = 24;

export interface BudgetState {
  readonly windowHours: number;
  readonly requests: number;
  readonly maxRequests: number;
  readonly remainingRequests: number;
  /** Null when no request in the window could be priced. */
  readonly spentMicros: number | null;
  /** Null when the spend cap is disabled. */
  readonly maxSpendMicros: number | null;
  readonly remainingMicros: number | null;
  readonly unpricedRequests: number;
  readonly exhausted: boolean;
  readonly reason: string | null;
}

export async function readBudget(
  db: Database,
  configuration: GeminiConfiguration,
): Promise<BudgetState> {
  const usage = await usageWindow(db, BUDGET_WINDOW_HOURS);
  const maxSpendMicros =
    configuration.maxDailySpendUsd > 0
      ? Math.round(configuration.maxDailySpendUsd * 1_000_000)
      : null;
  const spentMicros = usage.estimatedCostMicros;
  const remainingRequests = Math.max(0, configuration.maxRequestsPerDay - usage.requests);
  const remainingMicros =
    maxSpendMicros === null ? null : Math.max(0, maxSpendMicros - (spentMicros ?? 0));

  let reason: string | null = null;
  if (remainingRequests === 0) {
    reason = `The daily request ceiling of ${configuration.maxRequestsPerDay} is used.`;
  } else if (remainingMicros === 0) {
    reason = `The daily spend ceiling of $${configuration.maxDailySpendUsd.toFixed(2)} is used.`;
  }

  return {
    windowHours: BUDGET_WINDOW_HOURS,
    requests: usage.requests,
    maxRequests: configuration.maxRequestsPerDay,
    remainingRequests,
    spentMicros,
    maxSpendMicros,
    remainingMicros,
    unpricedRequests: usage.unpricedRequests,
    exhausted: reason !== null,
    reason,
  };
}

/** Throws before a provider call when the day's allowance is gone. */
export async function assertBudget(
  db: Database,
  configuration: GeminiConfiguration,
): Promise<BudgetState> {
  const budget = await readBudget(db, configuration);
  if (budget.exhausted) {
    throw new AppError(budget.reason ?? "The AI usage budget is exhausted.", {
      code: "RATE_LIMITED",
    });
  }
  return budget;
}

/**
 * A ceiling for one run. The evaluation harness and any future batch caller use
 * it so a loop cannot spend more than the run was granted, whatever happens to
 * the individual calls.
 */
export function createRunBudget(maxCalls: number) {
  let used = 0;
  return {
    get used() {
      return used;
    },
    get remaining() {
      return Math.max(0, maxCalls - used);
    },
    take(): void {
      if (used >= maxCalls) {
        throw new AppError(`This run is limited to ${maxCalls} AI calls.`, {
          code: "RATE_LIMITED",
        });
      }
      used += 1;
    },
  };
}
