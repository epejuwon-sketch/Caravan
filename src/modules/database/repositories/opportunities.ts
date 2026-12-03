import "server-only";

import { and, asc, desc, eq, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  denyPrivate,
  isSystemContext,
  requireSystemContext,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import {
  fundingProviders,
  opportunityCategories,
  opportunityCountries,
  opportunityStatusHistory,
  opportunities,
  type GeographicScope,
  type Opportunity,
  type OpportunityStatus,
  type OpportunityType,
} from "../schema";

export interface CreateOpportunityInput {
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly description: string;
  readonly providerId: string;
  readonly opportunityType: OpportunityType;
  readonly opensAt?: Date | null;
  readonly closesAt?: Date | null;
  readonly deadlineTimezone?: string;
  readonly fundingMinMinor?: number | null;
  readonly fundingMaxMinor?: number | null;
  readonly currencyCode?: string | null;
  readonly geographicScope?: GeographicScope;
  readonly applicationUrl?: string | null;
  readonly informationUrl?: string | null;
  readonly categorySlugs?: readonly string[];
  readonly countryCodes?: readonly string[];
}

/**
 * Creates a DRAFT opportunity with its categories and country coverage.
 * Draft is the only status this function will write: publication goes through
 * `transitionOpportunityStatus` so the history and evidence rules apply.
 */
export async function createOpportunity(
  db: Database,
  context: AccessContext,
  input: CreateOpportunityInput,
): Promise<Opportunity> {
  requireSystemContext(context, ["admin_console", "background_job"]);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(opportunities)
      .values({
        slug: input.slug,
        title: input.title.trim(),
        summary: input.summary.trim(),
        description: input.description.trim(),
        providerId: input.providerId,
        opportunityType: input.opportunityType,
        status: "draft",
        opensAt: input.opensAt ?? null,
        closesAt: input.closesAt ?? null,
        ...(input.deadlineTimezone ? { deadlineTimezone: input.deadlineTimezone } : {}),
        fundingMinMinor: input.fundingMinMinor ?? null,
        fundingMaxMinor: input.fundingMaxMinor ?? null,
        currencyCode: input.currencyCode ?? null,
        ...(input.geographicScope ? { geographicScope: input.geographicScope } : {}),
        applicationUrl: input.applicationUrl ?? null,
        informationUrl: input.informationUrl ?? null,
      })
      .returning();

    if (!row)
      throw new AppError("Opportunity insert returned no row.", { code: "INTERNAL" });

    const categories = [...new Set(input.categorySlugs ?? [])];
    if (categories.length > 0) {
      await tx
        .insert(opportunityCategories)
        .values(
          categories.map((categorySlug) => ({ opportunityId: row.id, categorySlug })),
        );
    }

    const countries = [...new Set(input.countryCodes ?? [])];
    if (countries.length > 0) {
      await tx
        .insert(opportunityCountries)
        .values(countries.map((countryCode) => ({ opportunityId: row.id, countryCode })));
    }

    return row;
  });
}

/**
 * Drafts and records under review are private. A user actor sees only a
 * PUBLISHED row; anything else is reported as missing.
 */
export async function findOpportunityById(
  db: Database,
  context: AccessContext,
  opportunityId: string,
): Promise<Opportunity | undefined> {
  const [row] = await db
    .select()
    .from(opportunities)
    .where(eq(opportunities.id, opportunityId))
    .limit(1);

  if (!row) return undefined;
  if (!isSystemContext(context) && row.status !== "published") denyPrivate();
  return row;
}

export async function findOpportunityBySlug(
  db: Database,
  context: AccessContext,
  slug: string,
): Promise<Opportunity | undefined> {
  const [row] = await db
    .select()
    .from(opportunities)
    .where(eq(opportunities.slug, slug))
    .limit(1);

  if (!row) return undefined;
  if (!isSystemContext(context) && row.status !== "published") denyPrivate();
  return row;
}

export interface PublishedOpportunitySummary {
  readonly id: string;
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly providerName: string;
  readonly opportunityType: OpportunityType;
  readonly closesAt: Date | null;
  readonly currencyCode: string | null;
  readonly fundingMinMinor: number | null;
  readonly fundingMaxMinor: number | null;
  readonly publishedAt: Date | null;
}

export interface ListPublishedOptions {
  readonly limit?: number;
  readonly offset?: number;
  readonly categorySlug?: string;
  readonly countryCode?: string;
  readonly closingAfter?: Date;
}

/**
 * Public listing. Only PUBLISHED rows are returned, the page size is clamped,
 * and ordering is stable (`publishedAt` then `id`) so pagination cannot repeat
 * or skip rows.
 */
