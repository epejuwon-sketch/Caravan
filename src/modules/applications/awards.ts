import "server-only";

import { asc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  applicationAwards,
  applicationDisbursements,
  type ApplicationAward,
  type DisbursementStatus,
} from "@/modules/database/schema";

import { requireApplication } from "./access";
import { assertAmountMinor, disbursementTotals } from "./money";

/**
 * Awards and disbursements.
 *
 * An award is recorded only when the applicant or a reviewer holds evidence of
 * it, and the evidence note is mandatory. An award the applicant recorded stays
 * `unverified` until a reviewer marks it reviewed, so "we were told we won" and
 * "a reviewer checked the award letter" never look the same.
 *
 * Money is tracked in three separate sums — planned, confirmed, received —
 * because a promised instalment is not money in the bank.
 */

const MAX_REFERENCE = 120;

export interface RecordAwardInput {
  readonly applicationId: string;
  readonly amountMinor: number;
  readonly currencyCode: string;
  readonly awardedAt: Date;
  readonly evidenceNote: string;
  readonly funderReference?: string | null | undefined;
  readonly conditions?: string | null | undefined;
  readonly reportingObligations?: string | null | undefined;
}

export async function recordAward(
  db: Database,
  actor: Actor,
  input: RecordAwardInput,
): Promise<ApplicationAward> {
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    "finance",
  );

  if (application.status !== "awarded" && application.status !== "offer_received") {
    throw new AppError(
      "An award can only be recorded once the application is at offer or awarded stage.",
      { code: "CONFLICT" },
    );
  }

  assertAmountMinor(input.amountMinor, "award amount");
  if (input.amountMinor === 0) {
    throw new AppError("An award must be greater than zero.", { code: "BAD_REQUEST" });
  }
  if (!/^[A-Z]{3}$/.test(input.currencyCode)) {
    throw new AppError("Use a three-letter currency code.", { code: "BAD_REQUEST" });
  }
  const evidenceNote = input.evidenceNote.trim();
  if (evidenceNote === "") {
    throw new AppError("Describe the evidence for this award.", { code: "BAD_REQUEST" });
  }
  if (input.funderReference && input.funderReference.length > MAX_REFERENCE) {
    throw new AppError("That funder reference is too long.", { code: "BAD_REQUEST" });
  }

  const [existing] = await db
    .select({ id: applicationAwards.id })
    .from(applicationAwards)
    .where(eq(applicationAwards.applicationId, input.applicationId))
    .limit(1);
  if (existing) {
    throw new AppError("An award is already recorded for this application.", {
      code: "CONFLICT",
    });
  }

  const [row] = await db
    .insert(applicationAwards)
    .values({
      applicationId: input.applicationId,
      amountMinor: input.amountMinor,
      currencyCode: input.currencyCode,
      awardedAt: input.awardedAt,
      evidenceNote,
      funderReference: input.funderReference?.trim() || null,
      conditions: input.conditions?.trim() || null,
      reportingObligations: input.reportingObligations?.trim() || null,
    })
    .returning();

  if (!row) throw new AppError("Award insert returned no row.", { code: "INTERNAL" });

  await recordAuditEvent(db, {
    eventType: "application.award_recorded",
    entityType: "application",
    entityId: input.applicationId,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: {
      awardId: row.id,
      amountMinor: row.amountMinor,
      currency: row.currencyCode,
    },
  });

  return row;
}

async function requireAward(
  db: Database,
  actor: Actor,
  applicationId: string,
): Promise<ApplicationAward> {
  await requireApplication(db, actor, applicationId, "finance");
  const [award] = await db
    .select()
    .from(applicationAwards)
    .where(eq(applicationAwards.applicationId, applicationId))
    .limit(1);
  if (!award)
    throw new AppError("No award is recorded for this application.", {
      code: "NOT_FOUND",
    });
  return award;
}

export interface AddDisbursementInput {
  readonly applicationId: string;
  readonly amountMinor: number;
  readonly plannedAt?: Date | null | undefined;
  readonly sequence?: number | undefined;
}

