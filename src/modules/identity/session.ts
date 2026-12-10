import type { Actor } from './permissions';
import type { PlatformRole, UserStatus } from '@/server/db/schema/enums';

/**
 * Session contract. Authentication is implemented in `session-service.ts` on top
 * of opaque tokens hashed in PostgreSQL; nothing here is a cryptographic
 * protocol invented for this project.
 */
export type AuthenticatedSession = {
  userId: string;
  platformRole: PlatformRole;
  memberships: readonly {
    organisationId: string;
    role: 'owner' | 'admin' | 'reviewer' | 'member';
    status: 'invited' | 'active' | 'suspended' | 'removed';
  }[];
  issuedAt: Date;
  expiresAt: Date;
};

export type SessionReader = {
  read(): Promise<AuthenticatedSession | null>;
};

export { SESSION_COOKIE_NAME } from './constants';

export type SessionPolicy = {
  idleTimeoutMs: number;
  absoluteTimeoutMs: number;
  /** How often the sliding expiry is rewritten while a session is in use. */
  renewAfterMs: number;
};

const MINUTE = 60_000;

function readPositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function getSessionPolicy(
  env: Record<string, string | undefined> = process.env,
): SessionPolicy {
  const idleMinutes = readPositiveInt(env.SESSION_IDLE_TIMEOUT_MINUTES, 7 * 24 * 60);
  const absoluteHours = readPositiveInt(env.SESSION_ABSOLUTE_TIMEOUT_HOURS, 30 * 24);
  const idleTimeoutMs = idleMinutes * MINUTE;
  const absoluteTimeoutMs = Math.max(absoluteHours * 60 * MINUTE, idleTimeoutMs);

  return {
    idleTimeoutMs,
    absoluteTimeoutMs,
    renewAfterMs: Math.min(5 * MINUTE, Math.floor(idleTimeoutMs / 4)),
  };
}

export type SessionUser = {
  id: string;
  email: string;
  displayName: string;
  platformRole: PlatformRole;
  status: UserStatus;
  emailVerifiedAt: Date | null;
  createdAt: Date;
};

export type SessionRecord = {
  id: string;
  createdAt: Date;
  lastUsedAt: Date;
  expiresAt: Date;
  absoluteExpiresAt: Date;
};

export type SessionContext = {
  session: SessionRecord;
  user: SessionUser;
  actor: Actor;
};

export const SESSION_EXPIRED_MESSAGE = 'Your session has ended. Sign in again to continue.';
