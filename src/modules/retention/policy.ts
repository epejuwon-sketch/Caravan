/**
 * Retention schedule.
 *
 * A category is only ENFORCED when the deletion rule follows from the record's
 * own timestamps (an expired token cannot be redeemed) or from an approved
 * policy. Categories that need a business decision stay PROPOSED or BLOCKED;
 * audit, application and financial records are never deleted by this job.
 */

export type RetentionStatus = "ENFORCED" | "PROPOSED" | "BLOCKED" | "PROTECTED";

export interface RetentionCategory {
  readonly id: string;
  readonly description: string;
  readonly status: RetentionStatus;
  readonly rationale: string;
}

export const RETENTION_CATEGORIES: readonly RetentionCategory[] = [
  {
    id: "expired-auth-tokens",
    description: "Email verification, password reset and invitation tokens past expiry.",
    status: "ENFORCED",
    rationale:
      "An expired token cannot be redeemed, so keeping it only widens the exposure surface. The expiry timestamp is the rule; no new period is invented.",
  },
  {
    id: "expired-auth-sessions",
    description: "Session rows past their absolute expiry.",
    status: "ENFORCED",
    rationale:
      "A session past expires_at is already rejected by the actor resolver. Revoked sessions are kept until expiry so the revocation reason remains evidence.",
  },
  {
    id: "unverified-accounts",
    description: "Accounts that never verified their email address.",
    status: "PROPOSED",
    rationale:
      "Deleting an account needs an approved grace period and a warning email; neither exists, and email delivery is not configured.",
  },
  {
    id: "applications",
    description: "Applications, their responses, notes and tasks.",
    status: "PROTECTED",
    rationale:
      "Applications contain applicant statements and may support a funding decision. Deletion requires an explicit erasure request handled by an operator.",
  },
  {
    id: "awards-and-disbursements",
    description: "Awards and recorded disbursements.",
    status: "PROTECTED",
    rationale: "Financial records must not be removed by a scheduled job.",
  },
  {
    id: "invoices-and-subscriptions",
    description: "Invoices, payments and subscription history.",
    status: "PROTECTED",
    rationale: "Financial records must not be removed by a scheduled job.",
  },
  {
    id: "audit-events",
    description: "The audit trail.",
    status: "PROTECTED",
    rationale:
      "Audit evidence is append-only. Retention never deletes or rewrites it, including for deleted accounts.",
  },
  {
    id: "documents",
    description: "Uploaded applicant documents.",
    status: "BLOCKED",
    rationale:
      "Document storage is not enabled. A retention class cannot be enforced before the storage layer and its approval exist.",
  },
  {
    id: "discovery-candidates",
    description: "Rejected or superseded discovery candidates.",
    status: "PROPOSED",
    rationale:
      "Candidate provenance supports verification decisions; a retention window needs owner approval before anything is removed.",
  },
];

export function findCategory(id: string): RetentionCategory | undefined {
  return RETENTION_CATEGORIES.find((category) => category.id === id);
}
