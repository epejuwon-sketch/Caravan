import "server-only";

import { and, count, desc, eq, ne } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import {
  applicantProfileCategories,
  applicantProfiles,
  applications,
  applicationResponses,
  auditEvents,
  authCredentials,
  authSessions,
  authTokens,
  documents,
  eligibilityAssessments,
  eligibilityProfiles,
  mfaRecoveryCodes,
  organisationMemberships,
  organisations,
  readinessAssessments,
  readinessRequirementClaims,
  userMfa,
  users,
} from "@/modules/database/schema";
import { auditValues } from "@/modules/database/repositories/audit";

export const EXPORT_FORMAT_VERSION = 1;

export interface PersonalDataBundle {
  readonly formatVersion: number;
  readonly generatedAt: string;
  readonly account: Record<string, unknown>;
  readonly profile: unknown;
  readonly eligibilityProfiles: readonly unknown[];
  readonly readinessAssessments: readonly unknown[];
  readonly applications: readonly unknown[];
  readonly documents: readonly unknown[];
  readonly organisations: readonly unknown[];
  readonly sessions: readonly unknown[];
  readonly auditEvents: readonly unknown[];
  readonly withheld: readonly { readonly category: string; readonly reason: string }[];
}

/**
 * Everything the platform holds about one person, in a shape a reader can check
 * without a database. Secrets are excluded by construction: no password hash,
 * session token, recovery code or storage key appears in the bundle.
 */
export async function exportPersonalData(
  db: Database,
  actor: Actor,
): Promise<PersonalDataBundle> {
  const [account] = await db.select().from(users).where(eq(users.id, actor.userId));
  if (!account) throw new AppError("Account not found.", { code: "NOT_FOUND" });

  const profileRows = await db
    .select()
    .from(applicantProfiles)
    .where(eq(applicantProfiles.userId, actor.userId));
  const profileId = profileRows[0]?.id ?? null;

  const [categories, eligibility, readiness, ownApplications, documentRows] =
    await Promise.all([
      profileId
        ? db
            .select()
            .from(applicantProfileCategories)
            .where(eq(applicantProfileCategories.profileId, profileId))
        : Promise.resolve([]),
      db
        .select()
        .from(eligibilityProfiles)
        .where(eq(eligibilityProfiles.userId, actor.userId)),
      db
        .select()
        .from(readinessAssessments)
        .where(eq(readinessAssessments.userId, actor.userId)),
      db.select().from(applications).where(eq(applications.ownerUserId, actor.userId)),
      db
        .select({
          id: documents.id,
          categorySlug: documents.categorySlug,
          displayName: documents.displayName,
          mimeType: documents.mimeType,
          sizeBytes: documents.sizeBytes,
          uploadStatus: documents.uploadStatus,
          verificationStatus: documents.verificationStatus,
          createdAt: documents.createdAt,
        })
        .from(documents)
        .where(eq(documents.ownerUserId, actor.userId)),
    ]);

  const claims = profileId
    ? await db
        .select()
        .from(readinessRequirementClaims)
        .where(eq(readinessRequirementClaims.profileId, profileId))
    : [];

  const responses = ownApplications.length
    ? await db
        .select()
        .from(applicationResponses)
        .where(eq(applicationResponses.applicationId, ownApplications[0]!.id))
    : [];

  const memberships = await db
    .select({
      organisationId: organisationMemberships.organisationId,
      role: organisationMemberships.role,
      joinedAt: organisationMemberships.joinedAt,
      legalName: organisations.legalName,
      displayName: organisations.displayName,
    })
    .from(organisationMemberships)
    .innerJoin(
      organisations,
      eq(organisations.id, organisationMemberships.organisationId),
    )
    .where(eq(organisationMemberships.userId, actor.userId));

  const sessions = await db
    .select({
      createdAt: authSessions.createdAt,
      lastUsedAt: authSessions.lastUsedAt,
      expiresAt: authSessions.expiresAt,
      revokedAt: authSessions.revokedAt,
    })
    .from(authSessions)
    .where(eq(authSessions.userId, actor.userId))
    .orderBy(desc(authSessions.createdAt))
    .limit(50);

  const ownAudit = await db
    .select({
      eventType: auditEvents.eventType,
      entityType: auditEvents.entityType,
      createdAt: auditEvents.createdAt,
    })
    .from(auditEvents)
    .where(eq(auditEvents.actorUserId, actor.userId))
    .orderBy(desc(auditEvents.createdAt))
    .limit(200);

  return {
    formatVersion: EXPORT_FORMAT_VERSION,
    generatedAt: new Date().toISOString(),
    account: {
      id: account.id,
      email: account.email,
      displayName: account.displayName,
      preferredLocale: account.preferredLocale,
      preferredCountryCode: account.preferredCountryCode,
      timezone: account.timezone,
      status: account.status,
      emailVerifiedAt: account.emailVerifiedAt?.toISOString() ?? null,
      createdAt: account.createdAt.toISOString(),
      updatedAt: account.updatedAt.toISOString(),
    },
    profile: profileRows[0] ? { ...profileRows[0], categories } : null,
    eligibilityProfiles: eligibility,
    readinessAssessments: readiness.map((row) => ({ ...row, claims })),
    applications: ownApplications.map((row) => ({ ...row, responses })),
    documents: documentRows,
    organisations: memberships.map((row) => ({
      organisationId: row.organisationId,
      name: row.displayName ?? row.legalName,
      role: row.role,
      joinedAt: row.joinedAt?.toISOString() ?? null,
    })),
    sessions: sessions.map((row) => ({
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      revokedAt: row.revokedAt?.toISOString() ?? null,
    })),
    auditEvents: ownAudit.map((row) => ({
      eventType: row.eventType,
      entityType: row.entityType,
      createdAt: row.createdAt.toISOString(),
    })),
    withheld: [
      {
        category: "credentials",
        reason:
          "Password hashes, session tokens and recovery codes are secrets and are never exported.",
      },
      {
        category: "other_people",
        reason:
          "Records belonging to other people — other organisation members, reviewers and applicants — are not part of this export.",
      },
    ],
  };
}

