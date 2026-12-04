import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { requireOrganisationPermission } from "@/modules/authz/organisation";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  eligibilityProfileFieldStates,
  eligibilityProfileSectors,
  eligibilityProfileVersions,
  eligibilityProfiles,
  type EligibilityProfile,
  type ProfileFieldState,
  type ProfileOwnerType,
} from "@/modules/database/schema";
import { withTransaction } from "@/modules/database/transactions";

import { validateProfileInput, type ProfileWriteInput } from "./schema";

/**
 * Eligibility profile service.
 *
 * Reads and writes are scoped to the actor: an individual profile belongs to
 * the signed-in user, an organisation profile to a member holding the right
 * organisation permission. Every substantive write increments the version and
 * appends an immutable snapshot, which is what an assessment cites.
 */

export interface ProfileSnapshot {
  readonly applicantTypeSlug: string;
  readonly countryCode: string | null;
  readonly regionId: string | null;
  readonly cityId: string | null;
  readonly industrySectorSlug: string | null;
  readonly businessStageSlug: string | null;
  readonly organisationSize: string | null;
  readonly educationLevel: string | null;
  readonly professionalCategory: string | null;
  readonly yearEstablished: number | null;
  readonly registrationStatus: string | null;
  readonly fundingObjectives: readonly string[];
  readonly sectors: readonly string[];
  readonly fieldStates: Readonly<Record<string, ProfileFieldState>>;
}

export interface ProfileView extends ProfileSnapshot {
  readonly id: string;
  readonly ownerType: ProfileOwnerType;
  readonly version: number;
  readonly completeness: "incomplete" | "in_progress" | "complete";
  readonly updatedAt: Date;
}

export interface ProfileTarget {
  readonly ownerType: ProfileOwnerType;
  readonly organisationId?: string | undefined;
}

const CORE_FIELDS_BY_OWNER: Record<ProfileOwnerType, readonly (keyof ProfileSnapshot)[]> =
  {
    individual: ["applicantTypeSlug", "countryCode"],
    organisation: [
      "applicantTypeSlug",
      "countryCode",
      "industrySectorSlug",
      "organisationSize",
    ],
  };

/** Deterministic completeness: core fields present means at least in progress. */
export function computeCompleteness(
  ownerType: ProfileOwnerType,
  snapshot: ProfileSnapshot,
): ProfileView["completeness"] {
  const core = CORE_FIELDS_BY_OWNER[ownerType];
  const present = core.filter((field) => {
    const value = snapshot[field];
    return value !== null && value !== undefined && value !== "";
  }).length;
  if (present === core.length) return "complete";
  if (present === 0) return "incomplete";
  return "in_progress";
}

function toSnapshot(
  profile: EligibilityProfile,
  sectors: readonly string[],
  fieldStates: Record<string, ProfileFieldState>,
): ProfileSnapshot {
  return {
    applicantTypeSlug: profile.applicantTypeSlug,
    countryCode: profile.countryCode,
    regionId: profile.regionId,
    cityId: profile.cityId,
    industrySectorSlug: profile.industrySectorSlug,
    businessStageSlug: profile.businessStageSlug,
    organisationSize: profile.organisationSize,
    educationLevel: profile.educationLevel,
    professionalCategory: profile.professionalCategory,
    yearEstablished: profile.yearEstablished,
    registrationStatus: profile.registrationStatus,
    fundingObjectives: profile.fundingObjectives,
    sectors,
    fieldStates,
  };
}

async function loadProfile(
  db: Database,
  target: ProfileTarget,
  userId: string,
): Promise<EligibilityProfile | null> {
  const where =
    target.ownerType === "individual"
      ? and(
          eq(eligibilityProfiles.ownerType, "individual"),
          eq(eligibilityProfiles.userId, userId),
        )
      : and(
          eq(eligibilityProfiles.ownerType, "organisation"),
          eq(eligibilityProfiles.organisationId, target.organisationId!),
        );
  const [row] = await db.select().from(eligibilityProfiles).where(where).limit(1);
  return row ?? null;
}

