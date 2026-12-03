import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  denyPrivate,
  isSystemContext,
  requireOwnUserId,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import {
  organisationMemberships,
  organisations,
  type NewOrganisation,
  type Organisation,
  type OrganisationSize,
} from "../schema";
import { requireOrganisationPermission } from "./memberships";

export interface CreateOrganisationInput {
  readonly legalName: string;
  readonly displayName?: string;
  readonly organisationTypeSlug: string;
  readonly countryCode: string;
  readonly regionId?: string | null;
  readonly cityId?: string | null;
  readonly websiteUrl?: string | null;
  readonly sectorSlug?: string | null;
  readonly sizeCategory?: OrganisationSize | null;
  readonly description?: string | null;
  readonly registrationStatus?: NewOrganisation["registrationStatus"];
  readonly registrationIdentifier?: string | null;
}

/**
 * Creates an organisation and, when the caller is a user, their owner
 * membership in the same transaction. Without the membership the new row would
 * be unreachable through every read path.
 */
export async function createOrganisation(
  db: Database,
  context: AccessContext,
  input: CreateOrganisationInput,
): Promise<Organisation> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(organisations)
      .values({
        legalName: input.legalName.trim(),
        displayName: (input.displayName ?? input.legalName).trim(),
        organisationTypeSlug: input.organisationTypeSlug,
        countryCode: input.countryCode,
        regionId: input.regionId ?? null,
        cityId: input.cityId ?? null,
        websiteUrl: input.websiteUrl ?? null,
        sectorSlug: input.sectorSlug ?? null,
        sizeCategory: input.sizeCategory ?? null,
        description: input.description ?? null,
        registrationStatus: input.registrationStatus ?? "unknown",
        registrationIdentifier: input.registrationIdentifier ?? null,
      })
      .returning();

    if (!row)
      throw new AppError("Organisation insert returned no row.", { code: "INTERNAL" });

    if (!isSystemContext(context)) {
      await tx.insert(organisationMemberships).values({
        organisationId: row.id,
        userId: context.userId,
        role: "owner",
        status: "active",
        joinedAt: new Date(),
      });
    }

    return row;
  });
}

export async function findOrganisationById(
  db: Database,
  context: AccessContext,
  organisationId: string,
): Promise<Organisation | undefined> {
  await requireOrganisationPermission(db, context, organisationId, "organisation:view");

  const [row] = await db
    .select()
    .from(organisations)
    .where(eq(organisations.id, organisationId))
    .limit(1);
  return row;
}

/** Active organisations the user belongs to, newest first. */
export async function listOrganisationsForUser(
  db: Database,
  context: AccessContext,
  userId: string,
): Promise<Organisation[]> {
  requireOwnUserId(context, userId);

  return db
    .select({ organisation: organisations })
    .from(organisations)
    .innerJoin(
      organisationMemberships,
      eq(organisationMemberships.organisationId, organisations.id),
    )
    .where(
      and(
        eq(organisationMemberships.userId, userId),
        eq(organisationMemberships.status, "active"),
      ),
    )
    .orderBy(desc(organisations.createdAt))
    .then((rows) => rows.map((row) => row.organisation));
}

export async function archiveOrganisation(
  db: Database,
  context: AccessContext,
  organisationId: string,
): Promise<Organisation> {
  await requireOrganisationPermission(
    db,
    context,
    organisationId,
    "organisation:archive",
  );

  const [row] = await db
    .update(organisations)
    .set({ status: "archived", archivedAt: new Date() })
    .where(eq(organisations.id, organisationId))
    .returning();

  if (!row) denyPrivate();
  return row;
}
