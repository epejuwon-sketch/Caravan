import "server-only";

import { AppError } from "@/lib/errors";

import type { Actor } from "./actor";

/**
 * The only two ways private data may be read.
 *
 * - `Actor` — derived from a validated server-side session by `getActor()`.
 * - `SystemContext` — an explicit, named internal execution context for the
 *   narrow cases where no user is present (credential lookup during sign-in,
 *   token consumption, scheduled maintenance).
 *
 * Repositories accept this union and refuse to return private rows for any
 * other shape. A request body, query string or header can never produce one,
 * so a client cannot pass an actor identity into a repository call.
 */

export type SystemPurpose =
  | "authentication"
  | "account_lifecycle"
  | "authorisation"
  | "background_job"
  | "admin_console"
  /**
   * Automated discovery. The narrowest internal context in the system: it may
   * create drafts, propose sources and record unaccepted claims, and it is
   * refused by acceptance, verification, publication and provider management.
   */
  | "discovery";

/**
 * Runtime brand for internal contexts. A symbol is not representable in JSON,
 * so an object assembled from a request body can never satisfy it even if it
 * copies `kind` and `purpose`.
 */
const INTERNAL = Symbol.for("caravan.system-context");

export interface SystemContext {
  readonly kind: "system";
  readonly purpose: SystemPurpose;
  readonly [INTERNAL]: true;
}

export type AccessContext = Actor | SystemContext;

const NOT_FOUND = "Not found.";

export function isSystemContext(context: AccessContext): context is SystemContext {
  const candidate = context as Partial<SystemContext> & { readonly kind?: unknown };
  return candidate.kind === "system" && candidate[INTERNAL] === true;
}

/**
 * Builds an internal context. Callers must pass a purpose from the closed list
 * above; there is no "unknown" or client-settable variant.
 */
export function systemContext(purpose: SystemPurpose): SystemContext {
  return { kind: "system", purpose, [INTERNAL]: true };
}

/** The actor's own id, or null when the context is an internal one. */
export function actorIdOf(context: AccessContext): string | null {
  return isSystemContext(context) ? null : context.userId;
}

/** A private record that exists but belongs to someone else is reported as missing. */
export function denyPrivate(): never {
  throw new AppError(NOT_FOUND, { code: "NOT_FOUND" });
}

/**
 * Requires the context to be the given user. Internal contexts pass: their
 * purpose is the explicit authorisation, and they are constructed server-side.
 */
export function requireOwnUserId(context: AccessContext, userId: string): void {
  if (isSystemContext(context)) return;
  if (context.userId !== userId) denyPrivate();
}

/** Requires a real user, rejecting internal contexts for member-only actions. */
export function requireActorContext(context: AccessContext): Actor {
  if (isSystemContext(context)) denyPrivate();
  return context;
}

/**
 * Requires an internal context with one of the listed purposes. Used by data
 * that no user may read through a request, such as credential lookups and
 * audit trails.
 */
export function requireSystemContext(
  context: AccessContext,
  allowed: readonly SystemPurpose[],
): SystemContext {
  if (!isSystemContext(context)) denyPrivate();
  if (!allowed.includes(context.purpose)) denyPrivate();
  return context;
}