async function loadSectors(db: Database, profileId: string): Promise<string[]> {
  const rows = await db
    .select({ slug: eligibilityProfileSectors.sectorSlug })
    .from(eligibilityProfileSectors)
    .where(eq(eligibilityProfileSectors.profileId, profileId))
    .orderBy(asc(eligibilityProfileSectors.sectorSlug));
  return rows.map((row) => row.slug);
}

async function loadFieldStates(
  db: Database,
  profileId: string,
): Promise<Record<string, ProfileFieldState>> {
  const rows = await db
    .select({
      field: eligibilityProfileFieldStates.fieldName,
      state: eligibilityProfileFieldStates.state,
    })
    .from(eligibilityProfileFieldStates)
    .where(eq(eligibilityProfileFieldStates.profileId, profileId));
  return Object.fromEntries(rows.map((row) => [row.field, row.state]));
}

async function authorise(
  db: Database,
  actor: Actor,
  target: ProfileTarget,
  mode: "read" | "write",
): Promise<void> {
  if (target.ownerType === "individual") return;
  if (!target.organisationId) {
    throw new AppError("An organisation profile needs an organisation.", {
      code: "BAD_REQUEST",
    });
  }
  await requireOrganisationPermission(
    db,
    actor,
    target.organisationId,
    mode === "write" ? "organisation:edit" : "organisation:view",
  );
}

export async function getProfile(
  db: Database,
  actor: Actor,
  target: ProfileTarget,
): Promise<ProfileView | null> {
  await authorise(db, actor, target, "read");
  const profile = await loadProfile(db, target, actor.userId);
  if (!profile) return null;
  const [sectors, fieldStates] = await Promise.all([
    loadSectors(db, profile.id),
    loadFieldStates(db, profile.id),
  ]);
  const snapshot = toSnapshot(profile, sectors, fieldStates);
  return {
    id: profile.id,
    ownerType: profile.ownerType,
    version: profile.version,
    completeness: computeCompleteness(profile.ownerType, snapshot),
    updatedAt: profile.updatedAt,
    ...snapshot,
  };
}

