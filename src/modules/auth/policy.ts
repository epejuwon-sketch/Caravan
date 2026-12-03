import "server-only";

import type { UserStatus } from "@/modules/database/schema";

/**
 * Authentication policy constants and account-status rules.
 *
 * The session cookie is a signed JWT (Auth.js requirement for the credentials
 * provider), but every private operation re-validates the `auth_sessions` row,
 * so revocation, absolute expiry and idle expiry are server-enforced.
 */

export const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_IDLE_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export const TOKEN_TTL_MS = {
  email_verification: 24 * 60 * 60 * 1000,
  password_reset: 60 * 60 * 1000,
} as const;

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;

export interface AccountState {
  readonly status: UserStatus;
  readonly deletedAt: Date | null;
  readonly emailVerifiedAt: Date | null;
}

/** A suspended, deactivated or deleted account can never authenticate. */
export function isAccountUsable(account: AccountState): boolean {
  return account.status === "active" && account.deletedAt === null;
}

/**
 * Email verification is required before login. Unverified accounts exist and
 * can verify, but cannot start a session.
 */
export function isEmailVerified(account: AccountState): boolean {
  return account.emailVerifiedAt !== null;
}
