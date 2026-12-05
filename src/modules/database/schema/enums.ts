import { pgEnum } from "drizzle-orm/pg-core";

/**
 * Workflow states are PostgreSQL enums so invalid values cannot be stored.
 * Mutable vocabularies (applicant types, organisation types, sectors) live in
 * reference tables instead, because they are expected to grow.
 */

export const userStatus = pgEnum("user_status", [
  "active",
  "suspended",
  "deactivated",
  "deleted",
]);

export const applicantProfileStatus = pgEnum("applicant_profile_status", [
  "incomplete",
  "in_progress",
  "complete",
]);

export const membershipRole = pgEnum("membership_role", [
  "owner",
  "administrator",
  "member",
  "viewer",
]);

export const membershipStatus = pgEnum("membership_status", [
  "invited",
  "active",
  "suspended",
  "revoked",
]);

export const organisationStatus = pgEnum("organisation_status", ["active", "archived"]);

export const registrationStatus = pgEnum("registration_status", [
  "unknown",
  "unregistered",
  "pending",
  "registered",
  "verified",
]);

export const organisationSize = pgEnum("organisation_size", [
  "micro",
  "small",
  "medium",
  "large",
]);

export const providerVerificationStatus = pgEnum("provider_verification_status", [
  "unverified",
  "under_review",
  "verified",
  "rejected",
]);

/**
 * Operational state of a provider record. `active` means CARAVAN believes the
 * organisation exists; it says nothing about whether a programme is open.
 */
export const providerStatus = pgEnum("provider_status", [
  "active",
  "inactive",
  "under_review",
  "archived",
]);

export const opportunityType = pgEnum("opportunity_type", [
  "grant",
  "competition",
  "accelerator",
  "fellowship",
  "support_programme",
  "loan",
  "equity_investment",
  "prize",
  "scholarship",
  "award",
  "incubator",
  "technical_assistance",
  "training_programme",
  "equipment_support",
  "debt_financing",
  "convertible_financing",
  "research_funding",
  "guarantee",
  "subsidy",
  "unknown",
  "government_grant",
  "private_grant",
  "tender",
  "procurement_contract",
  "development_programme",
  "other",
]);

/**
 * The financial form of an opportunity, independent of its category.
 *
 * `opportunity_type` says what the programme is for (an SME grant, a tender,
 * a fellowship); `financial_instrument` says what the applicant receives
 * (non-repayable money, repayable capital, equity, a contract, a prize). The
 * two must never be conflated: a loan presented as a grant is a factual error.
 */
export const financialInstrument = pgEnum("financial_instrument", [
  "grant",
  "loan",
  "equity_investment",
  "prize",
  "procurement_contract",
  "fellowship_award",
  "scholarship_award",
  "in_kind",
  "technical_assistance",
  "debt",
  "convertible",
  "guarantee",
  "subsidy",
  "research",
  "unknown",
  "other",
]);

/** Outcome of an eligibility assessment. Exactly one value per assessment. */
export const eligibilityOutcome = pgEnum("eligibility_outcome", [
  "eligible",
  "potentially_eligible",
  "ineligible",
  "insufficient_information",
]);

/** Result of evaluating a single criterion against a profile. */
export const eligibilityCriterionResult = pgEnum("eligibility_criterion_result", [
  "satisfied",
  "not_satisfied",
  "unknown",
  "not_applicable",
]);

/** Whether a profile describes a person or an organisation. */
export const profileOwnerType = pgEnum("profile_owner_type", [
  "individual",
  "organisation",
]);

/**
 * Per-field state for a profile. A null column with no state row means the
 * applicant has not provided the value; `not_applicable` and `unknown` are
 * deliberate answers and must never be read as a confirmed value.
 */
export const profileFieldState = pgEnum("profile_field_state", [
  "unknown",
  "not_provided",
  "not_applicable",
  "confirmed",
]);

