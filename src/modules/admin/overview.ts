import "server-only";

import { and, count, eq, inArray, isNull, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import {
  applications,
  auditEvents,
  documents,
  opportunities,
  organisationMemberships,
  organisationTypes,
  organisations,
  readinessRequirementClaims,
  reviewers,
  subscriptions,
  users,
} from "@/modules/database/schema";
import { getReviewerAccess, requireReviewer } from "@/modules/review/authorisation";

/**
 * Administrative overview.
 *
 * Every number is a `count()` over stored rows. There is no estimated or
 * illustrative figure, and an empty database produces zeroes, not a sample.
 */

/** Permissions that grant entry to the administrative overview. */
const OVERVIEW_PERMISSIONS = [
  "review_queue.read",
  "platform.operate",
  "security.oversight",
  "audit.read",
  "data.governance",
  "application.review",
  "readiness.review",
  "commercial.manage",
  "source.read",
] as const;

export interface AdminOverview {
  readonly counts: {
    readonly users: number;
    readonly organisations: number;
    readonly publishedOpportunities: number;
    readonly opportunitiesInReview: number;
    readonly applicationsInReview: number;
    readonly readinessClaimsPending: number;
    readonly activeReviewers: number;
    readonly activeSubscriptions: number;
  };
  readonly permissions: readonly string[];
}

export async function getAdminOverview(
  db: Database,
  actor: Actor,
): Promise<AdminOverview> {
  const access = await getReviewerAccess(db, actor);
  if (!access || access.status !== "active") {
    throw new AppError("Administrative access requires an operator grant.", {
      code: "FORBIDDEN",
    });
  }
  const permitted = OVERVIEW_PERMISSIONS.filter((permission) =>
    access.permissions.includes(permission),
  );
  if (permitted.length === 0) {
    throw new AppError("Your grant does not include an administrative area.", {
      code: "FORBIDDEN",
    });
  }

  const [
    userCount,
    organisationCount,
    published,
    inReview,
    applicationsInReview,
    claimsPending,
    activeReviewers,
    activeSubscriptions,
  ] = await Promise.all([
    db.select({ value: count() }).from(users),
    db.select({ value: count() }).from(organisations),
    db
      .select({ value: count() })
      .from(opportunities)
      .where(eq(opportunities.status, "published")),
    db
      .select({ value: count() })
      .from(opportunities)
      .where(inArray(opportunities.status, ["pending_review", "verified"])),
    db
      .select({ value: count() })
      .from(applications)
      .where(
        inArray(applications.status, [
          "submitted",
          "acknowledged",
          "under_review",
          "additional_information_requested",
          "interview_or_assessment",
          "offer_received",
        ]),
      ),
    db
      .select({ value: count() })
      .from(readinessRequirementClaims)
      .where(isNull(readinessRequirementClaims.decision)),
    db.select({ value: count() }).from(reviewers).where(eq(reviewers.status, "active")),
    db
      .select({ value: count() })
      .from(subscriptions)
      .where(
        and(
          inArray(subscriptions.status, ["active", "trial", "past_due"]),
          sql`${subscriptions.ownerOrganisationId} is not null`,
        ),
      ),
  ]);

  return {
    counts: {
      users: Number(userCount[0]?.value ?? 0),
      organisations: Number(organisationCount[0]?.value ?? 0),
      publishedOpportunities: Number(published[0]?.value ?? 0),
      opportunitiesInReview: Number(inReview[0]?.value ?? 0),
      applicationsInReview: Number(applicationsInReview[0]?.value ?? 0),
      readinessClaimsPending: Number(claimsPending[0]?.value ?? 0),
      activeReviewers: Number(activeReviewers[0]?.value ?? 0),
      activeSubscriptions: Number(activeSubscriptions[0]?.value ?? 0),
    },
    permissions: permitted,
  };
}

export function hasAdminPermission(
  permissions: readonly string[],
  permission: (typeof OVERVIEW_PERMISSIONS)[number],
): boolean {
  return permissions.includes(permission);
}

export interface SupportOrganisation {
  readonly id: string;
  readonly legalName: string;
  readonly displayName: string;
  readonly typeName: string;
  readonly countryCode: string;
  readonly status: string;
  readonly activeMembers: number;
  readonly createdAt: string;
}

/**
 * Read-only organisation list for support staff. Registration identifiers are
 * not selected: support does not need them to answer a membership question.
 */
export async function listOrganisationsForSupport(
  db: Database,
  actor: Actor,
): Promise<SupportOrganisation[]> {
  await requireReviewer(db, actor, "platform.operate");

  const rows = await db
    .select({
      id: organisations.id,
      legalName: organisations.legalName,
      displayName: organisations.displayName,
      typeName: organisationTypes.name,
      countryCode: organisations.countryCode,
      status: organisations.status,
      createdAt: organisations.createdAt,
      activeMembers: sql<string>`(
        select count(*) from ${organisationMemberships}
        where ${organisationMemberships.organisationId} = ${organisations.id}
          and ${organisationMemberships.status} = 'active'
      )`,
    })
    .from(organisations)
    .innerJoin(
      organisationTypes,
      eq(organisationTypes.slug, organisations.organisationTypeSlug),
    )
    .orderBy(sql`${organisations.createdAt} desc`)
    .limit(100);

  return rows.map((row) => ({
    id: row.id,
    legalName: row.legalName,
    displayName: row.displayName,
    typeName: row.typeName,
    countryCode: row.countryCode,
    status: row.status,
    activeMembers: Number(row.activeMembers),
    createdAt: row.createdAt.toISOString(),
  }));
}

export interface DataGovernanceFacts {
  readonly counts: {
    readonly auditEvents: number;
    readonly documents: number;
    readonly users: number;
    readonly organisations: number;
  };
}

/** Facts the data-governance page may state without interpretation. */
export async function getDataGovernanceFacts(
  db: Database,
  actor: Actor,
): Promise<DataGovernanceFacts> {
  await requireReviewer(db, actor, "data.governance");
  const [auditCount, documentCount, userCount, organisationCount] = await Promise.all([
    db.select({ value: count() }).from(auditEvents),
    db.select({ value: count() }).from(documents),
    db.select({ value: count() }).from(users),
    db.select({ value: count() }).from(organisations),
  ]);
  return {
    counts: {
      auditEvents: Number(auditCount[0]?.value ?? 0),
      documents: Number(documentCount[0]?.value ?? 0),
      users: Number(userCount[0]?.value ?? 0),
      organisations: Number(organisationCount[0]?.value ?? 0),
    },
  };
}
