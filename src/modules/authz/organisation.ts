import "server-only";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  changeMembershipRole,
  findActiveMembership,
  findMembershipForManagement,
  listMemberships,
  revokeMembership,
} from "@/modules/database/repositories/memberships";
import {
  archiveOrganisation as archiveOrganisationRow,
  findOrganisationById,
  listOrganisationsForUser,
} from "@/modules/database/repositories/organisations";
import { withTransaction } from "@/modules/database/transactions";
import type { OrganisationMembership } from "@/modules/database/schema";

import {
  canGrantRole,
  hasOrganisationPermission,
  type OrganisationPermission,
  type OrganisationRole,
} from "./permissions";

/**
 * Organisation authorisation.
 *
 * Every function takes an `Actor` that was derived from a server-side session.
 * An organisation id on its own grants nothing: the actor must hold an active
 * membership row with a role that carries the permission.
 */

export interface OrganisationAccess {
  readonly organisationId: string;
  readonly role: OrganisationRole;
  readonly membershipId: string;
}

export async function requireOrganisationPermission(
  db: Database,
  actor: Actor,
  organisationId: string,
  permission: OrganisationPermission,
): Promise<OrganisationAccess> {
  const membership = await findActiveMembership(db, actor, organisationId, actor.userId);
  if (!membership) {
    // Same response whether the organisation does not exist or the actor is
    // not a member, so ids cannot be probed.
    throw new AppError("Organisation not found.", { code: "NOT_FOUND" });
  }
  if (!hasOrganisationPermission(membership.role, permission)) {
    throw new AppError("You do not have permission to do that.", { code: "FORBIDDEN" });
  }
  return {
    organisationId,
    role: membership.role,
    membershipId: membership.id,
  };
}

export async function requireOrganisationView(
  db: Database,
  actor: Actor,
  organisationId: string,
): Promise<OrganisationAccess> {
  return requireOrganisationPermission(db, actor, organisationId, "organisation:view");
}

export interface OrganisationSummary {
  readonly id: string;
  readonly legalName: string;
  readonly displayName: string | null;
  readonly status: string;
  readonly role: OrganisationRole;
}

export async function listAccessibleOrganisations(
  db: Database,
  actor: Actor,
): Promise<OrganisationSummary[]> {
  const organisations = await listOrganisationsForUser(db, actor, actor.userId);
  const summaries: OrganisationSummary[] = [];
  for (const organisation of organisations) {
    const membership = await findActiveMembership(
      db,
      actor,
      organisation.id,
      actor.userId,
    );
    if (!membership) continue;
    summaries.push({
      id: organisation.id,
      legalName: organisation.legalName,
      displayName: organisation.displayName,
      status: organisation.status,
      role: membership.role,
    });
  }
  return summaries;
}

export interface MemberSummary {
  readonly membershipId: string;
  readonly userId: string | null;
  readonly invitedEmail: string | null;
  readonly role: OrganisationRole;
  readonly status: string;
}

export async function listOrganisationMembers(
  db: Database,
  actor: Actor,
  organisationId: string,
): Promise<MemberSummary[]> {
  await requireOrganisationPermission(db, actor, organisationId, "organisation:view");
  const rows = await listMemberships(db, actor, organisationId);
  return rows.map((row) => ({
    membershipId: row.id,
    userId: row.userId,
    invitedEmail: row.invitedEmail,
    role: row.role,
    status: row.status,
  }));
}

async function countActiveOwners(
  db: Database,
  actor: Actor,
  organisationId: string,
): Promise<number> {
  const rows = await listMemberships(db, actor, organisationId);
  return rows.filter((row) => row.status === "active" && row.role === "owner").length;
}

async function findMembershipByUser(
  db: Database,
  actor: Actor,
  organisationId: string,
  userId: string,
): Promise<OrganisationMembership> {
  const membership = await findMembershipForManagement(db, actor, organisationId, userId);
  if (!membership) throw new AppError("Member not found.", { code: "NOT_FOUND" });
  return membership;
}