export async function saveProfile(
  db: Database,
  actor: Actor,
  input: ProfileWriteInput,
): Promise<ProfileView> {
  const invalid = validateProfileInput(input);
  if (invalid) throw new AppError(invalid, { code: "BAD_REQUEST" });

  const target: ProfileTarget = {
    ownerType: input.ownerType,
    organisationId: input.organisationId,
  };
  await authorise(db, actor, target, "write");

  const profileId = await withTransaction(db, async (tx) => {
    const existing = await loadProfile(tx as unknown as Database, target, actor.userId);

    const values = {
      applicantTypeSlug: input.applicantTypeSlug,
      countryCode: input.countryCode ?? null,
      regionId: input.regionId ?? null,
      cityId: input.cityId ?? null,
      industrySectorSlug: input.industrySectorSlug ?? null,
      businessStageSlug: input.businessStageSlug ?? null,
      organisationSize: input.organisationSize ?? null,
      educationLevel: input.educationLevel ?? null,
      professionalCategory: input.professionalCategory ?? null,
      yearEstablished: input.yearEstablished ?? null,
      registrationStatus: input.registrationStatus ?? null,
      fundingObjectives: input.fundingObjectives ?? [],
      updatedAt: new Date(),
    };

    let id: string;
    let version: number;

    if (existing) {
      version = existing.version + 1;
      const [updated] = await tx
        .update(eligibilityProfiles)
        .set({ ...values, version })
        .where(eq(eligibilityProfiles.id, existing.id))
        .returning({ id: eligibilityProfiles.id });
      if (!updated) throw new AppError("Profile not found.", { code: "NOT_FOUND" });
      id = updated.id;
    } else {
      version = 1;
      const [created] = await tx
        .insert(eligibilityProfiles)
        .values({
          ...values,
          ownerType: input.ownerType,
          userId: input.ownerType === "individual" ? actor.userId : null,
          organisationId:
            input.ownerType === "organisation" ? input.organisationId! : null,
          version,
        })
        .returning({ id: eligibilityProfiles.id });
      if (!created)
        throw new AppError("Profile could not be created.", { code: "INTERNAL" });
      id = created.id;
    }

    if (input.sectors) {
      await tx
        .delete(eligibilityProfileSectors)
        .where(eq(eligibilityProfileSectors.profileId, id));
      if (input.sectors.length > 0) {
        await tx
          .insert(eligibilityProfileSectors)
          .values(input.sectors.map((sectorSlug) => ({ profileId: id, sectorSlug })));
      }
    }

    if (input.fieldStates) {
      await tx
        .delete(eligibilityProfileFieldStates)
        .where(eq(eligibilityProfileFieldStates.profileId, id));
      const entries = Object.entries(input.fieldStates);
      if (entries.length > 0) {
        await tx
          .insert(eligibilityProfileFieldStates)
          .values(
            entries.map(([fieldName, state]) => ({ profileId: id, fieldName, state })),
          );
      }
    }

    const [row] = await tx
      .select()
      .from(eligibilityProfiles)
      .where(eq(eligibilityProfiles.id, id))
      .limit(1);
    if (!row) throw new AppError("Profile not found.", { code: "NOT_FOUND" });

    const sectors = await loadSectors(tx as unknown as Database, id);
    const fieldStates = await loadFieldStates(tx as unknown as Database, id);
    const snapshot = toSnapshot(row, sectors, fieldStates);

    await tx.insert(eligibilityProfileVersions).values({
      profileId: id,
      version,
      snapshot,
      createdByUserId: actor.userId,
    });

    await tx
      .update(eligibilityProfiles)
      .set({ completeness: computeCompleteness(input.ownerType, snapshot) })
      .where(eq(eligibilityProfiles.id, id));

    await recordAuditEvent(tx, {
      eventType: existing ? "profile.updated" : "profile.created",
      entityType: "eligibility_profile",
      entityId: id,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: { ownerType: input.ownerType, version },
    });

    return id;
  });

  const view = await getProfile(db, actor, target);
  if (!view || view.id !== profileId) {
    throw new AppError("Profile could not be read after saving.", { code: "INTERNAL" });
  }
  return view;
}

/** Loads a specific profile version for assessment, enforcing ownership. */
export async function getProfileVersion(
  db: Database,
  actor: Actor,
  target: ProfileTarget,
  version: number,
): Promise<{ profileId: string; version: number; snapshot: ProfileSnapshot } | null> {
  await authorise(db, actor, target, "read");
  const profile = await loadProfile(db, target, actor.userId);
  if (!profile) return null;
  const [row] = await db
    .select({
      version: eligibilityProfileVersions.version,
      snapshot: eligibilityProfileVersions.snapshot,
    })
    .from(eligibilityProfileVersions)
    .where(
      and(
        eq(eligibilityProfileVersions.profileId, profile.id),
        eq(eligibilityProfileVersions.version, version),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    profileId: profile.id,
    version: row.version,
    snapshot: row.snapshot as unknown as ProfileSnapshot,
  };
}

/** Lists the versions of a profile the actor may read, newest first. */
export async function listProfileVersions(
  db: Database,
  actor: Actor,
  target: ProfileTarget,
): Promise<readonly { version: number; createdAt: Date }[]> {
  await authorise(db, actor, target, "read");
  const profile = await loadProfile(db, target, actor.userId);
  if (!profile) return [];
  return db
    .select({
      version: eligibilityProfileVersions.version,
      createdAt: eligibilityProfileVersions.createdAt,
    })
    .from(eligibilityProfileVersions)
    .where(eq(eligibilityProfileVersions.profileId, profile.id))
    .orderBy(asc(eligibilityProfileVersions.version));
}

/** Sectors for a profile, exposed for the assessment engine. */
export async function sectorsForProfile(
  db: Database,
  profileId: string,
): Promise<readonly string[]> {
  const rows = await db
    .select({ slug: eligibilityProfileSectors.sectorSlug })
    .from(eligibilityProfileSectors)
    .where(eq(eligibilityProfileSectors.profileId, profileId));
  return rows.map((row) => row.slug);
}