export interface ErasureReport {
  readonly erased: Record<string, number>;
  readonly retained: readonly { readonly category: string; readonly reason: string }[];
}

/**
 * Self-service erasure. It refuses rather than half-erases: a person who owns an
 * application, a document or an organisation is sent to the operator, because
 * removing the row would destroy a funding decision or a team someone else
 * depends on.
 */
export async function erasePersonalData(
  db: Database,
  actor: Actor,
  reason: string,
): Promise<ErasureReport> {
  const [applicationCount] = await db
    .select({ value: count() })
    .from(applications)
    .where(eq(applications.ownerUserId, actor.userId));
  if ((applicationCount?.value ?? 0) > 0) {
    throw new AppError(
      "Your account holds applications, which support a funding decision. Contact the operator to erase them.",
      { code: "CONFLICT", details: { blockedBy: ["applications"] } },
    );
  }

  const [documentCount] = await db
    .select({ value: count() })
    .from(documents)
    .where(eq(documents.ownerUserId, actor.userId));
  if ((documentCount?.value ?? 0) > 0) {
    throw new AppError(
      "Your account holds documents. Contact the operator to erase them.",
      {
        code: "CONFLICT",
        details: { blockedBy: ["documents"] },
      },
    );
  }

  const ownedOrganisations = await db
    .select({ organisationId: organisationMemberships.organisationId })
    .from(organisationMemberships)
    .where(
      and(
        eq(organisationMemberships.userId, actor.userId),
        eq(organisationMemberships.role, "owner"),
      ),
    );
  if (ownedOrganisations.length > 0) {
    throw new AppError(
      "You own an organisation. Transfer ownership before erasing your account.",
      { code: "CONFLICT", details: { blockedBy: ["organisation_ownership"] } },
    );
  }

  return db.transaction(async (tx) => {
    const erased: Record<string, number> = {};
    const profileRows = await tx
      .select({ id: applicantProfiles.id })
      .from(applicantProfiles)
      .where(eq(applicantProfiles.userId, actor.userId));
    const profileId = profileRows[0]?.id ?? null;

    erased.mfaRecoveryCodes = (
      await tx
        .delete(mfaRecoveryCodes)
        .where(eq(mfaRecoveryCodes.userId, actor.userId))
        .returning({ id: mfaRecoveryCodes.id })
    ).length;
    erased.mfaEnrolments = (
      await tx
        .delete(userMfa)
        .where(eq(userMfa.userId, actor.userId))
        .returning({ userId: userMfa.userId })
    ).length;
    erased.sessions = (
      await tx
        .delete(authSessions)
        .where(eq(authSessions.userId, actor.userId))
        .returning({ id: authSessions.id })
    ).length;
    erased.tokens = (
      await tx
        .delete(authTokens)
        .where(eq(authTokens.userId, actor.userId))
        .returning({ id: authTokens.id })
    ).length;
    erased.credentials = (
      await tx
        .delete(authCredentials)
        .where(eq(authCredentials.userId, actor.userId))
        .returning({ userId: authCredentials.userId })
    ).length;
    erased.readinessClaims = profileId
      ? (
          await tx
            .delete(readinessRequirementClaims)
            .where(eq(readinessRequirementClaims.profileId, profileId))
            .returning({ id: readinessRequirementClaims.id })
        ).length
      : 0;
    erased.readinessAssessments = (
      await tx
        .delete(readinessAssessments)
        .where(eq(readinessAssessments.userId, actor.userId))
        .returning({ id: readinessAssessments.id })
    ).length;
    erased.eligibilityAssessments = (
      await tx
        .delete(eligibilityAssessments)
        .where(eq(eligibilityAssessments.userId, actor.userId))
        .returning({ id: eligibilityAssessments.id })
    ).length;
    erased.eligibilityProfiles = (
      await tx
        .delete(eligibilityProfiles)
        .where(eq(eligibilityProfiles.userId, actor.userId))
        .returning({ id: eligibilityProfiles.id })
    ).length;
    erased.profiles = profileId
      ? (
          await tx
            .delete(applicantProfiles)
            .where(eq(applicantProfiles.userId, actor.userId))
            .returning({ id: applicantProfiles.id })
        ).length
      : 0;
    erased.memberships = (
      await tx
        .delete(organisationMemberships)
        .where(
          and(
            eq(organisationMemberships.userId, actor.userId),
            ne(organisationMemberships.role, "owner"),
          ),
        )
        .returning({ id: organisationMemberships.id })
    ).length;
    erased.accountIdentifiers = (
      await tx
        .update(users)
        .set({
          email: `deleted-${actor.userId}@caravan.invalid`,
          emailNormalized: `deleted-${actor.userId}@caravan.invalid`,
          displayName: null,
          preferredCountryCode: null,
          emailVerifiedAt: null,
          status: "deleted",
          deletedAt: new Date(),
        })
        .where(eq(users.id, actor.userId))
        .returning({ id: users.id })
    ).length;

    await tx.insert(auditEvents).values(
      auditValues({
        eventType: "privacy.erasure_completed",
        entityType: "user",
        entityId: actor.userId,
        actorType: "user",
        actorUserId: actor.userId,
        metadata: { reason, erased },
      }),
    );

    return {
      erased,
      retained: [
        {
          category: "audit_events",
          reason:
            "The audit trail is append-only and records that this erasure happened.",
        },
      ],
    };
  });
}
