import type { OrganisationMemberRole, PlatformRole } from '@/server/db/schema/enums';

/**
 * Session contract. Authentication itself is delivered in milestone 2; until
 * then there is deliberately no implementation that returns an authenticated
 * session, and no code path may treat an absent session as authorised.
 */
export type AuthenticatedSession = {
  userId: string;
  platformRole: PlatformRole;
  memberships: readonly {
    organisationId: string;
    role: OrganisationMemberRole;
    status: 'invited' | 'active' | 'suspended' | 'removed';
  }[];
  issuedAt: Date;
  expiresAt: Date;
};

export type SessionReader = {
  read(): Promise<AuthenticatedSession | null>;
};

export const SESSION_COOKIE_NAME = '__caravan_session';