/** How the support is delivered. `in_kind` and `none` are not cash awards. */
export const fundingStructure = pgEnum("funding_structure", [
  "grant",
  "loan",
  "equity",
  "prize",
  "reimbursement",
  "in_kind",
  "mixed",
  "none",
  "other",
]);

export const sourceReliability = pgEnum("source_reliability", [
  "official_primary",
  "official_secondary",
  "third_party",
  "unknown",
]);

/** The specific claim a piece of evidence supports. */
export const evidenceClaim = pgEnum("evidence_claim", [
  "provider_identity",
  "award_amount",
  "opening_date",
  "deadline",
  "eligible_countries",
  "applicant_category",
  "business_registration",
  "programme_purpose",
  "application_url",
  "availability",
  "financial_instrument",
  "geographic_scope",
  "application_method",
  "programme_status",
  "other",
]);

export const opportunityStatus = pgEnum("opportunity_status", [
  "draft",
  "pending_review",
  "verified",
  "published",
  "suspended",
  "withdrawn",
  "rejected",
  "expired",
  "archived",
]);

export const geographicScope = pgEnum("geographic_scope", [
  "local",
  "subnational",
  "national",
  "regional",
  "international",
]);

export const evidenceSourceType = pgEnum("evidence_source_type", [
  "provider_page",
  "application_page",
  "programme_announcement",
  "government_publication",
  "supporting_document",
  "other",
]);

export const evidenceStatus = pgEnum("evidence_status", [
  "pending",
  "accepted",
  "rejected",
  "inconclusive",
  "requires_recheck",
  "superseded",
  "stale",
  "unreachable",
]);

export const sourceCheckOutcome = pgEnum("source_check_outcome", [
  "ok",
  "changed",
  "unreachable",
]);

/**
 * Reviewer authority. A reviewer grant is separate from an organisation role:
 * it is platform-wide, granted by an operator, and carries an explicit
 * permission set. Suspension is distinct from revocation so a reviewer can be
 * paused without losing the record of who they were.
 */
export const reviewerStatus = pgEnum("reviewer_status", [
  "active",
  "suspended",
  "revoked",
]);

export const reviewerPermission = pgEnum("reviewer_permission", [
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
  /** Independent verification of an applicant's readiness claim. */
  "readiness.review",
  /** Read the audit trail within the scope the grant describes. */
  "audit.read",
  /** Export records the holder is already permitted to read. */
  "data.export",
  /** See security posture and operational security events. */
  "security.oversight",
  /** Operate platform configuration and support tooling. */
  "platform.operate",
  /** Record data-governance decisions; never deletes audit or financial records. */
  "data.governance",
]);

/**
 * Reliability *grade* is a judgement about how much a publisher can be trusted.
 * It is deliberately separate from `sourceReliability`, which records whether
 * evidence came from the primary publisher or a third party, and from
 * `sourceHealth`, which records whether the source is currently reachable.
 */
export const sourceReliabilityGrade = pgEnum("source_reliability_grade", [
  "unknown",
  "low",
  "medium",
  "high",
  "under_review",
]);

/** Operational health. A reachable publisher can be healthy while untrusted. */
export const sourceHealth = pgEnum("source_health", [
  "unknown",
  "healthy",
  "degraded",
  "failing",
  "blocked",
]);

/** Terms-of-use and robots review outcomes, kept per source. */
export const sourceComplianceStatus = pgEnum("source_compliance_status", [
  "not_reviewed",
  "permitted",
  "restricted",
  "prohibited",
]);

export const sourceReviewDecision = pgEnum("source_review_decision", [
  "review",
  "approve",
  "reject",
  "suspend",
  "reinstate",
  "degrade",
  "block",
  "retire",
]);

export const reviewSubjectType = pgEnum("review_subject_type", [
  "candidate",
  "opportunity",
]);

export const reviewTaskType = pgEnum("review_task_type", [
  "material_change",
  "recheck",
  "conflict",
  "duplicate",
  "reverification",
  "source_unavailable",
  "reconsideration",
]);

