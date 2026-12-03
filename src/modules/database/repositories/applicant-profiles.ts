import "server-only";

import { asc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  denyPrivate,
  isSystemContext,
  requireOwnUserId,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import {
  applicantProfileCategories,
  applicantProfiles,
  type ApplicantProfile,
  type ApplicantProfileStatus,
} from "../schema";

export interface UpsertApplicantProfileInput {
  readonly userId: string;
  readonly applicantTypeSlug: string;
  readonly countryCode?: string | null;
  readonly regionId?: string | null;
  readonly cityId?: string | null;
  readonly headline?: string | null;
  readonly background?: string | null;
  readonly completionStatus?: ApplicantProfileStatus;
}

async function requireProfileAccess(
  db: Database,
  context: AccessContext,
  profileId: string,
): Promise<ApplicantProfile> {
  const [row] = await db
    .select()
    .from(applicantProfiles)
    .where(eq(applicantProfiles.id, profileId))
    .limit(1);

  if (!row) denyPrivate();
  if (!isSystemContext(context) && row.userId !== context.userId) denyPrivate();
  return row;
}

export async function upsertApplicantProfile(
  db: Database,
  context: AccessContext,
  input: UpsertApplicantProfileInput,
): Promise<ApplicantProfile> {
  requireOwnUserId(context, input.userId);

  const values = {
    userId: input.userId,
    applicantTypeSlug: input.applicantTypeSlug,
    countryCode: input.countryCode ?? null,
    regionId: input.regionId ?? null,
    cityId: input.cityId ?? null,
    headline: input.headline ?? null,
    background: input.background ?? null,
    ...(input.completionStatus ? { completionStatus: input.completionStatus } : {}),
  };

  const [row] = await db
    .insert(applicantProfiles)
    .values(values)
    .onConflictDoUpdate({
      target: applicantProfiles.userId,
      set: {
        applicantTypeSlug: values.applicantTypeSlug,
        countryCode: values.countryCode,
        regionId: values.regionId,
        cityId: values.cityId,
        headline: values.headline,
        background: values.background,
        ...(input.completionStatus ? { completionStatus: input.completionStatus } : {}),
      },
    })
    .returning();

  if (!row)
    throw new AppError("Applicant profile upsert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function findApplicantProfileByUserId(
  db: Database,
  context: AccessContext,
  userId: string,
): Promise<ApplicantProfile | undefined> {
  requireOwnUserId(context, userId);

  const [row] = await db
    .select()
    .from(applicantProfiles)
    .where(eq(applicantProfiles.userId, userId))
    .limit(1);
  return row;
}

/** Replaces the interest set atomically; duplicates in the input are ignored. */
export async function replaceProfileCategories(
  db: Database,
  context: AccessContext,
  profileId: string,
  categorySlugs: readonly string[],
): Promise<void> {
  await requireProfileAccess(db, context, profileId);

  const unique = [...new Set(categorySlugs)];
  await db.transaction(async (tx) => {
    await tx
      .delete(applicantProfileCategories)
      .where(eq(applicantProfileCategories.profileId, profileId));
    if (unique.length === 0) return;
    await tx
      .insert(applicantProfileCategories)
      .values(unique.map((categorySlug) => ({ profileId, categorySlug })));
  });
}

export async function listProfileCategories(
  db: Database,
  context: AccessContext,
  profileId: string,
): Promise<string[]> {
  await requireProfileAccess(db, context, profileId);

  const rows = await db
    .select({ slug: applicantProfileCategories.categorySlug })
    .from(applicantProfileCategories)
    .where(eq(applicantProfileCategories.profileId, profileId))
    .orderBy(asc(applicantProfileCategories.categorySlug));
  return rows.map((row) => row.slug);
}
