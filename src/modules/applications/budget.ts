import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import type { Database } from "@/modules/database/client";
import { recordAuditEvent } from "@/modules/database/repositories/audit";
import {
  applicationBudgetItems,
  applicationFundingRequests,
  type BudgetContribution,
} from "@/modules/database/schema";

import { assertApplicantMayEdit, requireApplication } from "./access";
import { assertAmountMinor, multiplyQuantity, budgetTotals } from "./money";

/**
 * Budget and funding request.
 *
 * The total of a line is computed from quantity and unit cost in integer minor
 * units, never typed by hand, so a budget cannot disagree with itself. The
 * requested amount is stored separately from the line totals because a funder
 * may cap what an applicant asks for.
 */

const MAX_LABEL = 200;

export interface SaveFundingRequestInput {
  readonly applicationId: string;
  readonly amountMinor: number | null;
  readonly currencyCode: string | null;
  readonly notes?: string | null;
}

export async function saveFundingRequest(
  db: Database,
  actor: Actor,
  input: SaveFundingRequestInput,
): Promise<void> {
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    "finance",
  );
  assertApplicantMayEdit(application);

  if (input.amountMinor !== null)
    assertAmountMinor(input.amountMinor, "requested amount");
  if (input.currencyCode !== null && !/^[A-Z]{3}$/.test(input.currencyCode)) {
    throw new AppError("Use a three-letter currency code.", { code: "BAD_REQUEST" });
  }
  if ((input.amountMinor === null) !== (input.currencyCode === null)) {
    throw new AppError("An amount and a currency must be given together.", {
      code: "BAD_REQUEST",
    });
  }

  const [existing] = await db
    .select({ id: applicationFundingRequests.id })
    .from(applicationFundingRequests)
    .where(eq(applicationFundingRequests.applicationId, input.applicationId))
    .limit(1);

  if (existing) {
    await db
      .update(applicationFundingRequests)
      .set({
        requestedAmountMinor: input.amountMinor,
        currencyCode: input.currencyCode,
        notes: input.notes?.trim() || null,
        updatedAt: new Date(),
      })
      .where(eq(applicationFundingRequests.id, existing.id));
  } else {
    await db.insert(applicationFundingRequests).values({
      applicationId: input.applicationId,
      requestedAmountMinor: input.amountMinor,
      currencyCode: input.currencyCode,
      notes: input.notes?.trim() || null,
    });
  }
}

export interface BudgetItemInput {
  readonly applicationId: string;
  /** Omit to create a new line; supply to replace an existing one. */
  readonly itemId?: string | undefined;
  readonly label: string;
  readonly description?: string | null | undefined;
  readonly justification?: string | null | undefined;
  readonly quantity: string;
  readonly unitCostMinor: number;
  readonly contribution?: BudgetContribution | undefined;
  readonly notes?: string | null | undefined;
  readonly position?: number | undefined;
}

export async function saveBudgetItem(
  db: Database,
  actor: Actor,
  input: BudgetItemInput,
): Promise<{ readonly id: string; readonly totalMinor: number }> {
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    "finance",
  );
  assertApplicantMayEdit(application);

  const label = input.label.trim();
  if (label === "") throw new AppError("Name the budget line.", { code: "BAD_REQUEST" });
  if (label.length > MAX_LABEL) {
    throw new AppError("That line name is too long.", { code: "BAD_REQUEST" });
  }
  assertAmountMinor(input.unitCostMinor, "unit cost");
  const totalMinor = multiplyQuantity(input.unitCostMinor, input.quantity);

  const values = {
    label,
    description: input.description?.trim() || null,
    justification: input.justification?.trim() || null,
    quantity: input.quantity,
    unitCostMinor: input.unitCostMinor,
    totalMinor,
    contribution: input.contribution ?? "requested",
    notes: input.notes?.trim() || null,
    updatedAt: new Date(),
  };

  if (input.itemId) {
    const [existing] = await db
      .select({ id: applicationBudgetItems.id })
      .from(applicationBudgetItems)
      .where(
        and(
          eq(applicationBudgetItems.id, input.itemId),
          eq(applicationBudgetItems.applicationId, input.applicationId),
        ),
      )
      .limit(1);
    if (!existing) throw new AppError("Budget line not found.", { code: "NOT_FOUND" });

    await db
      .update(applicationBudgetItems)
      .set(values)
      .where(eq(applicationBudgetItems.id, input.itemId));
    return { id: input.itemId, totalMinor };
  }

  const [created] = await db
    .insert(applicationBudgetItems)
    .values({
      applicationId: input.applicationId,
      position: input.position ?? 0,
      ...values,
    })
    .returning({ id: applicationBudgetItems.id });
  if (!created)
    throw new AppError("Budget line insert returned no row.", { code: "INTERNAL" });

  await recordAuditEvent(db, {
    eventType: "application.budget_line_added",
    entityType: "application",
    entityId: input.applicationId,
    actorType: "user",
    actorUserId: actor.userId,
    metadata: { itemId: created.id, totalMinor },
  });

  return { id: created.id, totalMinor };
}

export async function deleteBudgetItem(
  db: Database,
  actor: Actor,
  input: { readonly applicationId: string; readonly itemId: string },
): Promise<void> {
  const { application } = await requireApplication(
    db,
    actor,
    input.applicationId,
    "finance",
  );
  assertApplicantMayEdit(application);

  const deleted = await db
    .delete(applicationBudgetItems)
    .where(
      and(
        eq(applicationBudgetItems.id, input.itemId),
        eq(applicationBudgetItems.applicationId, input.applicationId),
      ),
    )
    .returning({ id: applicationBudgetItems.id });

  if (deleted.length === 0)
    throw new AppError("Budget line not found.", { code: "NOT_FOUND" });
}

export interface BudgetSnapshot {
  readonly requestedAmountMinor: number | null;
  readonly currencyCode: string | null;
  readonly lines: readonly {
    readonly id: string;
    readonly label: string;
    readonly quantity: string;
    readonly unitCostMinor: number;
    readonly totalMinor: number;
    readonly contribution: BudgetContribution;
  }[];
  readonly totals: ReturnType<typeof budgetTotals>;
}

export async function getBudget(
  db: Database,
  actor: Actor,
  applicationId: string,
): Promise<BudgetSnapshot> {
  await requireApplication(db, actor, applicationId, "read");

  const [request] = await db
    .select()
    .from(applicationFundingRequests)
    .where(eq(applicationFundingRequests.applicationId, applicationId))
    .limit(1);
  const lines = await db
    .select()
    .from(applicationBudgetItems)
    .where(eq(applicationBudgetItems.applicationId, applicationId))
    .orderBy(asc(applicationBudgetItems.position));

  return {
    requestedAmountMinor: request?.requestedAmountMinor ?? null,
    currencyCode: request?.currencyCode ?? null,
    lines: lines.map((line) => ({
      id: line.id,
      label: line.label,
      quantity: line.quantity,
      unitCostMinor: line.unitCostMinor,
      totalMinor: line.totalMinor,
      contribution: line.contribution,
    })),
    totals: budgetTotals(lines),
  };
}