export const reviewTaskStatus = pgEnum("review_task_status", [
  "open",
  "in_progress",
  "resolved",
  "dismissed",
]);

export const reviewDecision = pgEnum("review_decision", [
  "accept",
  "reject",
  "request_information",
  "return_to_draft",
  "defer",
  "inconclusive",
]);

export const evidenceDecisionKind = pgEnum("evidence_decision_kind", [
  "accept",
  "reject",
  "inconclusive",
  "request_more",
]);

export const duplicateDecision = pgEnum("duplicate_decision", [
  "confirmed_duplicate",
  "not_duplicate",
  "related_programme",
  "keep_separate",
  "request_more",
]);

export const claimConflictStatus = pgEnum("claim_conflict_status", ["open", "resolved"]);

export const claimConflictResolution = pgEnum("claim_conflict_resolution", [
  "accepted_primary",
  "accepted_secondary",
  "reviewer_corrected",
  "dismissed",
]);

export const changeImpact = pgEnum("change_impact", ["material", "non_material"]);

export const verificationOutcome = pgEnum("verification_outcome", [
  "verified",
  "rejected",
  "deferred",
]);

export const verificationItem = pgEnum("verification_item", [
  "provider_identity",
  "programme_identity",
  "official_evidence",
  "instrument",
  "funding",
  "eligibility",
  "geography",
  "dates",
  "application",
  "application_method",
  "availability",
  "freshness",
]);

export const checklistItemStatus = pgEnum("checklist_item_status", [
  "satisfied",
  "not_applicable",
  "failed",
]);

export const eligibilityCriterionType = pgEnum("eligibility_criterion_type", [
  "applicant_type",
  "country",
  "region",
  "city",
  "organisation_type",
  "business_stage",
  "sector",
  "organisation_size",
  "organisation_age",
  "custom",
]);

export const eligibilityRequirement = pgEnum("eligibility_requirement", [
  "required",
  "preferred",
  "excluded",
  "unknown",
]);

/** What a single funding statement means. Statements are never merged into a range. */
export const fundingAmountKind = pgEnum("funding_amount_kind", [
  "minimum",
  "maximum",
  "fixed",
  "typical",
  "per_beneficiary",
  "programme_pool",
  "programme_budget",
  "maximum_project_cost",
  "eligible_cost_minimum",
  "eligible_cost_maximum",
  "match_requirement",
  "per_project",
  "per_applicant",
  "funding_percentage",
  "stated",
  "other",
]);

/** Overall readiness state. Separate from eligibility, never a success probability. */
export const readinessOutcome = pgEnum("readiness_outcome", [
  "not_started",
  "in_progress",
  "needs_information",
  "ready_for_application",
  "requires_review",
]);

/** Status of one readiness requirement against the applicant's own information. */
export const readinessRequirementStatus = pgEnum("readiness_requirement_status", [
  "missing",
  "provided",
  "not_applicable",
  "needs_review",
]);

/** An applicant's own assertion that a requirement is prepared. Never a verification. */
export const readinessClaimStatus = pgEnum("readiness_claim_status", [
  "provided",
  "not_applicable",
]);

/** Outcome recorded on an audit event. A refused action is still history. */
export const auditResult = pgEnum("audit_result", ["success", "failure"]);

/** Reviewer decision on an applicant's readiness claim. Never automatic. */
export const readinessClaimDecision = pgEnum("readiness_claim_decision", [
  "approved",
  "rejected",
  "clarification_requested",
]);

/**
 * Integration lifecycle. `CONNECTED` is only reachable after a connection test
 * actually passed; a saved credential is `CONFIGURED`, not `CONNECTED`.
 */
export const integrationStatus = pgEnum("integration_status", [
  "NOT_CONFIGURED",
  "CONFIGURED",
  "PENDING_VERIFICATION",
  "CONNECTED",
  "DEGRADED",
  "DISCONNECTED",
  "DISABLED",
  "BLOCKED",
]);

export const integrationCategory = pgEnum("integration_category", [
  "identity",
  "funding_source",
  "payments",
  "communications",
  "infrastructure",
  "productivity",
]);

