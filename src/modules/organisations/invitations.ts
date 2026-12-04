import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { and, desc, eq, isNull, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { requireOrganisationPermission } from "@/modules/authz/organisation";
import { canGrantRole, isOrganisationRole } from "@/modules/authz/permissions";
import { getEnv } from "@/modules/config/env";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  organisationInvitations,
  organisationMemberships,
  organisations,
  users,
  type MembershipRole,
  type OrganisationInvitation,
} from "@/modules/database/schema";

/**
 * Organisation invitations.
 *
 * The token is generated with a CSPRNG, shown once to the inviter, and stored
 * only as a SHA-256 hash. Acceptance requires the signed-in account's email to
 * match the invitation, so a forwarded link cannot be used by someone else.
 *
 * Delivery: no transactional email transport is implemented in this build. The
 * service reports `delivery: "not_sent"` and the caller must copy the link to
 * the invitee. It never claims an email was sent.
 */

const TOKEN_PREFIX = "crv_inv_";
const DEFAULT_TTL_DAYS = 7;
const MAX_TTL_DAYS = 30;

export type InvitationDelivery =
  | {
      readonly status: "not_sent";
      readonly reason: "email_not_configured" | "email_transport_not_implemented";
    }
  | { readonly status: "sent" };

export interface InvitationView {
  readonly id: string;
  readonly organisationId: string;
  readonly email: string;
  readonly role: MembershipRole;
  readonly expiresAt: string;
  readonly acceptedAt: string | null;
  readonly revokedAt: string | null;
  readonly createdAt: string;
  readonly status: "pending" | "accepted" | "revoked" | "expired";
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function generateToken(): string {
  return `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

function assertEmailShape(email: string): void {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 320) {
    throw new AppError("Enter a valid email address.", { code: "BAD_REQUEST" });
  }
}

function invitationStatus(
  invitation: OrganisationInvitation,
  now: Date,
): InvitationView["status"] {
  if (invitation.acceptedAt) return "accepted";
  if (invitation.revokedAt) return "revoked";
  if (invitation.expiresAt.getTime() <= now.getTime()) return "expired";
  return "pending";
}

function toView(invitation: OrganisationInvitation, now = new Date()): InvitationView {
  return {
    id: invitation.id,
    organisationId: invitation.organisationId,
    email: invitation.email,
    role: invitation.role,
    expiresAt: invitation.expiresAt.toISOString(),
    acceptedAt: invitation.acceptedAt?.toISOString() ?? null,
    revokedAt: invitation.revokedAt?.toISOString() ?? null,
    createdAt: invitation.createdAt.toISOString(),
    status: invitationStatus(invitation, now),
  };
}

function deliveryState(): InvitationDelivery {
  const provider = getEnv("EMAIL_PROVIDER") ?? "none";
  // Even when a provider is named, no send implementation exists yet, so the
  // honest answer is that nothing was sent.
  return provider === "none"
    ? { status: "not_sent", reason: "email_not_configured" }
    : { status: "not_sent", reason: "email_transport_not_implemented" };
}

export interface CreateInvitationInput {
  readonly organisationId: string;
  readonly email: string;
  readonly role: MembershipRole;
  readonly expiresInDays?: number | undefined;
}

export interface CreatedInvitation {
  readonly invitation: InvitationView;
  /** Shown once. Only the hash is stored, so it cannot be recovered later. */
  readonly token: string;
  readonly acceptPath: string;
  readonly delivery: InvitationDelivery;
}

async function loadOrganisation(db: Database, organisationId: string) {
  const [organisation] = await db
    .select()
    .from(organisations)
    .where(eq(organisations.id, organisationId))
    .limit(1);
  if (!organisation) throw new AppError("Organisation not found.", { code: "NOT_FOUND" });
  return organisation;
}

export async function createInvitation(
  db: Database,
  actor: Actor,
  input: CreateInvitationInput,
): Promise<CreatedInvitation> {
  const access = await requireOrganisationPermission(
    db,
    actor,
    input.organisationId,
    "organisation:manage_members",
  );
  const email = normaliseEmail(input.email);
  assertEmailShape(email);

  if (!isOrganisationRole(input.role)) {
    throw new AppError("Choose a valid role.", { code: "BAD_REQUEST" });
  }
  if (input.role === "owner") {
    throw new AppError("Ownership is transferred, not invited.", { code: "FORBIDDEN" });
  }
  if (!canGrantRole(access.role, input.role)) {
    throw new AppError("You cannot grant that role.", { code: "FORBIDDEN" });
  }
  if (email === actor.email.toLowerCase()) {
    throw new AppError("You are already a member of this organisation.", {
      code: "CONFLICT",
    });
  }

  const organisation = await loadOrganisation(db, input.organisationId);
  if (organisation.status === "archived") {
    throw new AppError("This organisation is archived.", { code: "CONFLICT" });
  }

  const [existingMember] = await db
    .select({ id: organisationMemberships.id, status: organisationMemberships.status })
    .from(organisationMemberships)
    .innerJoin(users, eq(users.id, organisationMemberships.userId))
    .where(
      and(
        eq(organisationMemberships.organisationId, input.organisationId),
        sql`lower(${users.email}) = ${email}`,
      ),
    )
    .limit(1);
  if (existingMember?.status === "active") {
    throw new AppError("That person is already a member.", { code: "CONFLICT" });
  }

  const days = Math.min(
    Math.max(input.expiresInDays ?? DEFAULT_TTL_DAYS, 1),
    MAX_TTL_DAYS,
  );
  const token = generateToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);

  const invitation = await db.transaction(async (tx) => {
    // A pending invitation for the same address is superseded, so there is only
    // ever one usable link per person per organisation.
    await tx
      .update(organisationInvitations)
      .set({ revokedAt: now, updatedAt: now })
      .where(
        and(
          eq(organisationInvitations.organisationId, input.organisationId),
          sql`lower(${organisationInvitations.email}) = ${email}`,
          isNull(organisationInvitations.acceptedAt),
          isNull(organisationInvitations.revokedAt),
        ),
      );

    const [row] = await tx
      .insert(organisationInvitations)
      .values({
        organisationId: input.organisationId,
        email,
        role: input.role,
        tokenHash: hashToken(token),
        invitedByUserId: actor.userId,
        expiresAt,
      })
      .returning();
    if (!row)
      throw new AppError("Invitation insert returned no row.", { code: "INTERNAL" });

    await recordAuditEvent(tx, {
      eventType: "organisation.invitation_created",
      entityType: "organisation",
      entityId: input.organisationId,
      organisationId: input.organisationId,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: {
        invitationId: row.id,
        role: input.role,
        expiresAt: expiresAt.toISOString(),
      },
    });
    return row;
  });

  return {
    invitation: toView(invitation),
    token,
    acceptPath: `/invitations/${token}`,
    delivery: deliveryState(),
  };
}

export async function listInvitations(
  db: Database,
  actor: Actor,
  organisationId: string,
): Promise<InvitationView[]> {
  await requireOrganisationPermission(
    db,
    actor,
    organisationId,
    "organisation:manage_members",
  );
  const rows = await db
    .select()
    .from(organisationInvitations)
    .where(eq(organisationInvitations.organisationId, organisationId))
    .orderBy(desc(organisationInvitations.createdAt));
  const now = new Date();
  return rows.map((row) => toView(row, now));
}

async function loadInvitationForManagement(
  db: Database,
  actor: Actor,
  invitationId: string,
): Promise<OrganisationInvitation> {
  const [invitation] = await db
    .select()
    .from(organisationInvitations)
    .where(eq(organisationInvitations.id, invitationId))
    .limit(1);
  if (!invitation) throw new AppError("Invitation not found.", { code: "NOT_FOUND" });
  await requireOrganisationPermission(
    db,
    actor,
    invitation.organisationId,
    "organisation:manage_members",
  );
  return invitation;
}

export async function revokeInvitation(
  db: Database,
  actor: Actor,
  invitationId: string,
): Promise<InvitationView> {
  const invitation = await loadInvitationForManagement(db, actor, invitationId);
  if (invitation.acceptedAt) {
    throw new AppError("An accepted invitation cannot be revoked.", {
      code: "CONFLICT",
    });
  }
  if (invitation.revokedAt) return toView(invitation);

  const now = new Date();
  const [row] = await db
    .update(organisationInvitations)
    .set({ revokedAt: now, updatedAt: now })
    .where(eq(organisationInvitations.id, invitation.id))
    .returning();
  if (!row) throw new AppError("Invitation not found.", { code: "NOT_FOUND" });

  await recordAuditEvent(db, {
    eventType: "organisation.invitation_revoked",
    entityType: "organisation",
    entityId: invitation.organisationId,
    organisationId: invitation.organisationId,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { invitationId: invitation.id },
  });
  return toView(row);
}

export interface ResentInvitation {
  readonly invitation: InvitationView;
  readonly token: string;
  readonly acceptPath: string;
  readonly delivery: InvitationDelivery;
}

/** Issues a fresh token for a pending or expired invitation. */
export async function resendInvitation(
  db: Database,
  actor: Actor,
  invitationId: string,
  expiresInDays = DEFAULT_TTL_DAYS,
): Promise<ResentInvitation> {
  const invitation = await loadInvitationForManagement(db, actor, invitationId);
  if (invitation.acceptedAt) {
    throw new AppError("That invitation was already accepted.", { code: "CONFLICT" });
  }
  if (invitation.revokedAt) {
    throw new AppError("That invitation was revoked. Create a new one.", {
      code: "CONFLICT",
    });
  }

  const token = generateToken();
  const days = Math.min(Math.max(expiresInDays, 1), MAX_TTL_DAYS);
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);

  const row = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(organisationInvitations)
      .set({ tokenHash: hashToken(token), expiresAt, updatedAt: new Date() })
      .where(eq(organisationInvitations.id, invitation.id))
      .returning();
    if (!updated) throw new AppError("Invitation not found.", { code: "NOT_FOUND" });
    await recordAuditEvent(tx, {
      eventType: "organisation.invitation_resent",
      entityType: "organisation",
      entityId: invitation.organisationId,
      organisationId: invitation.organisationId,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: { invitationId: invitation.id, expiresAt: expiresAt.toISOString() },
    });
    return updated;
  });

  return {
    invitation: toView(row),
    token,
    acceptPath: `/invitations/${token}`,
    delivery: deliveryState(),
  };
}

export interface AcceptedInvitation {
  readonly organisationId: string;
  readonly role: MembershipRole;
}

/**
 * Accepts an invitation for the signed-in account.
 *
 * A token for another email is reported as not found, so an attacker who
 * obtains a link learns nothing about the organisation.
 */
export async function acceptInvitation(
  db: Database,
  actor: Actor,
  token: string,
): Promise<AcceptedInvitation> {
  if (!token.startsWith(TOKEN_PREFIX) || token.length < TOKEN_PREFIX.length + 20) {
    throw new AppError("That invitation link is not valid.", { code: "NOT_FOUND" });
  }
  const tokenHash = hashToken(token);

  const [invitation] = await db
    .select()
    .from(organisationInvitations)
    .where(eq(organisationInvitations.tokenHash, tokenHash))
    .limit(1);
  if (!invitation) {
    throw new AppError("That invitation link is not valid.", { code: "NOT_FOUND" });
  }
  if (invitation.acceptedAt) {
    throw new AppError("That invitation has already been used.", { code: "CONFLICT" });
  }
  if (invitation.revokedAt) {
    throw new AppError("That invitation has been revoked.", { code: "CONFLICT" });
  }
  if (invitation.expiresAt.getTime() <= Date.now()) {
    throw new AppError("That invitation has expired. Ask for a new one.", {
      code: "CONFLICT",
    });
  }
  if (normaliseEmail(actor.email) !== normaliseEmail(invitation.email)) {
    // Same response as a missing token: no information leak.
    throw new AppError("That invitation link is not valid.", { code: "NOT_FOUND" });
  }

  const organisation = await loadOrganisation(db, invitation.organisationId);
  if (organisation.status === "archived") {
    throw new AppError("This organisation is archived.", { code: "CONFLICT" });
  }

  const [existing] = await db
    .select()
    .from(organisationMemberships)
    .where(
      and(
        eq(organisationMemberships.organisationId, invitation.organisationId),
        eq(organisationMemberships.userId, actor.userId),
      ),
    )
    .limit(1);
  if (existing?.status === "active") {
    throw new AppError("You are already a member of this organisation.", {
      code: "CONFLICT",
    });
  }
  if (existing && existing.status !== "invited") {
    throw new AppError("Your membership is not active. Ask an owner to reinstate it.", {
      code: "FORBIDDEN",
    });
  }

  await db.transaction(async (tx) => {
    const now = new Date();
    // Conditional update: a second concurrent acceptance matches no row.
    const [accepted] = await tx
      .update(organisationInvitations)
      .set({ acceptedAt: now, acceptedByUserId: actor.userId, updatedAt: now })
      .where(
        and(
          eq(organisationInvitations.id, invitation.id),
          isNull(organisationInvitations.acceptedAt),
          isNull(organisationInvitations.revokedAt),
        ),
      )
      .returning();
    if (!accepted) {
      throw new AppError("That invitation has already been used.", { code: "CONFLICT" });
    }

    if (existing) {
      await tx
        .update(organisationMemberships)
        .set({
          role: invitation.role,
          status: "active",
          invitedEmail: null,
          joinedAt: now,
          updatedAt: now,
        })
        .where(eq(organisationMemberships.id, existing.id));
    } else {
      await tx.insert(organisationMemberships).values({
        organisationId: invitation.organisationId,
        userId: actor.userId,
        role: invitation.role,
        status: "active",
        invitedByUserId: invitation.invitedByUserId,
        joinedAt: now,
      });
    }

    await recordAuditEvent(tx, {
      eventType: "organisation.invitation_accepted",
      entityType: "organisation",
      entityId: invitation.organisationId,
      organisationId: invitation.organisationId,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: { invitationId: invitation.id, role: invitation.role },
    });
  });

  return { organisationId: invitation.organisationId, role: invitation.role };
}

/** Describes a live invitation link without disclosing anything else. */
export async function describeInvitationToken(
  db: Database,
  token: string,
): Promise<{
  readonly email: string;
  readonly organisationName: string;
  readonly expiresAt: string;
  readonly role: MembershipRole;
} | null> {
  if (!token.startsWith(TOKEN_PREFIX)) return null;
  const [row] = await db
    .select({
      invitation: organisationInvitations,
      organisationName: organisations.displayName,
    })
    .from(organisationInvitations)
    .innerJoin(
      organisations,
      eq(organisations.id, organisationInvitations.organisationId),
    )
    .where(eq(organisationInvitations.tokenHash, hashToken(token)))
    .limit(1);
  if (!row) return null;
  if (row.invitation.acceptedAt || row.invitation.revokedAt) return null;
  if (row.invitation.expiresAt.getTime() <= Date.now()) return null;
  return {
    email: row.invitation.email,
    organisationName: row.organisationName,
    expiresAt: row.invitation.expiresAt.toISOString(),
    role: row.invitation.role,
  };
}
