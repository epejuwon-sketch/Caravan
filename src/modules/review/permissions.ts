import "server-only";

import type { ReviewerPermission } from "@/modules/database/schema";

/**
 * Reviewer permission catalogue.
 *
 * A grant is a set of these strings, not a role name. Reading the queue and
 * publishing to the public catalogue are deliberately different permissions:
 * a reviewer can be trusted to judge evidence without being trusted to make a
 * programme public.
 */
export const REVIEWER_PERMISSIONS = [
  "review_queue.read",
  "review_candidate.inspect",
  "review_candidate.assign",
  "review_candidate.edit",
  "review_evidence.accept",
  "review_evidence.reject",
  "review_duplicate.resolve",
  "review_opportunity.verify",
  "review_opportunity.reject",
  "review_opportunity.archive",
  "review_opportunity.publish",
  "review_opportunity.withdraw",
  "review_source.recheck",
  "source.read",
  "source.manage",
  "discovery.run",
  "application.review",
  "commercial.manage",
  "readiness.review",
  "audit.read",
  "data.export",
  "security.oversight",
  "platform.operate",
  "data.governance",
] as const satisfies readonly ReviewerPermission[];

export const PERMISSION_DESCRIPTIONS: Record<ReviewerPermission, string> = {
  "review_queue.read": "See the review queue and its counts.",
  "review_candidate.inspect": "Open a candidate or opportunity and read its evidence.",
  "review_candidate.assign": "Assign, reassign or release a review task.",
  "review_candidate.edit":
    "Correct a draft, return it to draft, or edit extracted fields.",
  "review_evidence.accept": "Accept a claim as supported by its source.",
  "review_evidence.reject": "Reject or mark a claim inconclusive.",
  "review_duplicate.resolve": "Resolve a duplicate match, including merging records.",
  "review_opportunity.verify": "Record a verification decision.",
  "review_opportunity.reject": "Reject a record back out of review.",
  "review_opportunity.archive": "Archive a record.",
  "review_opportunity.publish": "Publish a verified record to the public catalogue.",
  "review_opportunity.withdraw": "Mark a published record as withdrawn by the funder.",
  "review_source.recheck": "Record a source re-check outcome.",
  "source.read": "Inspect the discovery source registry and its health.",
  "source.manage":
    "Activate, pause, block or retire a source and record the review evidence.",
  "discovery.run": "Start a permitted discovery execution and inspect its history.",
  "application.review":
    "Read an application's preparation records and record a funder decision against it.",
  "commercial.manage":
    "Create plan drafts, submit prices for approval, approve or activate prices, and grant complimentary access.",
  "readiness.review":
    "Review an applicant's readiness claims and record a verification decision.",
  "audit.read": "Read audit events within the organisation or platform scope granted.",
  "data.export": "Export records the holder is already permitted to read.",
  "security.oversight": "See security posture, integration health and security events.",
  "platform.operate": "Operate platform configuration and support tooling.",
  "data.governance":
    "Record data-governance decisions. Never deletes audit or financial records.",
};

/** What a new reviewer receives unless an operator withholds it. */
export const BASE_REVIEWER_PERMISSIONS: readonly ReviewerPermission[] = [
  "review_queue.read",
  "review_candidate.inspect",
  "review_candidate.assign",
  "review_candidate.edit",
  "review_evidence.accept",
  "review_evidence.reject",
  "review_duplicate.resolve",
  "review_opportunity.verify",
  "review_opportunity.reject",
  "review_opportunity.archive",
  "review_source.recheck",
];

/** Permissions that must be granted deliberately, never by default. */
export const ELEVATED_REVIEWER_PERMISSIONS: readonly ReviewerPermission[] = [
  "review_opportunity.publish",
  "review_opportunity.withdraw",
];

export function isReviewerPermission(value: unknown): value is ReviewerPermission {
  return (
    typeof value === "string" &&
    (REVIEWER_PERMISSIONS as readonly string[]).includes(value)
  );
}

export function hasReviewerPermission(
  permissions: readonly ReviewerPermission[],
  permission: ReviewerPermission,
): boolean {
  return permissions.includes(permission);
}