export const actionPriority = pgEnum("action_priority", ["high", "medium", "low"]);

export const actionStatus = pgEnum("action_status", [
  "open",
  "in_progress",
  "done",
  "dismissed",
]);

/** Which deterministic engine produced an action. */
export const actionSource = pgEnum("action_source", ["eligibility", "readiness"]);

/** How sensitive a required document is. Drives storage and access rules later. */
export const documentPrivacyClass = pgEnum("document_privacy_class", [
  "public",
  "internal",
  "confidential",
]);

export const readinessTemplateStatus = pgEnum("readiness_template_status", [
  "draft",
  "published",
  "retired",
]);

export const actorType = pgEnum("actor_type", ["user", "system", "automation"]);

export const documentUploadStatus = pgEnum("document_upload_status", [
  "pending",
  "uploaded",
  "quarantined",
  "failed",
]);

export const documentVerificationStatus = pgEnum("document_verification_status", [
  "unverified",
  "verified",
  "rejected",
]);

/**
 * Application lifecycle. `successful` and `unsuccessful` were renamed to
 * `awarded` and `rejected` because the earlier names described the applicant
 * rather than the decision the funder actually made.
 */
export const applicationStatus = pgEnum("application_status", [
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
]);

export const applicationQuestionType = pgEnum("application_question_type", [
  "text",
  "long_text",
  "number",
  "currency",
  "date",
  "yes_no",
]);

export const applicationResponseStatus = pgEnum("application_response_status", [
  "draft",
  "ready",
]);

export const applicationTaskKind = pgEnum("application_task_kind", ["task", "milestone"]);

export const applicationTaskStatus = pgEnum("application_task_status", [
  "open",
  "in_progress",
  "done",
  "cancelled",
]);

export const applicationDueSource = pgEnum("application_due_source", [
  "funder",
  "applicant",
]);

export const applicationNoteVisibility = pgEnum("application_note_visibility", [
  "applicant",
  "internal",
]);

export const budgetContribution = pgEnum("budget_contribution", [
  "requested",
  "applicant",
  "other",
]);

/** Who moved an application: the applicant, a reviewer, or the system. */
export const applicationActorCapability = pgEnum("application_actor_capability", [
  "applicant",
  "reviewer",
  "administrator",
  "system",
]);

export const awardStatus = pgEnum("award_status", ["offered", "accepted", "declined"]);

export const awardVerificationStatus = pgEnum("award_verification_status", [
  "unverified",
  "reviewed",
]);

export const disbursementStatus = pgEnum("disbursement_status", [
  "planned",
  "confirmed",
  "received",
]);

export type UserStatus = (typeof userStatus.enumValues)[number];
export type ApplicantProfileStatus = (typeof applicantProfileStatus.enumValues)[number];
export type MembershipRole = (typeof membershipRole.enumValues)[number];
export type MembershipStatus = (typeof membershipStatus.enumValues)[number];
export type OrganisationStatus = (typeof organisationStatus.enumValues)[number];
export type RegistrationStatus = (typeof registrationStatus.enumValues)[number];
export type OrganisationSize = (typeof organisationSize.enumValues)[number];
export type ProviderVerificationStatus =
  (typeof providerVerificationStatus.enumValues)[number];
export type ProviderStatus = (typeof providerStatus.enumValues)[number];
export type OpportunityType = (typeof opportunityType.enumValues)[number];
export type FundingStructure = (typeof fundingStructure.enumValues)[number];
export type SourceReliability = (typeof sourceReliability.enumValues)[number];
export type EvidenceClaim = (typeof evidenceClaim.enumValues)[number];
export type OpportunityStatus = (typeof opportunityStatus.enumValues)[number];
export type GeographicScope = (typeof geographicScope.enumValues)[number];
export type EvidenceSourceType = (typeof evidenceSourceType.enumValues)[number];
export type EvidenceStatus = (typeof evidenceStatus.enumValues)[number];
export type SourceCheckOutcome = (typeof sourceCheckOutcome.enumValues)[number];
export type EligibilityCriterionType =
  (typeof eligibilityCriterionType.enumValues)[number];
