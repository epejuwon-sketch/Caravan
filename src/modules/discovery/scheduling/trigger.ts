import "server-only";

import { timingSafeEqual } from "node:crypto";

import { AppError } from "@/lib/errors";

/**
 * The credential a platform scheduler presents to start a discovery pass.
 *
 * It is one environment value, so turning the scheduler on or revoking it is a
 * deployment change and not a database migration. An unset value means the
 * endpoint is off, never open: a scheduler route that answers without a
 * credential would let anyone spend the platform's retrieval budget.
 */
const MIN_SECRET_LENGTH = 32;

export function schedulerSecret(): string | null {
  const value = process.env.DISCOVERY_SCHEDULER_SECRET?.trim();
  return value && value.length >= MIN_SECRET_LENGTH ? value : null;
}

export function schedulerConfigured(): boolean {
  return schedulerSecret() !== null;
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * Refuses the request unless the scheduler's own credential is presented.
 * "Not configured" (503) stays distinct from "wrong secret" (401) so an
 * operator can tell a missing setting from a bad one.
 */
export function requireSchedulerCredential(request: Request): void {
  const expected = schedulerSecret();
  if (!expected) {
    throw new AppError("The discovery scheduler is not configured.", {
      code: "NOT_CONFIGURED",
    });
  }

  const header = request.headers.get("authorization");
  const match = header ? /^Bearer\s+(.+)$/i.exec(header.trim()) : null;
  const presented = match?.[1]?.trim() ?? "";
  if (!presented || !constantTimeEquals(presented, expected)) {
    throw new AppError("A valid scheduler credential is required.", {
      code: "UNAUTHORIZED",
    });
  }
}
