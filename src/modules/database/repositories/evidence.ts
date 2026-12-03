import "server-only";

import { asc, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  denyPrivate,
  isSystemContext,
  requireSystemContext,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import {
  opportunities,
  opportunitySourceChecks,
  opportunitySources,
  type EvidenceSourceType,
  type OpportunitySource,
  type OpportunitySourceCheck,
  type SourceCheckOutcome,
} from "../schema";

/**
 * Evidence is part of an opportunity's private record until the opportunity is
 * PUBLISHED. Users may read the evidence of a published opportunity; the rest
 * of the pipeline is internal.
 */
async function requireEvidenceAccess(
  db: Database,
  context: AccessContext,
  opportunityId: string,
): Promise<void> {
  if (isSystemContext(context)) return;
  const [row] = await db
    .select({ status: opportunities.status })
    .from(opportunities)
    .where(eq(opportunities.id, opportunityId))
    .limit(1);
  if (!row || row.status !== "published") denyPrivate();
}

export interface AddSourceInput {
  readonly opportunityId: string;
  readonly sourceUrl: string;
  readonly sourceTitle: string;
  readonly sourceType: EvidenceSourceType;
  readonly retrievedAt?: Date;
  readonly lastCheckedAt?: Date;
  readonly contentSha256?: string | null;
}

export async function addSource(
  db: Database,
  context: AccessContext,
  input: AddSourceInput,
): Promise<OpportunitySource> {
  requireSystemContext(context, ["admin_console"]);

  const now = new Date();
  const [row] = await db
    .insert(opportunitySources)
    .values({
      opportunityId: input.opportunityId,
      sourceUrl: input.sourceUrl,
      sourceTitle: input.sourceTitle.trim(),
      sourceType: input.sourceType,
      retrievedAt: input.retrievedAt ?? now,
      lastCheckedAt: input.lastCheckedAt ?? input.retrievedAt ?? now,
      contentSha256: input.contentSha256 ?? null,
    })
    .returning();

  if (!row) throw new AppError("Source insert returned no row.", { code: "INTERNAL" });
  return row;
}

export async function listSources(
  db: Database,
  context: AccessContext,
  opportunityId: string,
): Promise<OpportunitySource[]> {
  await requireEvidenceAccess(db, context, opportunityId);

  return db
    .select()
    .from(opportunitySources)
    .where(eq(opportunitySources.opportunityId, opportunityId))
    .orderBy(desc(opportunitySources.createdAt));
}

export async function listSourceChecks(
  db: Database,
  context: AccessContext,
  sourceId: string,
): Promise<OpportunitySourceCheck[]> {
  const [source] = await db
    .select({ opportunityId: opportunitySources.opportunityId })
    .from(opportunitySources)
    .where(eq(opportunitySources.id, sourceId))
    .limit(1);
  if (!source) denyPrivate();
  await requireEvidenceAccess(db, context, source.opportunityId);

  return db
    .select()
    .from(opportunitySourceChecks)
    .where(eq(opportunitySourceChecks.sourceId, sourceId))
    .orderBy(asc(opportunitySourceChecks.checkedAt));
}

/**
 * Records the outcome of a re-check. A source that has changed or become
 * unreachable is downgraded so a stale citation cannot keep an opportunity
 * looking verified.
 */
export async function recordSourceCheck(
  db: Database,
  context: AccessContext,
  input: {
    sourceId: string;
    outcome: SourceCheckOutcome;
    httpStatus?: number | null;
    contentSha256?: string | null;
    note?: string | null;
    checkedAt?: Date;
  },
): Promise<OpportunitySourceCheck> {
  requireSystemContext(context, ["admin_console", "background_job"]);

  return db.transaction(async (tx) => {
    const checkedAt = input.checkedAt ?? new Date();
    const [check] = await tx
      .insert(opportunitySourceChecks)
      .values({
        sourceId: input.sourceId,
        checkedAt,
        outcome: input.outcome,
        httpStatus: input.httpStatus ?? null,
        contentSha256: input.contentSha256 ?? null,
        note: input.note ?? null,
      })
      .returning();

    if (!check)
      throw new AppError("Source check insert returned no row.", { code: "INTERNAL" });

    await tx
      .update(opportunitySources)
      .set({
        lastCheckedAt: checkedAt,
        ...(input.outcome === "unreachable" ? { status: "unreachable" as const } : {}),
        ...(input.outcome === "changed" ? { status: "stale" as const } : {}),
      })
      .where(eq(opportunitySources.id, input.sourceId));

    return check;
  });
}

/** Only a named human reviewer can accept evidence. */
export async function acceptSource(
  db: Database,
  context: AccessContext,
  input: { sourceId: string; reviewerUserId: string; note?: string | null },
): Promise<OpportunitySource> {
  requireSystemContext(context, ["admin_console"]);

  const [row] = await db
    .update(opportunitySources)
    .set({
      status: "accepted",
      reviewerUserId: input.reviewerUserId,
      reviewedAt: new Date(),
      reviewerNote: input.note ?? null,
    })
    .where(eq(opportunitySources.id, input.sourceId))
    .returning();

  if (!row) throw new AppError("Source not found.", { code: "NOT_FOUND" });
  return row;
}

export async function rejectSource(
  db: Database,
  context: AccessContext,
  input: { sourceId: string; reviewerUserId: string; note?: string | null },
): Promise<OpportunitySource> {
  requireSystemContext(context, ["admin_console"]);

  const [row] = await db
    .update(opportunitySources)
    .set({
      status: "rejected",
      reviewerUserId: input.reviewerUserId,
      reviewedAt: new Date(),
      reviewerNote: input.note ?? null,
    })
    .where(eq(opportunitySources.id, input.sourceId))
    .returning();

  if (!row) throw new AppError("Source not found.", { code: "NOT_FOUND" });
  return row;
}
