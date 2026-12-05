import "server-only";

import { timingSafeEqual } from "node:crypto";

import { AppError } from "@/lib/errors";

/**
 * ULTRON is an optional command centre that reads CARAVAN's published
 * catalogue. It authenticates with a service credential, never a user account,
 * and it is only ever granted `opportunities.read`.
 *
 * The credential is a single environment value so that revoking access is a
 * deployment change rather than a database migration. An unset value means the
 * integration is off, not open.
 */
export const ULTRON_SCOPE = "opportunities.read" as const;

export interface UltronCredential {
  readonly credentialId: string;
  readonly scope: typeof ULTRON_SCOPE;
}

function configuredToken(): string | null {
  const value = process.env.ULTRON_SERVICE_TOKEN?.trim();
  return value && value.length >= 32 ? value : null;
}

function presentedToken(request: Request): string | null {
  const header = request.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() ?? null;
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function ultronIntegrationState(): "configured" | "not_configured" {
  return configuredToken() ? "configured" : "not_configured";
}

/**
 * Refuses the request unless a valid service credential is presented.
 *
 * A 503 for an unset credential keeps "not switched on" distinct from "wrong
 * secret" for an operator without telling a caller which secret would work.
 */
export function requireUltronCredential(request: Request): UltronCredential {
  const expected = configuredToken();
  if (!expected) {
    throw new AppError("The ULTRON integration is not configured.", {
      code: "NOT_CONFIGURED",
    });
  }

  const presented = presentedToken(request);
  if (!presented || !constantTimeEquals(presented, expected)) {
    throw new AppError("A valid service credential is required.", {
      code: "UNAUTHORIZED",
    });
  }

  return { credentialId: "ultron-command-centre", scope: ULTRON_SCOPE };
}