/** Changes a member's role. Ownership cannot be granted here. */
export async function changeMemberRole(
  db: Database,
  actor: Actor,
  input: { organisationId: string; targetUserId: string; role: OrganisationRole },
): Promise<MemberSummary> {
  const access = await requireOrganisationPermission(
    db,
    actor,
    input.organisationId,
    "organisation:manage_members",
  );

  if (!canGrantRole(access.role, input.role)) {
    throw new AppError("You cannot grant that role.", { code: "FORBIDDEN" });
  }
  if (input.targetUserId === actor.userId) {
    throw new AppError("You cannot change your own role.", { code: "FORBIDDEN" });
  }

  const membership = await findMembershipByUser(
    db,
    actor,
    input.organisationId,
    input.targetUserId,
  );
  if (membership.role === "owner") {
    throw new AppError("Ownership is transferred, not changed.", { code: "FORBIDDEN" });
  }

  const updated = await changeMembershipRole(db, actor, membership.id, input.role);
  await recordAuditEvent(db, {
    eventType: "organisation.role_changed",
    entityType: "organisation",
    entityId: input.organisationId,
    organisationId: input.organisationId,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { targetUserId: input.targetUserId, from: membership.role, to: input.role },
  });

  return {
    membershipId: updated.id,
    userId: updated.userId,
    invitedEmail: updated.invitedEmail,
    role: updated.role,
    status: updated.status,
  };
}

/** Revokes a membership. The last owner cannot be removed. */
export async function removeMember(
  db: Database,
  actor: Actor,
  input: { organisationId: string; targetUserId: string },
): Promise<void> {
  const access = await requireOrganisationPermission(
    db,
    actor,
    input.organisationId,
    "organisation:manage_members",
  );

  const membership = await findMembershipByUser(
    db,
    actor,
    input.organisationId,
    input.targetUserId,
  );
  if (membership.role === "owner") {
    const owners = await countActiveOwners(db, actor, input.organisationId);
    if (owners <= 1) {
      throw new AppError("Transfer ownership before removing the last owner.", {
        code: "CONFLICT",
      });
    }
    if (access.role !== "owner") {
      throw new AppError("Only an owner can remove an owner.", { code: "FORBIDDEN" });
    }
  }

  await revokeMembership(db, actor, membership.id);
  await recordAuditEvent(db, {
    eventType: "organisation.member_removed",
    entityType: "organisation",
    entityId: input.organisationId,
    organisationId: input.organisationId,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { targetUserId: input.targetUserId, role: membership.role },
  });
}

/** Transfers ownership atomically; the previous owner becomes an administrator. */
export async function transferOwnership(
  db: Database,
  actor: Actor,
  input: { organisationId: string; newOwnerUserId: string },
): Promise<void> {
  const access = await requireOrganisationPermission(
    db,
    actor,
    input.organisationId,
    "organisation:transfer_ownership",
  );

  if (input.newOwnerUserId === actor.userId) {
    throw new AppError("You already own this organisation.", { code: "CONFLICT" });
  }

  const target = await findMembershipByUser(
    db,
    actor,
    input.organisationId,
    input.newOwnerUserId,
  );

  await withTransaction(db, async (tx) => {
    // Demote first: a partial unique index allows exactly one active owner.
    await changeMembershipRole(tx, actor, access.membershipId, "administrator");
    await changeMembershipRole(tx, actor, target.id, "owner");
  });

  await recordAuditEvent(db, {
    eventType: "organisation.ownership_transferred",
    entityType: "organisation",
    entityId: input.organisationId,
    organisationId: input.organisationId,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: {
      newOwnerUserId: input.newOwnerUserId,
      previousOwnerRole: "administrator",
    },
  });
}

export async function archiveOrganisationForActor(
  db: Database,
  actor: Actor,
  organisationId: string,
): Promise<void> {
  await requireOrganisationPermission(db, actor, organisationId, "organisation:archive");
  const organisation = await findOrganisationById(db, actor, organisationId);
  if (!organisation) throw new AppError("Organisation not found.", { code: "NOT_FOUND" });

  await archiveOrganisationRow(db, actor, organisationId);
  await recordAuditEvent(db, {
    eventType: "organisation.archived",
    entityType: "organisation",
    entityId: organisationId,
    organisationId,
    actorType: "user",
    actorUserId: actor.userId,
  });
}
