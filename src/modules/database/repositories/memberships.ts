import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import { denyPrivate, isSystemContext, type AccessContext } from "@/modules/auth/access";
import {
  hasOrganisationPermission,
  type OrganisationPermission,
} from "@/modules/authz/permissions";

import type { Database } from "../client";
import {
  organisationMemberships,
  organisations,
  type MembershipRole,
  type MembershipStatus,
  type OrganisationMembership,
} from "../schema";

/**
 * Membership repository and the organisation guard used by every other
 * repository that stores organisation-scoped rows.
 *
 * An organisation id on its own grants nothing: the caller must present an
 * access context that is either a member with the required permission or an
 * explicit internal system context. A record that exists but is not reachable
 * is reported as missing, so ids cannot be probed.
 */

export interface AddMembershipInput {
  readonly organisationId: string;
  readonly userId?: string | null;
  readonly invitedEmail?: string | null;
  readonly role: MembershipRole;
  readonly status?: MembershipStatus;
  readonly invitedByUserId?: string | null;
}

/**
 * Asserts that the context may act on the organisation with `permission`.
 * Returns the membership for a user actor and `null` for an internal context.
 */
export async function requireOrganisationPermission(
  db: Database,
  context: AccessContext,
  organisationId: string,
  permission: OrganisationPermission,
): Promise<OrganisationMembership | null> {
  if (isSystemContext(context)) {
    const [organisation] = await db
      .select({ id: organisations.id })
      .from(organisations)
      .where(eq(organisations.id, organisationId))
      .limit(1);
    if (!organisation) denyPrivate();
    return null;
  }

  const [membership] = await db
    .select()
    .from(organisationMemberships)
    .where(
      and(
        eq(organisationMemberships.organisationId, organisationId),
        eq(organisationMemberships.userId, context.userId),
        eq(organisationMemberships.status, "active"),
      ),
    )
    .limit(1);

  if (!membership) denyPrivate();
  if (!hasOrganisationPermission(membership.role, permission)) denyPrivate();
  return membership;
}

export async function addMembership(
  db: Database,
  context: AccessContext,
  input: AddMembershipInput,
): Promise<OrganisationMembership> {
  await requireOrganisationPermission(
    db,
    context,
    input.organisationId,
    "organisation:manage_members",
  );

  const status = input.status ?? (input.userId ? "active" : "invited");
  const now = new Date();
  const [row] = await db
    .insert(organisationMemberships)
    .values({
      organisationId: input.organisationId,
      userId: input.userId ?? null,
      invitedEmail: input.invitedEmail ?? null,
      role: input.role,
      status,
      invitedByUserId: input.invitedByUserId ?? null,
      invitedAt: status === "invited" ? now : null,
      joinedAt: status === "active" ? now : null,
    })
    .returning();

  if (!row)
    throw new AppError("Membership insert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function listMemberships(
  db: Database,
  context: AccessContext,
  organisationId: string,
): Promise<OrganisationMembership[]> {
  await requireOrganisationPermission(db, context, organisationId, "organisation:view");
  return db
    .select()
    .from(organisationMemberships)
    .where(eq(organisationMemberships.organisationId, organisationId))
    .orderBy(asc(organisationMemberships.createdAt));
}

/**
 * Authorisation primitive: returns the caller's own active membership, or any
 * membership for an internal context. A user asking about someone else gets
 * `undefined` rather than another member's row.
 */
export async function findActiveMembership(
  db: Database,
  context: AccessContext,
  organisationId: string,
  userId: string,
): Promise<OrganisationMembership | undefined> {
  if (!isSystemContext(context) && context.userId !== userId) return undefined;

  const [row] = await db
    .select()
    .from(organisationMemberships)
    .where(
      and(
        eq(organisationMemberships.organisationId, organisationId),
        eq(organisationMemberships.userId, userId),
        eq(organisationMemberships.status, "active"),
      ),
    )
    .limit(1);
  return row;
}

/**
 * Reads another member's row on behalf of a caller who holds
 * `organisation:manage_members`. The permission check happens first, so this
 * is not a way to enumerate members without authority.
 */
export async function findMembershipForManagement(
  db: Database,
  context: AccessContext,
  organisationId: string,
  userId: string,
): Promise<OrganisationMembership | undefined> {
  await requireOrganisationPermission(
    db,
    context,
    organisationId,
    "organisation:manage_members",
  );

  const [row] = await db
    .select()
    .from(organisationMemberships)
    .where(
      and(
        eq(organisationMemberships.organisationId, organisationId),
        eq(organisationMemberships.userId, userId),
        eq(organisationMemberships.status, "active"),
      ),
    )
    .limit(1);
  return row;
}

async function loadMembership(
  db: Database,
  membershipId: string,
): Promise<OrganisationMembership> {
  const [row] = await db
    .select()
    .from(organisationMemberships)
    .where(eq(organisationMemberships.id, membershipId))
    .limit(1);
  if (!row) denyPrivate();
  return row;
}

export async function changeMembershipRole(
  db: Database,
  context: AccessContext,
  membershipId: string,
  role: MembershipRole,
): Promise<OrganisationMembership> {
  const current = await loadMembership(db, membershipId);
  await requireOrganisationPermission(
    db,
    context,
    current.organisationId,
    "organisation:manage_members",
  );

  const [row] = await db
    .update(organisationMemberships)
    .set({ role })
    .where(eq(organisationMemberships.id, membershipId))
    .returning();

  if (!row) throw new AppError("Membership not found.", { code: "NOT_FOUND" });
  return row;
}

export async function revokeMembership(
  db: Database,
  context: AccessContext,
  membershipId: string,
): Promise<OrganisationMembership> {
  const current = await loadMembership(db, membershipId);
  await requireOrganisationPermission(
    db,
    context,
    current.organisationId,
    "organisation:manage_members",
  );

  const [row] = await db
    .update(organisationMemberships)
    .set({ status: "revoked" })
    .where(eq(organisationMemberships.id, membershipId))
    .returning();

  if (!row) throw new AppError("Membership not found.", { code: "NOT_FOUND" });
  return row;
}