export async function addDisbursement(
  db: Database,
  actor: Actor,
  input: AddDisbursementInput,
): Promise<{ readonly id: string }> {
  const award = await requireAward(db, actor, input.applicationId);
  assertAmountMinor(input.amountMinor, "instalment");
  if (input.amountMinor === 0) {
    throw new AppError("An instalment must be greater than zero.", {
      code: "BAD_REQUEST",
    });
  }

  const existing = await db
    .select({
      amountMinor: applicationDisbursements.amountMinor,
      sequence: applicationDisbursements.sequence,
    })
    .from(applicationDisbursements)
    .where(eq(applicationDisbursements.awardId, award.id));

  const planned = existing.reduce((sum, row) => sum + row.amountMinor, 0);
  if (planned + input.amountMinor > award.amountMinor) {
    throw new AppError("Instalments cannot exceed the recorded award amount.", {
      code: "BAD_REQUEST",
    });
  }

  const sequence =
    input.sequence ?? existing.reduce((max, row) => Math.max(max, row.sequence), 0) + 1;

  const [row] = await db
    .insert(applicationDisbursements)
    .values({
      awardId: award.id,
      sequence,
      amountMinor: input.amountMinor,
      currencyCode: award.currencyCode,
      status: "planned",
      plannedAt: input.plannedAt ?? null,
    })
    .returning({ id: applicationDisbursements.id });

  if (!row)
    throw new AppError("Instalment insert returned no row.", { code: "INTERNAL" });
  return row;
}

const NEXT_DISBURSEMENT_STATUS: Readonly<
  Record<DisbursementStatus, DisbursementStatus | null>
> = {
  planned: "confirmed",
  confirmed: "received",
  received: null,
};

export async function advanceDisbursement(
  db: Database,
  actor: Actor,
  input: {
    readonly applicationId: string;
    readonly disbursementId: string;
    readonly evidenceNote: string;
  },
): Promise<{ readonly status: DisbursementStatus }> {
  const award = await requireAward(db, actor, input.applicationId);

  const [row] = await db
    .select()
    .from(applicationDisbursements)
    .where(eq(applicationDisbursements.id, input.disbursementId))
    .limit(1);
  if (!row || row.awardId !== award.id) {
    throw new AppError("Instalment not found.", { code: "NOT_FOUND" });
  }

  const next = NEXT_DISBURSEMENT_STATUS[row.status];
  if (!next) {
    throw new AppError("This instalment is already recorded as received.", {
      code: "CONFLICT",
    });
  }

  const evidenceNote = input.evidenceNote.trim();
  if (evidenceNote === "") {
    throw new AppError("Describe the evidence for this change.", { code: "BAD_REQUEST" });
  }

  const now = new Date();
  await db
    .update(applicationDisbursements)
    .set({
      status: next,
      confirmedAt: next === "confirmed" ? now : row.confirmedAt,
      receivedAt: next === "received" ? now : null,
      evidenceNote,
      updatedAt: now,
    })
    .where(eq(applicationDisbursements.id, row.id));

  await recordAuditEvent(db, {
    eventType: "application.disbursement_advanced",
    entityType: "application",
    entityId: input.applicationId,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { disbursementId: row.id, from: row.status, to: next },
  });

  return { status: next };
}

export interface AwardView {
  readonly award: ApplicationAward | null;
  readonly disbursements: readonly {
    readonly id: string;
    readonly sequence: number;
    readonly amountMinor: number;
    readonly status: DisbursementStatus;
    readonly plannedAt: Date | null;
    readonly confirmedAt: Date | null;
    readonly receivedAt: Date | null;
    readonly evidenceNote: string | null;
  }[];
  readonly totals: {
    readonly planned: number;
    readonly confirmed: number;
    readonly received: number;
  };
}

export async function getAward(
  db: Database,
  actor: Actor,
  applicationId: string,
): Promise<AwardView> {
  await requireApplication(db, actor, applicationId, "read");
  const [award] = await db
    .select()
    .from(applicationAwards)
    .where(eq(applicationAwards.applicationId, applicationId))
    .limit(1);

  if (!award) return { award: null, disbursements: [], totals: disbursementTotals([]) };

  const rows = await db
    .select()
    .from(applicationDisbursements)
    .where(eq(applicationDisbursements.awardId, award.id))
    .orderBy(asc(applicationDisbursements.sequence));

  return {
    award,
    disbursements: rows.map((row) => ({
      id: row.id,
      sequence: row.sequence,
      amountMinor: row.amountMinor,
      status: row.status,
      plannedAt: row.plannedAt,
      confirmedAt: row.confirmedAt,
      receivedAt: row.receivedAt,
      evidenceNote: row.evidenceNote,
    })),
    totals: disbursementTotals(rows),
  };
}
