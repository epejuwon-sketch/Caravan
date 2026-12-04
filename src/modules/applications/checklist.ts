import type { ApplicationStatus } from "@/modules/database/schema";

import { requiresSubmission } from "./lifecycle";

/**
 * Application checklist derivation.
 *
 * The checklist is computed from records that already exist — an eligibility
 * assessment, a readiness assessment, the opportunity's document requirements,
 * the applicant's own responses, the budget and the application status. Nothing
 * is stored, so an item can never be "complete" because someone said so; it is
 * complete because the record behind it says so. Document requirements stay
 * `blocked` until storage exists, because a file cannot be uploaded yet.
 */

export type ChecklistItemStatus = "done" | "todo" | "needs_review" | "blocked";

export type ChecklistSource =
  "eligibility" | "readiness" | "documents" | "questions" | "budget" | "submission";

export interface ChecklistItem {
  readonly id: string;
  readonly source: ChecklistSource;
  readonly label: string;
  readonly detail: string;
  readonly status: ChecklistItemStatus;
}

export interface ChecklistInput {
  readonly status: ApplicationStatus;
  readonly eligibility: { readonly outcome: string } | null;
  readonly readiness: {
    readonly requirements: readonly {
      readonly code: string;
      readonly name: string;
      readonly mandatory: boolean;
      readonly status: "missing" | "provided" | "not_applicable" | "needs_review";
      readonly explanation: string;
    }[];
  } | null;
  readonly requiredDocuments: readonly {
    readonly label: string;
    readonly applicantTypeSlug: string | null;
    readonly mandatory: boolean;
  }[];
  readonly questions: readonly {
    readonly id: string;
    readonly prompt: string;
    readonly required: boolean;
    readonly responseStatus: "draft" | "ready" | null;
  }[];
  readonly budget: {
    readonly itemCount: number;
    readonly requestedAmountMinor: number | null;
  };
}

export function deriveChecklist(input: ChecklistInput): readonly ChecklistItem[] {
  const items: ChecklistItem[] = [];

  if (input.eligibility) {
    items.push({
      id: "eligibility",
      source: "eligibility",
      label: "Eligibility checked against your profile",
      detail:
        input.eligibility.outcome === "eligible"
          ? "Every stated mandatory requirement is satisfied by your profile."
          : input.eligibility.outcome === "potentially_eligible"
            ? "You appear compatible, but some requirements still need the funder's clarification."
            : input.eligibility.outcome === "ineligible"
              ? "At least one mandatory requirement is not met. Check the criteria before spending time here."
              : "Your profile is missing information needed to decide.",
      status:
        input.eligibility.outcome === "eligible"
          ? "done"
          : input.eligibility.outcome === "potentially_eligible"
            ? "needs_review"
            : "todo",
    });
  } else {
    items.push({
      id: "eligibility",
      source: "eligibility",
      label: "Eligibility checked against your profile",
      detail: "No eligibility assessment has been stored for this application yet.",
      status: "todo",
    });
  }

  for (const requirement of input.readiness?.requirements ?? []) {
    if (requirement.status === "not_applicable") continue;
    items.push({
      id: `readiness:${requirement.code}`,
      source: "readiness",
      label: requirement.name,
      detail: requirement.explanation,
      status:
        requirement.status === "provided"
          ? "done"
          : requirement.status === "needs_review"
            ? "needs_review"
            : "todo",
    });
  }

  for (const [index, document] of input.requiredDocuments.entries()) {
    items.push({
      id: `documents:${index}:${document.applicantTypeSlug ?? "all"}`,
      source: "documents",
      label: document.label,
      detail:
        "CARAVAN does not accept uploads yet, so this document is tracked, not stored. Keep it where you can find it.",
      status: "blocked",
    });
  }

  for (const question of input.questions) {
    items.push({
      id: `questions:${question.id}`,
      source: "questions",
      label: question.prompt,
      detail:
        question.responseStatus === "ready"
          ? "Your response is marked ready."
          : question.responseStatus === "draft"
            ? "A draft exists but you have not marked it ready."
            : "No response recorded.",
      status:
        question.responseStatus === "ready"
          ? "done"
          : question.responseStatus === "draft"
            ? "todo"
            : question.required
              ? "todo"
              : "done",
    });
  }

  items.push({
    id: "budget",
    source: "budget",
    label: "Budget and funding request",
    detail:
      input.budget.itemCount === 0
        ? "No budget lines recorded."
        : input.budget.requestedAmountMinor === null
          ? `${input.budget.itemCount} line${input.budget.itemCount === 1 ? "" : "s"} recorded, but no amount requested.`
          : `${input.budget.itemCount} line${input.budget.itemCount === 1 ? "" : "s"} recorded with a stated request.`,
    status:
      input.budget.itemCount > 0 && input.budget.requestedAmountMinor !== null
        ? "done"
        : "todo",
  });

  items.push({
    id: "submission",
    source: "submission",
    label: "Submission",
    detail: requiresSubmission(input.status)
      ? "You recorded that this application was submitted."
      : "Nothing has been submitted. CARAVAN cannot submit to a funder for you.",
    status: requiresSubmission(input.status) ? "done" : "todo",
  });

  return items;
}

export function checklistSummary(items: readonly ChecklistItem[]): {
  readonly done: number;
  readonly outstanding: number;
  readonly blocked: number;
} {
  return {
    done: items.filter((item) => item.status === "done").length,
    outstanding: items.filter(
      (item) => item.status === "todo" || item.status === "needs_review",
    ).length,
    blocked: items.filter((item) => item.status === "blocked").length,
  };
}
