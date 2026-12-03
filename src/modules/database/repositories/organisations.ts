import "server-only";

import { and, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";

import type { Database } from "../client";
import {
  organisationMemberships,
  organisations,
  type NewOrganisation,
  type Organisation,
  type OrganisationSize,
} from "../schema";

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

export async function createOrganisation(
  db: Database,
  input: CreateOrganisationInput,
): Promise<Organisation> {
  const [row] = await db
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
  return row;
}

export async function findOrganisationById(
  db: Database,
  organisationId: string,
): Promise<Organisation | undefined> {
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
  userId: string,
): Promise<Organisation[]> {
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
  organisationId: string,
): Promise<Organisation> {
  const [row] = await db
    .update(organisations)
    .set({ status: "archived", archivedAt: new Date() })
    .where(eq(organisations.id, organisationId))
    .returning();

  if (!row) throw new AppError("Organisation not found.", { code: "NOT_FOUND" });
  return row;
}
