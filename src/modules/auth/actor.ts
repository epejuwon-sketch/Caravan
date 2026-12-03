import "server-only";

import { AppError } from "@/lib/errors";
import { createLogger } from "@/lib/logger";
import { getDatabase, type Database } from "@/modules/database/client";

import {
  SESSION_IDLE_MS,
  SESSION_TOUCH_INTERVAL_MS,
  isAccountUsable,
  isEmailVerified,
} from "./policy";
import { findSessionWithAccount, revokeSession, touchSession } from "./store";

const log = createLogger({ module: "auth.actor" });

/**
 * The only representation of "who is calling" that authorisation code accepts.
 * It is constructed server-side from a validated session row; nothing in a
 * request body, query string or header can produce one.
 */
export interface Actor {
  readonly userId: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly status: "active";
  readonly emailVerified: true;
  readonly sessionId: string;
  readonly sessionExpiresAt: Date;
}

/**
 * Validates a session row and returns an actor. Enforces revocation, absolute
 * expiry, idle expiry and account status on every call.
 */
export async function resolveActor(
  db: Database,
  sessionId: string,
  now: Date = new Date(),
): Promise<Actor | null> {
  const row = await findSessionWithAccount(db, sessionId);
  if (!row) return null;
  if (row.session.revokedAt !== null) return null;
  if (row.session.expiresAt <= now) return null;
  if (!isAccountUsable(row.account)) return null;
  if (!isEmailVerified(row.account)) return null;

  if (now.getTime() - row.session.lastUsedAt.getTime() > SESSION_IDLE_MS) {
    await revokeSession(db, row.session.id, "idle_timeout", now);
    return null;
  }

  if (now.getTime() - row.session.lastUsedAt.getTime() > SESSION_TOUCH_INTERVAL_MS) {
    await touchSession(db, row.session.id, now);
  }

  return {
    userId: row.account.userId,
    email: row.account.email,
    displayName: row.account.displayName,
    status: "active",
    emailVerified: true,
    sessionId: row.session.id,
    sessionExpiresAt: row.session.expiresAt,
  };
}

/**
 * Resolves the actor for the current request from the Auth.js session cookie.
 * Returns null when there is no valid session; it never trusts client input.
 */
export async function getActor(): Promise<Actor | null> {
  // Imported lazily: the Auth.js runtime pulls in `next/server`, which must not
  // load in unit or database tests that only exercise session resolution.
  const { getServerSession } = await import("./index");
  const session = await getServerSession();
  const sessionId = session?.sessionId;
  if (!sessionId) return null;

  try {
    return await resolveActor(getDatabase(), sessionId);
  } catch (error) {
    log.error("Actor resolution failed", { error });
    return null;
  }
}

/** For public routes that render differently for signed-in visitors. */
export async function getOptionalActor(): Promise<Actor | null> {
  return getActor();
}

/** Throws 401 unless a valid session exists. */
export async function requireActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) {
    throw new AppError("Sign in to continue.", { code: "UNAUTHORIZED" });
  }
  return actor;
}