export async function listPublishedOpportunities(
  db: Database,
  options: ListPublishedOptions = {},
): Promise<PublishedOpportunitySummary[]> {
  const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
  const offset = Math.max(options.offset ?? 0, 0);

  const conditions = [eq(opportunities.status, "published")];
  if (options.closingAfter) {
    conditions.push(
      sql`${opportunities.closesAt} >= ${options.closingAfter.toISOString()}`,
    );
  }
  if (options.categorySlug) {
    conditions.push(
      sql`exists (select 1 from ${opportunityCategories} c where c.opportunity_id = ${opportunities.id} and c.category_slug = ${options.categorySlug})`,
    );
  }
  if (options.countryCode) {
    conditions.push(
      sql`exists (select 1 from ${opportunityCountries} c where c.opportunity_id = ${opportunities.id} and c.country_code = ${options.countryCode})`,
    );
  }

  return db
    .select({
      id: opportunities.id,
      slug: opportunities.slug,
      title: opportunities.title,
      summary: opportunities.summary,
      providerName: fundingProviders.displayName,
      opportunityType: opportunities.opportunityType,
      closesAt: opportunities.closesAt,
      currencyCode: opportunities.currencyCode,
      fundingMinMinor: opportunities.fundingMinMinor,
      fundingMaxMinor: opportunities.fundingMaxMinor,
      publishedAt: opportunities.publishedAt,
    })
    .from(opportunities)
    .innerJoin(fundingProviders, eq(fundingProviders.id, opportunities.providerId))
    .where(and(...conditions))
    .orderBy(desc(opportunities.publishedAt), asc(opportunities.id))
    .limit(limit)
    .offset(offset);
}

/**
 * Workflow edges. Authorisation (who may make a move) is an admin-stage
 * concern; this map only prevents structurally invalid jumps such as
 * DRAFT -> PUBLISHED.
 */
const ALLOWED_TRANSITIONS: Record<OpportunityStatus, readonly OpportunityStatus[]> = {
  draft: ["pending_review", "rejected", "archived"],
  pending_review: ["verified", "rejected", "draft"],
  verified: ["published", "rejected", "archived"],
  published: ["expired", "archived"],
  rejected: ["draft", "archived"],
  expired: ["archived"],
  archived: ["draft"],
};

export function isTransitionAllowed(
  from: OpportunityStatus,
  to: OpportunityStatus,
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export interface TransitionOpportunityInput {
  readonly opportunityId: string;
  readonly toStatus: OpportunityStatus;
  readonly actorType: "user" | "system" | "automation";
  readonly actorUserId?: string | null;
  readonly evidenceId?: string | null;
  readonly reason?: string | null;
}

/**
 * Applies a status change and appends the history row in one transaction.
 * Database rules reject VERIFIED/PUBLISHED without a human actor and reject
 * PUBLISHED without accepted source evidence.
 */
export async function transitionOpportunityStatus(
  db: Database,
  context: AccessContext,
  input: TransitionOpportunityInput,
): Promise<Opportunity> {
  requireSystemContext(context, ["admin_console"]);

  return db.transaction(async (tx) => {
    const [current] = await tx
      .select()
      .from(opportunities)
      .where(eq(opportunities.id, input.opportunityId))
      .for("update");

    if (!current) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
    if (current.status === input.toStatus) {
      throw new AppError(`Opportunity is already ${input.toStatus}.`, {
        code: "CONFLICT",
      });
    }
    if (!isTransitionAllowed(current.status, input.toStatus)) {
      throw new AppError(
        `Cannot move an opportunity from ${current.status} to ${input.toStatus}.`,
        {
          code: "CONFLICT",
        },
      );
    }

    const now = new Date();
    const publishedAt =
      input.toStatus === "published" ? (current.publishedAt ?? now) : current.publishedAt;

    const [updated] = await tx
      .update(opportunities)
      .set({
        status: input.toStatus,
        publishedAt,
        archivedAt: input.toStatus === "archived" ? (current.archivedAt ?? now) : null,
      })
      .where(eq(opportunities.id, input.opportunityId))
      .returning();

    if (!updated)
      throw new AppError("Opportunity update returned no row.", { code: "INTERNAL" });

    await tx.insert(opportunityStatusHistory).values({
      opportunityId: input.opportunityId,
      fromStatus: current.status,
      toStatus: input.toStatus,
      actorType: input.actorType,
      actorUserId: input.actorUserId ?? null,
      evidenceId: input.evidenceId ?? null,
      reason: input.reason ?? null,
    });

    return updated;
  });
}

/** Marks published opportunities whose deadline has passed as EXPIRED. */
export async function expireDueOpportunities(
  db: Database,
  context: AccessContext,
  now: Date = new Date(),
): Promise<number> {
  requireSystemContext(context, ["background_job"]);

  return db.transaction(async (tx) => {
    const due = await tx
      .select({ id: opportunities.id })
      .from(opportunities)
      .where(
        and(
          eq(opportunities.status, "published"),
          sql`${opportunities.closesAt} is not null`,
          sql`${opportunities.closesAt} < ${now.toISOString()}`,
        ),
      )
      .for("update");

    for (const row of due) {
      await tx
        .update(opportunities)
        .set({ status: "expired" })
        .where(eq(opportunities.id, row.id));
      await tx.insert(opportunityStatusHistory).values({
        opportunityId: row.id,
        fromStatus: "published",
        toStatus: "expired",
        actorType: "system",
        reason: "closing date passed",
      });
    }

    return due.length;
  });
}
