import { AppError } from "@/lib/errors";
import type { ApplicationStatus } from "@/modules/database/schema";

/**
 * Application lifecycle rules.
 *
 * Two kinds of actor move an application, and they may not borrow each other's
 * transitions: an applicant prepares, submits and withdraws; only a reviewer
 * records that a funder acknowledged, reviewed, interviewed, offered or
 * decided. No transition implies a decision: `additional_information_requested`
 * says only that information is wanted.
 */

export type TransitionActor = "applicant" | "reviewer" | "system";

export const APPLICATION_STATUSES = [
  "draft",
  "preparing",
  "ready_to_submit",
  "submitted",
  "acknowledged",
  "under_review",
  "additional_information_requested",
  "interview_or_assessment",
  "offer_received",
  "awarded",
  "rejected",
  "withdrawn",
  "closed",
] as const satisfies readonly ApplicationStatus[];

export const TERMINAL_STATUSES: readonly ApplicationStatus[] = [
  "awarded",
  "rejected",
  "withdrawn",
  "closed",
];

const APPLICANT_TRANSITIONS: Readonly<
  Record<ApplicationStatus, readonly ApplicationStatus[]>
> = {
  draft: ["preparing", "withdrawn"],
  preparing: ["ready_to_submit", "withdrawn"],
  ready_to_submit: ["preparing", "submitted", "withdrawn"],
  submitted: ["withdrawn"],
  acknowledged: ["withdrawn"],
  under_review: ["withdrawn"],
  additional_information_requested: ["submitted", "withdrawn"],
  interview_or_assessment: ["withdrawn"],
  offer_received: ["withdrawn"],
  awarded: [],
  rejected: [],
  withdrawn: [],
  closed: [],
};

const REVIEWER_TRANSITIONS: Readonly<
  Record<ApplicationStatus, readonly ApplicationStatus[]>
> = {
  draft: [],
  preparing: [],
  ready_to_submit: [],
  submitted: ["acknowledged", "under_review", "rejected"],
  acknowledged: ["under_review", "rejected"],
  under_review: [
    "additional_information_requested",
    "interview_or_assessment",
    "offer_received",
    "rejected",
  ],
  additional_information_requested: ["under_review", "rejected"],
  interview_or_assessment: ["offer_received", "rejected"],
  offer_received: ["awarded", "rejected"],
  awarded: ["closed"],
  rejected: ["closed"],
  withdrawn: ["closed"],
  closed: [],
};

/** States that only exist once the applicant says they submitted. */
const SUBMITTED_STATES: readonly ApplicationStatus[] = [
  "submitted",
  "acknowledged",
  "under_review",
  "additional_information_requested",
  "interview_or_assessment",
  "offer_received",
  "awarded",
  "rejected",
];

const LABELS: Readonly<Record<ApplicationStatus, string>> = {
  draft: "Draft",
  preparing: "Preparing",
  ready_to_submit: "Ready to submit",
  submitted: "Submitted",
  acknowledged: "Acknowledged",
  under_review: "Under review",
  additional_information_requested: "Information requested",
  interview_or_assessment: "Interview or assessment",
  offer_received: "Offer received",
  awarded: "Awarded",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
  closed: "Closed",
};

export function label(status: ApplicationStatus): string {
  return LABELS[status];
}

export function isTerminal(status: ApplicationStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export function requiresSubmission(status: ApplicationStatus): boolean {
  return SUBMITTED_STATES.includes(status);
}

export function allowedTransitions(
  from: ApplicationStatus,
  actor: TransitionActor,
): readonly ApplicationStatus[] {
  if (actor === "system") return [];
  return actor === "reviewer" ? REVIEWER_TRANSITIONS[from] : APPLICANT_TRANSITIONS[from];
}

export function canTransition(
  from: ApplicationStatus,
  to: ApplicationStatus,
  actor: TransitionActor,
): boolean {
  return allowedTransitions(from, actor).includes(to);
}

export class InvalidTransitionError extends Error {
  constructor(
    readonly from: ApplicationStatus,
    readonly to: ApplicationStatus,
    readonly actor: TransitionActor,
  ) {
    super(
      actor === "applicant"
        ? `An applicant cannot move an application from ${label(from)} to ${label(to)}.`
        : `A reviewer cannot move an application from ${label(from)} to ${label(to)}.`,
    );
    this.name = "InvalidTransitionError";
  }
}

export function assertTransition(
  from: ApplicationStatus,
  to: ApplicationStatus,
  actor: TransitionActor,
): void {
  if (!canTransition(from, to, actor)) throw new InvalidTransitionError(from, to, actor);
}

/** Lifecycle guards surface as a conflict, not an internal error. */
export function assertTransitionOrConflict(
  from: ApplicationStatus,
  to: ApplicationStatus,
  actor: TransitionActor,
): void {
  try {
    assertTransition(from, to, actor);
  } catch (error) {
    if (error instanceof InvalidTransitionError) {
      throw new AppError(error.message, { code: "CONFLICT" });
    }
    throw error;
  }
}

/** Reviewer decisions, each mapped to the state it records. */
export type ReviewDecision =
  | "acknowledge"
  | "start_review"
  | "request_information"
  | "invite_interview"
  | "record_offer"
  | "record_award"
  | "reject"
  | "close";

export const REVIEW_DECISION_TARGETS: Readonly<
  Record<ReviewDecision, ApplicationStatus>
> = {
  acknowledge: "acknowledged",
  start_review: "under_review",
  request_information: "additional_information_requested",
  invite_interview: "interview_or_assessment",
  record_offer: "offer_received",
  record_award: "awarded",
  reject: "rejected",
  close: "closed",
};
