import "server-only";

import { asc, desc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import {
  denyPrivate,
  requireSystemContext,
  type AccessContext,
} from "@/modules/auth/access";

import type { Database } from "../client";
import {
  opportunities,
  opportunityEvidence,
  opportunityFundingAmounts,
  opportunitySourceChecks,
  opportunitySources,
  users,
  type EvidenceClaim,
  type EvidenceSourceType,
  type FundingAmountKind,
  type OpportunityEvidence,
  type OpportunitySource,
  type OpportunitySourceCheck,
  type SourceCheckOutcome,
  type SourceReliability,
} from "../schema";

/**
 * Evidence rows are internal even for a published opportunity: they carry the
 * reviewer's identity and note, the source status and the content hash. The
 * public page reads a narrow projection from `findPublishedOpportunityBySlug`
 * (accepted sources only, url/title/type/last-checked), so nothing here is
 * reachable from a request.
 */
function requireEvidenceAccess(context: AccessContext): void {
  requireSystemContext(context, ["admin_console", "background_job"]);
}

/**
 * A reviewer must be a real, active account with a verified email address. The
 * id arrives from internal code, so this guards against a mistyped id, a
 * departed account or a suspended one being recorded as the human who accepted
 * a source.
 */
async function requireEligibleReviewer(
  db: Database,
  reviewerUserId: string,
): Promise<void> {
  const [reviewer] = await db
    .select({
      status: users.status,
      emailVerifiedAt: users.emailVerifiedAt,
      deletedAt: users.deletedAt,
    })
    .from(users)
    .where(eq(users.id, reviewerUserId))
    .limit(1);

  if (!reviewer || reviewer.deletedAt !== null) {
    throw new AppError("Reviewer account not found.", { code: "NOT_FOUND" });
  }
  if (reviewer.status !== "active") {
    throw new AppError("Reviewer account not found.", { code: "NOT_FOUND" });
  }
  if (reviewer.emailVerifiedAt === null) {
    throw new AppError("The reviewer must have a verified email address.", {
      code: "BAD_REQUEST",
    });
  }
}

export interface AddSourceInput {
  readonly opportunityId: string;
  readonly sourceUrl: string;
  readonly canonicalUrl?: string | null;
  readonly sourceTitle: string;
  readonly sourceType: EvidenceSourceType;
  readonly publisherName?: string | null;
  readonly publishedAt?: Date | null;
  readonly reliability?: SourceReliability;
  readonly retrievedAt?: Date;
  readonly lastCheckedAt?: Date;
  readonly contentSha256?: string | null;
  /** Which call on the page, when the page states several. */
  readonly sectionKey?: string;
  readonly sectionLabel?: string | null;
}

export async function addSource(
  db: Database,
  context: AccessContext,
  input: AddSourceInput,
): Promise<OpportunitySource> {
  // Discovery may propose a source, always as `pending`. Acceptance is a
  // separate, reviewer-only call that does not accept a discovery context.
  requireSystemContext(context, ["admin_console", "discovery"]);

  const now = new Date();
  const [row] = await db
    .insert(opportunitySources)
    .values({
      opportunityId: input.opportunityId,
      sourceUrl: input.sourceUrl,
      canonicalUrl: input.canonicalUrl ?? null,
      sourceTitle: input.sourceTitle.trim(),
      sourceType: input.sourceType,
      publisherName: input.publisherName ?? null,
      publishedAt: input.publishedAt ?? null,
      ...(input.reliability ? { reliability: input.reliability } : {}),
      retrievedAt: input.retrievedAt ?? now,
      lastCheckedAt: input.lastCheckedAt ?? input.retrievedAt ?? now,
      contentSha256: input.contentSha256 ?? null,
      sectionKey: input.sectionKey ?? "",
      sectionLabel: input.sectionLabel ?? null,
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
  requireEvidenceAccess(context);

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
  requireEvidenceAccess(context);

  const [source] = await db
    .select({ id: opportunitySources.id })
    .from(opportunitySources)
    .where(eq(opportunitySources.id, sourceId))
    .limit(1);
  if (!source) denyPrivate();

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

    // A failed check is an attempt, not a success. Only `ok` moves the
    // successful timestamps, so a dead link cannot make a record look current.
    const succeeded = input.outcome === "ok";
    const [source] = await tx
      .update(opportunitySources)
      .set({
        lastAttemptedAt: checkedAt,
        ...(succeeded ? { lastCheckedAt: checkedAt, lastSuccessAt: checkedAt } : {}),
        ...(input.outcome === "unreachable" ? { status: "unreachable" as const } : {}),
        ...(input.outcome === "changed" ? { status: "stale" as const } : {}),
      })
      .where(eq(opportunitySources.id, input.sourceId))
      .returning({ opportunityId: opportunitySources.opportunityId });

    if (succeeded && source) {
      await tx
        .update(opportunities)
        .set({ lastSourceCheckedAt: checkedAt })
        .where(eq(opportunities.id, source.opportunityId));
    }

    return check;
  });
}

/**
 * Only a named human reviewer can accept evidence. Acceptance also refreshes
 * the opportunity's `last_source_checked_at`, because a reviewer has just
 * confirmed the source.
 */
export async function acceptSource(
  db: Database,
  context: AccessContext,
  input: { sourceId: string; reviewerUserId: string; note?: string | null },
): Promise<OpportunitySource> {
  requireSystemContext(context, ["admin_console"]);

  return db.transaction(async (tx) => {
    await requireEligibleReviewer(tx, input.reviewerUserId);

    const reviewedAt = new Date();
    const [row] = await tx
      .update(opportunitySources)
      .set({
        status: "accepted",
        reviewerUserId: input.reviewerUserId,
        reviewedAt,
        reviewerNote: input.note ?? null,
      })
      .where(eq(opportunitySources.id, input.sourceId))
      .returning();

    if (!row) throw new AppError("Source not found.", { code: "NOT_FOUND" });

    await tx
      .update(opportunities)
      .set({ lastSourceCheckedAt: reviewedAt })
      .where(eq(opportunities.id, row.opportunityId));

    return row;
  });
}

export async function rejectSource(
  db: Database,
  context: AccessContext,
  input: { sourceId: string; reviewerUserId: string; note?: string | null },
): Promise<OpportunitySource> {
  requireSystemContext(context, ["admin_console"]);

  return db.transaction(async (tx) => {
    await requireEligibleReviewer(tx, input.reviewerUserId);

    const [row] = await tx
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
  });
}

export interface AddEvidenceClaimInput {
  readonly opportunityId: string;
  readonly sourceId: string;
  readonly claim: EvidenceClaim;
  readonly valueText?: string | null;
  readonly excerpt?: string | null;
  readonly excerptStart?: number | null;
  readonly excerptEnd?: number | null;
  readonly sourceLocation?: string | null;
  readonly extractionMethod?: string | null;
  readonly connectorId?: string | null;
  readonly connectorVersion?: string | null;
  readonly retrievedAt?: Date | null;
  readonly capturedAt?: Date;
}

/**
 * Records one claim against one source. The database rejects a source that
 * belongs to a different opportunity, so evidence cannot be attached across
 * records.
 */
export async function addEvidenceClaim(
  db: Database,
  context: AccessContext,
  input: AddEvidenceClaimInput,
): Promise<OpportunityEvidence> {
  requireSystemContext(context, ["admin_console", "discovery"]);

  const [row] = await db
    .insert(opportunityEvidence)
    .values({
      opportunityId: input.opportunityId,
      sourceId: input.sourceId,
      claim: input.claim,
      valueText: input.valueText ?? null,
      excerpt: input.excerpt ?? null,
      excerptStart: input.excerptStart ?? null,
      excerptEnd: input.excerptEnd ?? null,
      sourceLocation: input.sourceLocation ?? null,
      extractionMethod: input.extractionMethod ?? null,
      connectorId: input.connectorId ?? null,
      connectorVersion: input.connectorVersion ?? null,
      retrievedAt: input.retrievedAt ?? null,
      ...(input.capturedAt ? { capturedAt: input.capturedAt } : {}),
    })
    .returning();

  if (!row) throw new AppError("Evidence insert returned no row.", { code: "INTERNAL" });
  return row;
}

/** Evidence is internal: it may contain reviewer notes and draft claims. */
export async function listEvidenceClaims(
  db: Database,
  context: AccessContext,
  opportunityId: string,
): Promise<OpportunityEvidence[]> {
  requireSystemContext(context, ["admin_console", "background_job"]);

  return db
    .select()
    .from(opportunityEvidence)
    .where(eq(opportunityEvidence.opportunityId, opportunityId))
    .orderBy(asc(opportunityEvidence.claim), desc(opportunityEvidence.capturedAt));
}

export interface AddFundingAmountInput {
  readonly opportunityId: string;
  readonly kind: FundingAmountKind;
  /** Money statements set this and `currencyCode`; rate statements set neither. */
  readonly amountMinor?: number | null;
  /** A stated percentage in hundredths of a percent: 6000 is 60%. */
  readonly basisPoints?: number | null;
  readonly currencyCode?: string | null;
  readonly beneficiaryCategory?: string | null;
  readonly qualifier?: string | null;
  readonly period?: string | null;
  readonly awardCount?: number | null;
  /** The named tier this figure belongs to, when the publisher names one. */
  readonly tierLabel?: string | null;
  readonly sourceWording: string;
  readonly evidenceId?: string | null;
  readonly sortOrder?: number;
}

/**
 * Replaces the statement rows of an unpublished draft with what its page states
 * now. The rows are one set: a corrected figure cannot be written while the
 * statement it replaced stays beside it. A published or verified record is
 * refused rather than rewritten.
 */
export async function replaceFundingAmounts(
  db: Database,
  context: AccessContext,
  opportunityId: string,
  rows: readonly Omit<AddFundingAmountInput, "opportunityId">[],
): Promise<void> {
  requireSystemContext(context, ["admin_console"]);

  await db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: opportunities.status })
      .from(opportunities)
      .where(eq(opportunities.id, opportunityId))
      .for("update");

    if (!current) throw new AppError("Opportunity not found.", { code: "NOT_FOUND" });
    if (current.status !== "draft" && current.status !== "rejected") {
      throw new AppError("Only a draft or rejected opportunity can be edited.", {
        code: "CONFLICT",
      });
    }

    await tx
      .delete(opportunityFundingAmounts)
      .where(eq(opportunityFundingAmounts.opportunityId, opportunityId));

    if (rows.length === 0) return;
    await tx.insert(opportunityFundingAmounts).values(
      rows.map((row) => ({
        opportunityId,
        kind: row.kind,
        amountMinor: row.amountMinor ?? null,
        basisPoints: row.basisPoints ?? null,
        currencyCode: row.currencyCode ?? null,
        beneficiaryCategory: row.beneficiaryCategory ?? null,
        qualifier: row.qualifier ?? null,
        period: row.period ?? null,
        awardCount: row.awardCount ?? null,
        tierLabel: row.tierLabel ?? null,
        sourceWording: row.sourceWording,
        evidenceId: row.evidenceId ?? null,
        sortOrder: row.sortOrder ?? 0,
      })),
    );
  });
}

/**
 * Records one funding statement exactly as the publisher worded it. A statement
 * never overwrites the normalised opportunity amounts; the reviewer decides
 * what the figure means before anything is published.
 */
export async function addFundingAmount(
  db: Database,
  context: AccessContext,
  input: AddFundingAmountInput,
): Promise<void> {
  requireSystemContext(context, ["admin_console", "discovery"]);

  await db.insert(opportunityFundingAmounts).values({
    opportunityId: input.opportunityId,
    kind: input.kind,
    amountMinor: input.amountMinor ?? null,
    basisPoints: input.basisPoints ?? null,
    currencyCode: input.currencyCode ?? null,
    beneficiaryCategory: input.beneficiaryCategory ?? null,
    qualifier: input.qualifier ?? null,
    period: input.period ?? null,
    awardCount: input.awardCount ?? null,
    tierLabel: input.tierLabel ?? null,
    sourceWording: input.sourceWording,
    evidenceId: input.evidenceId ?? null,
    sortOrder: input.sortOrder ?? 0,
  });
}
