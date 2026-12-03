import "server-only";

import { and, desc, eq, isNull } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { ProfileUpdateInput } from "@/modules/auth/validation";
import { listAccessibleOrganisations } from "@/modules/authz/organisation";
import type { Database } from "@/modules/database/client";
import { postgresErrorCode } from "@/modules/database/errors";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import { applications, documents, users } from "@/modules/database/schema";

/**
 * Account read and update paths.
 *
 * Every function takes the `Actor` resolved from the session. No function
 * accepts a user id, so a caller cannot ask for someone else's account by
 * changing a parameter.
 */

export interface AccountOverview {
  readonly user: {
    readonly id: string;
    readonly email: string;
    readonly displayName: string | null;
    readonly status: string;
    readonly emailVerified: boolean;
    readonly preferredLocale: string;
    readonly preferredCountryCode: string | null;
    readonly timezone: string;
    readonly createdAt: string;
  };
  readonly organisations: readonly {
    readonly id: string;
    readonly legalName: string;
    readonly displayName: string | null;
    readonly status: string;
    readonly role: string;
  }[];
  readonly counts: { readonly documents: number; readonly applications: number };
}

export async function getAccountOverview(
  db: Database,
  actor: Actor,
): Promise<AccountOverview> {
  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      displayName: users.displayName,
      status: users.status,
      emailVerifiedAt: users.emailVerifiedAt,
      preferredLocale: users.preferredLocale,
      preferredCountryCode: users.preferredCountryCode,
      timezone: users.timezone,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(and(eq(users.id, actor.userId), isNull(users.deletedAt)))
    .limit(1);

  if (!user) throw new AppError("Account not found.", { code: "NOT_FOUND" });

  const documentRows = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(eq(documents.ownerUserId, actor.userId), isNull(documents.deletedAt)));
  const applicationRows = await db
    .select({ id: applications.id })
    .from(applications)
    .where(eq(applications.ownerUserId, actor.userId));

  return {
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      status: user.status,
      emailVerified: user.emailVerifiedAt !== null,
      preferredLocale: user.preferredLocale,
      preferredCountryCode: user.preferredCountryCode,
      timezone: user.timezone,
      createdAt: user.createdAt.toISOString(),
    },
    organisations: await listAccessibleOrganisations(db, actor),
    counts: { documents: documentRows.length, applications: applicationRows.length },
  };
}

export interface UpdatedProfile {
  readonly displayName: string | null;
  readonly preferredLocale: string;
  readonly preferredCountryCode: string | null;
  readonly timezone: string;
}

export async function updateAccountProfile(
  db: Database,
  actor: Actor,
  input: ProfileUpdateInput,
): Promise<UpdatedProfile> {
  if (Object.keys(input).length === 0) {
    throw new AppError("No supported fields were supplied.", { code: "BAD_REQUEST" });
  }

  try {
    const [updated] = await db
      .update(users)
      .set({
        ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
        ...(input.preferredLocale !== undefined
          ? { preferredLocale: input.preferredLocale }
          : {}),
        ...(input.preferredCountryCode !== undefined
          ? { preferredCountryCode: input.preferredCountryCode }
          : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(users.id, actor.userId), isNull(users.deletedAt)))
      .returning({
        displayName: users.displayName,
        preferredLocale: users.preferredLocale,
        preferredCountryCode: users.preferredCountryCode,
        timezone: users.timezone,
      });

    if (!updated) throw new AppError("Account not found.", { code: "NOT_FOUND" });

    await recordAuditEvent(db, {
      eventType: "account.profile_updated",
      entityType: "user",
      entityId: actor.userId,
      actorType: "user",
      actorUserId: actor.userId,
      metadata: { fields: Object.keys(input) },
    });

    return updated;
  } catch (error) {
    if (postgresErrorCode(error) === "23503") {
      throw new AppError("That country is not supported yet.", { code: "BAD_REQUEST" });
    }
    throw error;
  }
}

export interface AccountDocument {
  readonly id: string;
  readonly displayName: string;
  readonly categorySlug: string;
  readonly mimeType: string | null;
  readonly sizeBytes: number | null;
  readonly uploadStatus: string;
  readonly verificationStatus: string;
  readonly createdAt: string;
}

export async function listAccountDocuments(
  db: Database,
  actor: Actor,
): Promise<AccountDocument[]> {
  const rows = await db
    .select({
      id: documents.id,
      displayName: documents.displayName,
      categorySlug: documents.categorySlug,
      mimeType: documents.mimeType,
      sizeBytes: documents.sizeBytes,
      uploadStatus: documents.uploadStatus,
      verificationStatus: documents.verificationStatus,
      createdAt: documents.createdAt,
    })
    .from(documents)
    .where(and(eq(documents.ownerUserId, actor.userId), isNull(documents.deletedAt)))
    .orderBy(desc(documents.createdAt));

  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

export interface AccountApplication {
  readonly id: string;
  readonly opportunityId: string;
  readonly status: string;
  readonly createdAt: string;
}

export async function listAccountApplications(
  db: Database,
  actor: Actor,
): Promise<AccountApplication[]> {
  const rows = await db
    .select({
      id: applications.id,
      opportunityId: applications.opportunityId,
      status: applications.status,
      createdAt: applications.createdAt,
    })
    .from(applications)
    .where(eq(applications.ownerUserId, actor.userId))
    .orderBy(desc(applications.createdAt));

  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}
