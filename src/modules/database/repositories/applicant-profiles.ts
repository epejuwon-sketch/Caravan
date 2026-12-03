import "server-only";

import { asc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";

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

export async function upsertApplicantProfile(
  db: Database,
  input: UpsertApplicantProfileInput,
): Promise<ApplicantProfile> {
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
  userId: string,
): Promise<ApplicantProfile | undefined> {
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
  profileId: string,
  categorySlugs: readonly string[],
): Promise<void> {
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
  profileId: string,
): Promise<string[]> {
  const rows = await db
    .select({ slug: applicantProfileCategories.categorySlug })
    .from(applicantProfileCategories)
    .where(eq(applicantProfileCategories.profileId, profileId))
    .orderBy(asc(applicantProfileCategories.categorySlug));
  return rows.map((row) => row.slug);
}
