import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";

import type { Database } from "../client";
import {
  organisationMemberships,
  type MembershipRole,
  type MembershipStatus,
  type OrganisationMembership,
} from "../schema";

export interface AddMembershipInput {
  readonly organisationId: string;
  readonly userId?: string | null;
  readonly invitedEmail?: string | null;
  readonly role: MembershipRole;
  readonly status?: MembershipStatus;
  readonly invitedByUserId?: string | null;
}

export async function addMembership(
  db: Database,
  input: AddMembershipInput,
): Promise<OrganisationMembership> {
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
  organisationId: string,
): Promise<OrganisationMembership[]> {
  return db
    .select()
    .from(organisationMemberships)
    .where(eq(organisationMemberships.organisationId, organisationId))
    .orderBy(asc(organisationMemberships.createdAt));
}

export async function findActiveMembership(
  db: Database,
  organisationId: string,
  userId: string,
): Promise<OrganisationMembership | undefined> {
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

export async function changeMembershipRole(
  db: Database,
  membershipId: string,
  role: MembershipRole,
): Promise<OrganisationMembership> {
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
  membershipId: string,
): Promise<OrganisationMembership> {
  const [row] = await db
    .update(organisationMemberships)
    .set({ status: "revoked" })
    .where(eq(organisationMemberships.id, membershipId))
    .returning();

  if (!row) throw new AppError("Membership not found.", { code: "NOT_FOUND" });
  return row;
}
