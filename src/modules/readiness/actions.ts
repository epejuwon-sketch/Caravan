import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";

import { AppError } from "@/lib/errors";
import type { Actor } from "@/modules/auth/actor";
import { requireOrganisationPermission } from "@/modules/authz/organisation";
import type { Database } from "@/modules/database/client";
import {
  applicantActions,
  opportunities,
  type ActionPriority,
  type ActionSource,
  type ActionStatus,
  type ApplicantAction,
} from "@/modules/database/schema";
import { assessOpportunity } from "@/modules/assessment/engine";

import { assessReadiness } from "./service";

/**
 * The action plan.
 *
 * Every action is derived from an eligibility criterion or a readiness
 * requirement that is already stored; nothing is generated from a model and no
 * deadline is invented. When the opportunity states a closing date, an action
 * carries that real date as its due date, otherwise the due date is empty.
 */

export interface ActionPlanRequest {
  readonly organisationId?: string | undefined;
  readonly opportunityId: string;
}

export interface ActionView {
  readonly id: string;
  readonly source: ActionSource;
  readonly reference: string;
  readonly title: string;
  readonly description: string;
  readonly reason: string;
  readonly priority: ActionPriority;
  readonly status: ActionStatus;
  readonly dueAt: Date | null;
  readonly opportunityId: string | null;
}

const CRITERION_LABELS: Readonly<Record<string, string>> = {
  applicant_type: "applicant type",
  geography: "geography",
  organisation_type: "organisation type",
  business_stage: "business stage",
  sector: "sector",
  age: "age",
  revenue: "revenue",
  team_size: "team size",
  registration: "registration status",
  deadline: "closing date",
  funding_amount: "funding amount",
  custom: "stated requirement",
};

function criterionLabel(type: string): string {
  return CRITERION_LABELS[type] ?? type.replaceAll("_", " ");
}

interface DraftAction {
  readonly source: ActionSource;
  readonly reference: string;
  readonly title: string;
  readonly description: string;
  readonly reason: string;
  readonly priority: ActionPriority;
}

export async function buildActionPlan(
  db: Database,
  actor: Actor,
  request: ActionPlanRequest,
): Promise<readonly ActionView[]> {
  const assessment = await assessOpportunity(db, actor, {
    opportunityId: request.opportunityId,
    organisationId: request.organisationId,
  });
  const readiness = await assessReadiness(db, actor, {
    organisationId: request.organisationId,
    opportunityId: request.opportunityId,
  });

  const [opportunity] = await db
    .select({ closesAt: opportunities.closesAt, rolling: opportunities.rollingDeadline })
    .from(opportunities)
    .where(eq(opportunities.id, request.opportunityId))
    .limit(1);
  const statedDeadline =
    opportunity && !opportunity.rolling ? (opportunity.closesAt ?? null) : null;

  const drafts: DraftAction[] = [];

  assessment.criteria.forEach((criterion, index) => {
    if (criterion.result === "not_satisfied") {
      drafts.push({
        source: "eligibility",
        reference: `eligibility:${criterion.criterionId ?? `idx-${index}`}`,
        title: `Meet the ${criterionLabel(criterion.criterionType)} requirement`,
        description: criterion.explanation,
        reason:
          "A required eligibility criterion is not met by the information recorded.",
        priority: "high",
      });
      return;
    }
    if (criterion.result === "unknown") {
      drafts.push({
        source: "eligibility",
        reference: `eligibility:${criterion.criterionId ?? `idx-${index}`}`,
        title: `Add information about ${criterionLabel(criterion.criterionType)}`,
        description: criterion.explanation,
        reason: "The criterion cannot be decided from the information recorded.",
        priority: criterion.requirement === "required" ? "high" : "medium",
      });
    }
  });

  for (const requirement of readiness.requirements) {
    if (requirement.status === "missing") {
      drafts.push({
        source: "readiness",
        reference: `readiness:${requirement.code}`,
        title: `Prepare: ${requirement.name}`,
        description: requirement.explanation,
        reason: requirement.mandatory
          ? "A mandatory readiness item is missing."
          : "An optional readiness item is missing.",
        priority: requirement.mandatory ? "high" : "low",
      });
    } else if (requirement.status === "needs_review") {
      drafts.push({
        source: "readiness",
        reference: `readiness:${requirement.code}`,
        title: `Have a person check: ${requirement.name}`,
        description: requirement.explanation,
        reason: "A document is marked as prepared but has not been checked by a person.",
        priority: "medium",
      });
    }
  }

  if (drafts.length > 0) {
    await db
      .insert(applicantActions)
      .values(
        drafts.map((draft) => ({
          userId: actor.userId,
          organisationId: request.organisationId ?? null,
          profileId: readiness.profileId,
          opportunityId: request.opportunityId,
          source: draft.source,
          reference: draft.reference,
          title: draft.title,
          description: draft.description,
          reason: draft.reason,
          priority: draft.priority,
          dueAt: statedDeadline,
        })),
      )
      .onConflictDoNothing();
  }

  return listActions(db, actor, { opportunityId: request.opportunityId });
}

const PRIORITY_ORDER = sql`case ${applicantActions.priority}
  when 'high' then 0 when 'medium' then 1 else 2 end`;

export async function listActions(
  db: Database,
  actor: Actor,
  filter: { readonly opportunityId?: string | undefined } = {},
): Promise<readonly ActionView[]> {
  const rows = await db
    .select()
    .from(applicantActions)
    .where(
      filter.opportunityId
        ? and(
            eq(applicantActions.userId, actor.userId),
            eq(applicantActions.opportunityId, filter.opportunityId),
          )
        : eq(applicantActions.userId, actor.userId),
    )
    .orderBy(PRIORITY_ORDER, asc(applicantActions.createdAt));

  return rows.map(toView);
}

function toView(row: ApplicantAction): ActionView {
  return {
    id: row.id,
    source: row.source,
    reference: row.reference,
    title: row.title,
    description: row.description,
    reason: row.reason,
    priority: row.priority,
    status: row.status,
    dueAt: row.dueAt,
    opportunityId: row.opportunityId,
  };
}

export async function updateActionStatus(
  db: Database,
  actor: Actor,
  actionId: string,
  status: ActionStatus,
): Promise<ActionView> {
  const [row] = await db
    .select()
    .from(applicantActions)
    .where(eq(applicantActions.id, actionId))
    .limit(1);
  if (!row) throw new AppError("Action not found.", { code: "NOT_FOUND" });

  if (row.userId !== actor.userId) {
    if (!row.organisationId)
      throw new AppError("Action not found.", { code: "NOT_FOUND" });
    await requireOrganisationPermission(
      db,
      actor,
      row.organisationId,
      "application:modify",
    );
  }

  const [updated] = await db
    .update(applicantActions)
    .set({
      status,
      completedAt: status === "done" ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(applicantActions.id, actionId))
    .returning();
  if (!updated) throw new AppError("Action could not be updated.", { code: "INTERNAL" });
  return toView(updated);
}