export type EligibilityRequirement = (typeof eligibilityRequirement.enumValues)[number];
export type FinancialInstrument = (typeof financialInstrument.enumValues)[number];
export type EligibilityOutcome = (typeof eligibilityOutcome.enumValues)[number];
export type EligibilityCriterionResult =
  (typeof eligibilityCriterionResult.enumValues)[number];
export type ProfileOwnerType = (typeof profileOwnerType.enumValues)[number];
export type ProfileFieldState = (typeof profileFieldState.enumValues)[number];
export type ActorType = (typeof actorType.enumValues)[number];
export type DocumentUploadStatus = (typeof documentUploadStatus.enumValues)[number];
export type DocumentVerificationStatus =
  (typeof documentVerificationStatus.enumValues)[number];
export type ApplicationStatus = (typeof applicationStatus.enumValues)[number];
export type ReviewerStatus = (typeof reviewerStatus.enumValues)[number];
export type ReviewerPermission = (typeof reviewerPermission.enumValues)[number];
export type SourceReliabilityGrade = (typeof sourceReliabilityGrade.enumValues)[number];
export type SourceHealth = (typeof sourceHealth.enumValues)[number];
export type SourceComplianceStatus = (typeof sourceComplianceStatus.enumValues)[number];
export type SourceReviewDecision = (typeof sourceReviewDecision.enumValues)[number];
export type ReviewSubjectType = (typeof reviewSubjectType.enumValues)[number];
export type ReviewTaskType = (typeof reviewTaskType.enumValues)[number];
export type ReviewTaskStatus = (typeof reviewTaskStatus.enumValues)[number];
export type ReviewDecisionKind = (typeof reviewDecision.enumValues)[number];
export type EvidenceDecision = (typeof evidenceDecisionKind.enumValues)[number];
export type DuplicateDecision = (typeof duplicateDecision.enumValues)[number];
export type ClaimConflictStatus = (typeof claimConflictStatus.enumValues)[number];
export type ClaimConflictResolution = (typeof claimConflictResolution.enumValues)[number];
export type ChangeImpact = (typeof changeImpact.enumValues)[number];
export type VerificationOutcome = (typeof verificationOutcome.enumValues)[number];
export type VerificationItem = (typeof verificationItem.enumValues)[number];
export type ChecklistItemStatus = (typeof checklistItemStatus.enumValues)[number];

export const authTokenPurpose = pgEnum("auth_token_purpose", [
  "email_verification",
  "password_reset",
]);

export type AuthTokenPurpose = (typeof authTokenPurpose.enumValues)[number];

export type FundingAmountKind = (typeof fundingAmountKind.enumValues)[number];
export type ReadinessOutcome = (typeof readinessOutcome.enumValues)[number];
export type ReadinessRequirementStatus =
  (typeof readinessRequirementStatus.enumValues)[number];
export type ReadinessClaimStatus = (typeof readinessClaimStatus.enumValues)[number];
export type ActionPriority = (typeof actionPriority.enumValues)[number];
export type AuditResult = (typeof auditResult.enumValues)[number];
export type ReadinessClaimDecision = (typeof readinessClaimDecision.enumValues)[number];
export type IntegrationStatus = (typeof integrationStatus.enumValues)[number];
export type IntegrationCategory = (typeof integrationCategory.enumValues)[number];
export type ActionStatus = (typeof actionStatus.enumValues)[number];
export type ActionSource = (typeof actionSource.enumValues)[number];
export type DocumentPrivacyClass = (typeof documentPrivacyClass.enumValues)[number];
export type ReadinessTemplateStatus = (typeof readinessTemplateStatus.enumValues)[number];

export type ApplicationQuestionType = (typeof applicationQuestionType.enumValues)[number];
export type ApplicationResponseStatus =
  (typeof applicationResponseStatus.enumValues)[number];
