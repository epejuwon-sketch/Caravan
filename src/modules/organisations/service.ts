import "server-only";

import { and, asc, count, eq, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import {
  hasOrganisationPermission,
  type OrganisationRole,
} from "@/modules/authz/permissions";
import {
  requireOrganisationPermission,
  requireOrganisationView,
} from "@/modules/authz/organisation";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  createOrganisation as createOrganisationRow,
  findOrganisationById,
} from "@/modules/database/repositories/organisations";
import {
  applicationDisbursements,
  applicationAwards,
  applicationFundingRequests,
  applicationTasks,
  applications,
  opportunities,
  organisationInvitations,
  organisationMemberships,
  organisationTypes,
  organisations,
  type OrganisationSize,
  type RegistrationStatus,
} from "@/modules/database/schema";

/**
 * Organisation administration.
 *
 * Registration identifiers are private: they are read only for a member with
 * `organisation:view` and never copied into audit metadata, logs or reports.
 * Missing information stays `unknown`; nothing here invents a registration
 * number, tax identifier or legal status.
 */

export interface OrganisationProfile {
  readonly id: string;
  readonly legalName: string;
  readonly displayName: string;
  readonly organisationTypeSlug: string;
  readonly organisationTypeName: string;
  readonly countryCode: string;
  readonly regionId: string | null;
  readonly cityId: string | null;
  readonly websiteUrl: string | null;
  readonly sectorSlug: string | null;
  readonly sizeCategory: OrganisationSize | null;
  readonly description: string | null;
  readonly status: string;
  readonly registrationStatus: RegistrationStatus;
  /** Present only when the caller may edit the profile. */
  readonly registrationIdentifier: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface OrganisationOverview {
  readonly organisation: OrganisationProfile;
  readonly role: OrganisationRole;
  readonly counts: {
    readonly activeMembers: number;
    readonly pendingInvitations: number;
    readonly applications: number;
    readonly openTasks: number;
  };
  readonly can: {
    readonly edit: boolean;
    readonly manageMembers: boolean;
    readonly viewBilling: boolean;
    readonly viewReports: boolean;
    readonly viewAudit: boolean;
    readonly transferOwnership: boolean;
  };
}

export interface CreateOrganisationInput {
  readonly legalName: string;
  readonly displayName?: string | undefined;
  readonly organisationTypeSlug: string;
  readonly countryCode: string;
  readonly regionId?: string | null | undefined;
  readonly cityId?: string | null | undefined;
  readonly websiteUrl?: string | null | undefined;
  readonly sectorSlug?: string | null | undefined;
  readonly sizeCategory?: OrganisationSize | null | undefined;
  readonly description?: string | null | undefined;
  readonly registrationStatus?: RegistrationStatus | undefined;
  readonly registrationIdentifier?: string | null | undefined;
}

function cleanOptional(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function assertText(value: string, label: string, max: number): string {
  const trimmed = value.trim();
  if (trimmed.length === 0)
    throw new AppError(`${label} is required.`, { code: "BAD_REQUEST" });
  if (trimmed.length > max) {
    throw new AppError(`${label} is too long.`, { code: "BAD_REQUEST" });
  }
  return trimmed;
}

async function typeName(db: Database, slug: string): Promise<string> {
  const [row] = await db
    .select({ name: organisationTypes.name })
    .from(organisationTypes)
    .where(eq(organisationTypes.slug, slug))
    .limit(1);
  if (!row) {
    throw new AppError("Choose a supported organisation type.", {
      code: "BAD_REQUEST",
      details: { field: "organisationTypeSlug" },
    });
  }
  return row.name;
}

function toProfile(
  row: typeof organisations.$inferSelect,
  typeLabel: string,
  includeRegistration: boolean,
): OrganisationProfile {
  return {
    id: row.id,
    legalName: row.legalName,
    displayName: row.displayName,
    organisationTypeSlug: row.organisationTypeSlug,
    organisationTypeName: typeLabel,
    countryCode: row.countryCode,
    regionId: row.regionId,
    cityId: row.cityId,
    websiteUrl: row.websiteUrl,
    sectorSlug: row.sectorSlug,
    sizeCategory: row.sizeCategory,
    description: row.description,
    status: row.status,
    registrationStatus: row.registrationStatus,
    registrationIdentifier: includeRegistration ? row.registrationIdentifier : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function createOrganisationForActor(
  db: Database,
  actor: Actor,
  input: CreateOrganisationInput,
): Promise<OrganisationProfile> {
  const legalName = assertText(input.legalName, "Legal name", 200);
  const displayName =
    input.displayName === undefined
      ? legalName
      : assertText(input.displayName, "Display name", 200);
  const label = await typeName(db, input.organisationTypeSlug);

  const row = await createOrganisationRow(db, actor, {
    legalName,
    displayName,
    organisationTypeSlug: input.organisationTypeSlug,
    countryCode: input.countryCode.toUpperCase(),
    regionId: input.regionId ?? null,
    cityId: input.cityId ?? null,
    websiteUrl: cleanOptional(input.websiteUrl),
    sectorSlug: cleanOptional(input.sectorSlug),
    sizeCategory: input.sizeCategory ?? null,
    description: cleanOptional(input.description),
    registrationStatus: input.registrationStatus ?? "unknown",
    registrationIdentifier: cleanOptional(input.registrationIdentifier),
  });

  await recordAuditEvent(db, {
    eventType: "organisation.created",
    entityType: "organisation",
    entityId: row.id,
    organisationId: row.id,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { organisationTypeSlug: row.organisationTypeSlug },
  });

  return toProfile(row, label, true);
}

export async function getOrganisationOverview(
  db: Database,
  actor: Actor,
  organisationId: string,
): Promise<OrganisationOverview> {
  const access = await requireOrganisationView(db, actor, organisationId);
  const row = await findOrganisationById(db, actor, organisationId);
  if (!row) throw new AppError("Organisation not found.", { code: "NOT_FOUND" });
  const label = await typeName(db, row.organisationTypeSlug);

  const [members, invitations, applicationCount, openTasks] = await Promise.all([
    db
      .select({ value: count() })
      .from(organisationMemberships)
      .where(
        and(
          eq(organisationMemberships.organisationId, organisationId),
          eq(organisationMemberships.status, "active"),
        ),
      ),
    db
      .select({ value: count() })
      .from(organisationInvitations)
      .where(
        and(
          eq(organisationInvitations.organisationId, organisationId),
          sql`${organisationInvitations.acceptedAt} is null`,
          sql`${organisationInvitations.revokedAt} is null`,
          sql`${organisationInvitations.expiresAt} > now()`,
        ),
      ),
    db
      .select({ value: count() })
      .from(applications)
      .where(eq(applications.ownerOrganisationId, organisationId)),
    db
      .select({ value: count() })
      .from(applicationTasks)
      .innerJoin(applications, eq(applications.id, applicationTasks.applicationId))
      .where(
        and(
          eq(applications.ownerOrganisationId, organisationId),
          eq(applicationTasks.status, "open"),
        ),
      ),
  ]);

  return {
    organisation: toProfile(row, label, access.role !== "viewer"),
    role: access.role,
    counts: {
      activeMembers: Number(members[0]?.value ?? 0),
      pendingInvitations: Number(invitations[0]?.value ?? 0),
      applications: Number(applicationCount[0]?.value ?? 0),
      openTasks: Number(openTasks[0]?.value ?? 0),
    },
    can: {
      edit: hasOrganisationPermission(access.role, "organisation:edit"),
      manageMembers: hasOrganisationPermission(
        access.role,
        "organisation:manage_members",
      ),
      viewBilling: hasOrganisationPermission(access.role, "organisation:billing_view"),
      viewReports: hasOrganisationPermission(access.role, "organisation:view_reports"),
      viewAudit: hasOrganisationPermission(access.role, "organisation:view_audit"),
      transferOwnership: hasOrganisationPermission(
        access.role,
        "organisation:transfer_ownership",
      ),
    },
  };
}

export interface UpdateOrganisationInput {
  readonly legalName?: string | undefined;
  readonly displayName?: string | undefined;
  readonly organisationTypeSlug?: string | undefined;
  readonly countryCode?: string | undefined;
  readonly websiteUrl?: string | null | undefined;
  readonly sectorSlug?: string | null | undefined;
  readonly sizeCategory?: OrganisationSize | null | undefined;
  readonly description?: string | null | undefined;
  readonly registrationStatus?: RegistrationStatus | undefined;
  readonly registrationIdentifier?: string | null | undefined;
}

/**
 * Updates the profile. Only supplied fields change. The audit event records
 * which fields changed, never their values, so a registration identifier or
 * address cannot leak through the audit trail.
 */
export async function updateOrganisationProfile(
  db: Database,
  actor: Actor,
  organisationId: string,
  input: UpdateOrganisationInput,
): Promise<OrganisationProfile> {
  await requireOrganisationPermission(db, actor, organisationId, "organisation:edit");
  const current = await findOrganisationById(db, actor, organisationId);
  if (!current) throw new AppError("Organisation not found.", { code: "NOT_FOUND" });

  const changes: Record<string, unknown> = {};
  if (input.legalName !== undefined) {
    changes.legalName = assertText(input.legalName, "Legal name", 200);
  }
  if (input.displayName !== undefined) {
    changes.displayName = assertText(input.displayName, "Display name", 200);
  }
  if (input.organisationTypeSlug !== undefined) {
    await typeName(db, input.organisationTypeSlug);
    changes.organisationTypeSlug = input.organisationTypeSlug;
  }
  if (input.countryCode !== undefined) {
    changes.countryCode = input.countryCode.toUpperCase();
  }
  if (input.websiteUrl !== undefined)
    changes.websiteUrl = cleanOptional(input.websiteUrl);
  if (input.sectorSlug !== undefined)
    changes.sectorSlug = cleanOptional(input.sectorSlug);
  if (input.sizeCategory !== undefined) changes.sizeCategory = input.sizeCategory;
  if (input.description !== undefined)
    changes.description = cleanOptional(input.description);
  if (input.registrationStatus !== undefined) {
    changes.registrationStatus = input.registrationStatus;
  }
  if (input.registrationIdentifier !== undefined) {
    changes.registrationIdentifier = cleanOptional(input.registrationIdentifier);
  }

  if (Object.keys(changes).length === 0) {
    const label = await typeName(db, current.organisationTypeSlug);
    return toProfile(current, label, true);
  }

  const [row] = await db
    .update(organisations)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(organisations.id, organisationId))
    .returning();
  if (!row) throw new AppError("Organisation not found.", { code: "NOT_FOUND" });

  await recordAuditEvent(db, {
    eventType: "organisation.profile_updated",
    entityType: "organisation",
    entityId: organisationId,
    organisationId,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { fields: Object.keys(changes).sort() },
  });

  return toProfile(row, await typeName(db, row.organisationTypeSlug), true);
}

export interface OrganisationOption {
  readonly slug: string;
  readonly name: string;
}

export async function listOrganisationTypes(db: Database): Promise<OrganisationOption[]> {
  return db
    .select({ slug: organisationTypes.slug, name: organisationTypes.name })
    .from(organisationTypes)
    .orderBy(asc(organisationTypes.name));
}

export interface FinancialTotals {
  readonly currencyCode: string;
  readonly requestedMinor: number;
  readonly offeredMinor: number;
  readonly acceptedMinor: number;
  readonly declinedMinor: number;
  readonly plannedMinor: number;
  readonly confirmedMinor: number;
  readonly receivedMinor: number;
}

export interface OrganisationReport {
  readonly organisationId: string;
  readonly generatedAt: string;
  readonly applications: {
    readonly total: number;
    readonly byStatus: readonly { readonly status: string; readonly count: number }[];
  };
  readonly tasks: { readonly open: number; readonly done: number };
  /** Financial figures are absent unless the caller may see billing. */
  readonly finances: readonly FinancialTotals[] | null;
  readonly financialsVisible: boolean;
  readonly notes: readonly string[];
}

/**
 * Organisation reporting, derived only from stored rows.
 *
 * Requested, offered, awarded and disbursed money are kept apart; they are
 * never added into a single "funding secured" figure. Currencies are never
 * combined, because no exchange rate is agreed.
 */
export async function getOrganisationReport(
  db: Database,
  actor: Actor,
  organisationId: string,
): Promise<OrganisationReport> {
  const access = await requireOrganisationPermission(
    db,
    actor,
    organisationId,
    "organisation:view_reports",
  );

  const [statusRows, taskRows] = await Promise.all([
    db
      .select({ status: applications.status, value: count() })
      .from(applications)
      .where(eq(applications.ownerOrganisationId, organisationId))
      .groupBy(applications.status),
    db
      .select({ status: applicationTasks.status, value: count() })
      .from(applicationTasks)
      .innerJoin(applications, eq(applications.id, applicationTasks.applicationId))
      .where(eq(applications.ownerOrganisationId, organisationId))
      .groupBy(applicationTasks.status),
  ]);

  const total = statusRows.reduce((sum, row) => sum + Number(row.value), 0);
  const tasks = {
    open: Number(taskRows.find((row) => row.status === "open")?.value ?? 0),
    done: Number(taskRows.find((row) => row.status === "done")?.value ?? 0),
  };

  const financialsVisible = hasOrganisationPermission(
    access.role,
    "organisation:billing_view",
  );

  if (!financialsVisible) {
    return {
      organisationId,
      generatedAt: new Date().toISOString(),
      applications: {
        total,
        byStatus: statusRows.map((row) => ({
          status: row.status,
          count: Number(row.value),
        })),
      },
      tasks,
      finances: null,
      financialsVisible: false,
      notes: ["Financial figures require billing permission."],
    };
  }

  const [requested, awards, disbursements] = await Promise.all([
    db
      .select({
        currencyCode: applicationFundingRequests.currencyCode,
        total: sql<string>`coalesce(sum(${applicationFundingRequests.requestedAmountMinor}), 0)`,
      })
      .from(applicationFundingRequests)
      .innerJoin(
        applications,
        eq(applications.id, applicationFundingRequests.applicationId),
      )
      .where(eq(applications.ownerOrganisationId, organisationId))
      .groupBy(applicationFundingRequests.currencyCode),
    db
      .select({
        currencyCode: applicationAwards.currencyCode,
        status: applicationAwards.status,
        total: sql<string>`coalesce(sum(${applicationAwards.amountMinor}), 0)`,
      })
      .from(applicationAwards)
      .innerJoin(applications, eq(applications.id, applicationAwards.applicationId))
      .where(eq(applications.ownerOrganisationId, organisationId))
      .groupBy(applicationAwards.currencyCode, applicationAwards.status),
    db
      .select({
        currencyCode: applicationAwards.currencyCode,
        status: applicationDisbursements.status,
        total: sql<string>`coalesce(sum(${applicationDisbursements.amountMinor}), 0)`,
      })
      .from(applicationDisbursements)
      .innerJoin(
        applicationAwards,
        eq(applicationAwards.id, applicationDisbursements.awardId),
      )
      .innerJoin(applications, eq(applications.id, applicationAwards.applicationId))
      .where(eq(applications.ownerOrganisationId, organisationId))
      .groupBy(applicationAwards.currencyCode, applicationDisbursements.status),
  ]);

  const currencies = new Set<string>();
  for (const row of requested) if (row.currencyCode) currencies.add(row.currencyCode);
  for (const row of awards) currencies.add(row.currencyCode);
  for (const row of disbursements) currencies.add(row.currencyCode);

  const finances: FinancialTotals[] = [...currencies].sort().map((currencyCode) => ({
    currencyCode,
    requestedMinor: Number(
      requested.find((row) => row.currencyCode === currencyCode)?.total ?? 0,
    ),
    offeredMinor: Number(
      awards.find((row) => row.currencyCode === currencyCode && row.status === "offered")
        ?.total ?? 0,
    ),
    acceptedMinor: Number(
      awards.find((row) => row.currencyCode === currencyCode && row.status === "accepted")
        ?.total ?? 0,
    ),
    declinedMinor: Number(
      awards.find((row) => row.currencyCode === currencyCode && row.status === "declined")
        ?.total ?? 0,
    ),
    plannedMinor: Number(
      disbursements.find(
        (row) => row.currencyCode === currencyCode && row.status === "planned",
      )?.total ?? 0,
    ),
    confirmedMinor: Number(
      disbursements.find(
        (row) => row.currencyCode === currencyCode && row.status === "confirmed",
      )?.total ?? 0,
    ),
    receivedMinor: Number(
      disbursements.find(
        (row) => row.currencyCode === currencyCode && row.status === "received",
      )?.total ?? 0,
    ),
  }));

  return {
    organisationId,
    generatedAt: new Date().toISOString(),
    applications: {
      total,
      byStatus: statusRows.map((row) => ({
        status: row.status,
        count: Number(row.value),
      })),
    },
    tasks,
    finances,
    financialsVisible: true,
    notes: [
      "Requested, offered, awarded and disbursed amounts are separate figures.",
      "Currencies are reported separately; no exchange rate is applied.",
      "Only confirmed disbursements count as money received.",
    ],
  };
}

/** Applications an organisation owns, for the workspace list. */
export async function listOrganisationApplications(
  db: Database,
  actor: Actor,
  organisationId: string,
): Promise<
  readonly {
    readonly id: string;
    readonly status: string;
    readonly reference: string | null;
    readonly opportunityTitle: string | null;
    readonly updatedAt: string;
  }[]
> {
  await requireOrganisationView(db, actor, organisationId);
  const rows = await db
    .select({
      id: applications.id,
      status: applications.status,
      reference: applications.reference,
      opportunityTitle: opportunities.title,
      updatedAt: applications.updatedAt,
    })
    .from(applications)
    .innerJoin(opportunities, eq(opportunities.id, applications.opportunityId))
    .where(eq(applications.ownerOrganisationId, organisationId))
    .orderBy(sql`${applications.updatedAt} desc`)
    .limit(50);
  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    reference: row.reference,
    opportunityTitle: row.opportunityTitle,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/** Members visible on the workspace overview. */
export async function listOrganisationMembersForWorkspace(
  db: Database,
  actor: Actor,
  organisationId: string,
): Promise<
  readonly {
    readonly membershipId: string;
    readonly userId: string | null;
    readonly invitedEmail: string | null;
    readonly role: OrganisationRole;
    readonly status: string;
    readonly joinedAt: string | null;
  }[]
> {
  await requireOrganisationView(db, actor, organisationId);
  const rows = await db
    .select()
    .from(organisationMemberships)
    .where(eq(organisationMemberships.organisationId, organisationId))
    .orderBy(asc(organisationMemberships.createdAt));
  return rows.map((row) => ({
    membershipId: row.id,
    userId: row.userId,
    invitedEmail: row.invitedEmail,
    role: row.role,
    status: row.status,
    joinedAt: row.joinedAt?.toISOString() ?? null,
  }));
}