export type ApplicationTaskKind = (typeof applicationTaskKind.enumValues)[number];
export type ApplicationTaskStatus = (typeof applicationTaskStatus.enumValues)[number];
export type ApplicationDueSource = (typeof applicationDueSource.enumValues)[number];
export type ApplicationNoteVisibility =
  (typeof applicationNoteVisibility.enumValues)[number];
export type BudgetContribution = (typeof budgetContribution.enumValues)[number];
export type AwardStatus = (typeof awardStatus.enumValues)[number];
export type AwardVerificationStatus = (typeof awardVerificationStatus.enumValues)[number];
export type DisbursementStatus = (typeof disbursementStatus.enumValues)[number];

export type ApplicationActorCapability =
  (typeof applicationActorCapability.enumValues)[number];

/**
 * Commercial vocabulary.
 *
 * A plan is a positioning decision; a plan *version* is the immutable shape of
 * that decision (names, seats, entitlements). A price hangs off a version and
 * has its own approval lifecycle, because a price is not a fact until a named
 * person approves it. Nothing here implies that a customer has been charged.
 */
export const planCategory = pgEnum("plan_category", [
  "individual",
  "business",
  "institution",
]);

export const planStatus = pgEnum("plan_status", ["draft", "active", "retired"]);

export const billingInterval = pgEnum("billing_interval", ["monthly", "annual"]);

export const priceStatus = pgEnum("price_status", [
  "draft",
  "pending_approval",
  "approved",
  "active",
  "retired",
]);

export const subscriptionStatus = pgEnum("subscription_status", [
  "pending",
  "trial",
  "active",
  "past_due",
  "suspended",
  "cancelled",
  "expired",
]);

/** How a subscription came to exist. Complimentary access is never "paid". */
export const subscriptionSource = pgEnum("subscription_source", [
  "paid",
  "complimentary",
  "contract",
]);

export const subscriptionEventKind = pgEnum("subscription_event_kind", [
  "created",
  "checkout_started",
  "activated",
  "renewed",
  "past_due",
  "suspended",
  "reinstated",
  "cancel_requested",
  "cancel_reversed",
  "cancelled",
  "expired",
  "plan_changed",
  "complimentary_granted",
  "complimentary_revoked",
]);

export const usageFeature = pgEnum("usage_feature", [
  "saved_opportunity",
  "application",
  "readiness_assessment",
  "organisation_seat",
  "report_export",
]);

export const invoiceStatus = pgEnum("invoice_status", [
  "draft",
  "issued",
  "open",
  "paid",
  "partially_paid",
  "overdue",
  "void",
  "refunded",
]);

export const invoiceLineKind = pgEnum("invoice_line_kind", [
  "plan",
  "seat",
  "adjustment",
  "credit",
]);

export const paymentProvider = pgEnum("payment_provider", ["paystack", "flutterwave"]);

export const paymentEventStatus = pgEnum("payment_event_status", [
  "received",
  "processed",
  "ignored",
  "failed",
]);

export type PlanCategory = (typeof planCategory.enumValues)[number];
export type PlanStatus = (typeof planStatus.enumValues)[number];
export type BillingInterval = (typeof billingInterval.enumValues)[number];
export type PriceStatus = (typeof priceStatus.enumValues)[number];
export type SubscriptionStatus = (typeof subscriptionStatus.enumValues)[number];
export type SubscriptionSource = (typeof subscriptionSource.enumValues)[number];
export type SubscriptionEventKind = (typeof subscriptionEventKind.enumValues)[number];
export type UsageFeatureKey = (typeof usageFeature.enumValues)[number];
export type InvoiceStatus = (typeof invoiceStatus.enumValues)[number];
export type InvoiceLineKind = (typeof invoiceLineKind.enumValues)[number];
export type PaymentProviderKey = (typeof paymentProvider.enumValues)[number];
export type PaymentEventStatus = (typeof paymentEventStatus.enumValues)[number];
