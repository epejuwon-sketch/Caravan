import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * Shared PostgreSQL enums for the CARAVAN domain.
 *
 * Enum values are the public vocabulary of the platform: they are referenced by
 * UI copy, API validation and analytics, so additions are additive only.
 */

export const userStatus = pgEnum('user_status', ['active', 'invited', 'suspended', 'deactivated']);

/** Platform-wide role. Organisation roles are held on organisation memberships. */
export const platformRole = pgEnum('platform_role', ['member', 'reviewer', 'admin', 'owner']);

export const organisationType = pgEnum('organisation_type', [
  'individual',
  'startup',
  'sme',
  'ngo',
  'hospital',
  'university',
  'research_institute',
  'government',
  'foundation',
  'investor',
  'cooperative',
  'other',
]);

export const organisationMemberRole = pgEnum('organisation_member_role', [
  'owner',
  'admin',
  'reviewer',
  'member',
]);

export const membershipStatus = pgEnum('membership_status', [
  'invited',
  'active',
  'suspended',
  'removed',
]);

export const fundingType = pgEnum('funding_type', [
  'grant',
  'loan',
  'equity',
  'venture_capital',
  'angel_investment',
  'prize',
  'procurement',
  'government_procurement',
  'corporate_procurement',
  'scholarship',
  'fellowship',
  'accelerator',
  'research',
  'guarantee',
  'subsidy',
  'technical_assistance',
  'other',
]);

/** How money or support is actually provided. Separate from the funding type. */
export const fundingModel = pgEnum('funding_model', [
  'non_repayable_grant',
  'repayable_loan',
  'equity_investment',
  'guarantee',
  'prize_award',
  'subsidy_reimbursement',
  'in_kind_support',
  'mixed',
  'other',
]);

/** Whether a stated amount is confirmed by the provider or only indicative. */
export const fundingCertainty = pgEnum('funding_certainty', ['unknown', 'estimated', 'confirmed']);

/** How much confidence CARAVAN staff have in the record's data quality. */
export const dataConfidence = pgEnum('data_confidence', ['unknown', 'low', 'medium', 'high']);

export const providerType = pgEnum('provider_type', [
  'government',
  'foundation',
  'bank',
  'development_finance_institution',
  'investor',
  'university',
  'corporate',
  'multilateral',
  'ngo',
  'intermediary',
  'other',
]);

export const sourceKind = pgEnum('source_kind', [
  'official_website',
  'official_portal',
  'public_api',
  'partner_feed',
  'manual_submission',
]);

/**
 * How CARAVAN may read a source. Only methods the retrieval service actually
 * implements are listed; anything else must be onboarded as manual submission.
 */
export const sourceAccessMethod = pgEnum('source_access_method', [
  'manual',
  'http_page',
  'json_feed',
  'rss_feed',
  'official_api',
]);

/** Lifecycle of one ingestion run. Partial completion is a real outcome, not a failure. */
export const ingestionJobStatus = pgEnum('ingestion_job_status', [
  'queued',
  'running',
  'completed',
  'partially_completed',
  'failed',
  'cancelled',
]);

export const ingestionJobTrigger = pgEnum('ingestion_job_trigger', ['manual', 'scheduled']);

/** A discovered record is a lead for a human, never a published opportunity. */
export const ingestionCandidateStatus = pgEnum('ingestion_candidate_status', [
  'pending_review',
  'promoted',
  'rejected',
  'duplicate',
]);

export const retrievalOutcome = pgEnum('retrieval_outcome', [
  'succeeded',
  'not_modified',
  'failed',
  'blocked',
]);

/** How strongly two records look like the same programme. Advisory only. */
export const duplicateMatchStrength = pgEnum('duplicate_match_strength', [
  'canonical_url',
  'provider_and_title',
  'similar_title',
]);

export const geographicScope = pgEnum('geographic_scope', [
  'global',
  'regional',
  'national',
  'subnational',
]);

export const applicantType = pgEnum('applicant_type', [
  'individual',
  'student',
  'researcher',
  'entrepreneur',
  'startup',
  'sme',
  'large_business',
  'ngo',
  'nonprofit',
  'hospital',
  'university',
  'research_institute',
  'government',
  'cooperative',
  'other',
]);

/** Maturity of the applicant organisation, used by structured eligibility rules. */
export const businessStage = pgEnum('business_stage', [
  'idea',
  'pre_seed',
  'seed',
  'early_growth',
  'growth',
  'established',
]);

/**
 * Verification lifecycle for an opportunity. Only `verified` records may be
 * published — this is enforced by a database check constraint as well as in code.
 */
export const verificationStatus = pgEnum('verification_status', [
  'unverified',
  'pending_review',
  'verified',
  'stale',
  'rejected',
]);

/**
 * Opportunity lifecycle. Draft → in review → published, then expired or withdrawn.
 * A rejected submission returns to the author for correction; archived is the
 * end state for records retired without ever being published.
 */
export const publicationStatus = pgEnum('publication_status', [
  'draft',
  'in_review',
  'published',
  'rejected',
  'expired',
  'withdrawn',
  'archived',
]);

export const eligibilityKind = pgEnum('eligibility_kind', [
  'applicant_type',
  'geography',
  'business_stage',
  'sector',
  'applicant_age',
  'education',
  'registration',
  'organisation_age',
  'operating_history',
  'revenue',
  'co_funding',
  'matching_funds',
  'project_requirement',
  'required_document',
  'certification',
  'exclusion',
  'other',
]);

export const verificationMethod = pgEnum('verification_method', [
  'manual_review',
  'document_check',
  'provider_confirmation',
  'automated_check',
]);

export const verificationResult = pgEnum('verification_result', ['pending', 'passed', 'failed']);

export const applicationStatus = pgEnum('application_status', [
  'draft',
  'preparing',
  'ready_for_review',
  'submitted',
  'under_review',
  'shortlisted',
  'awarded',
  'rejected',
  'withdrawn',
  'archived',
]);

/** Where a checklist item came from. Never inferred at render time. */
export const checklistSource = pgEnum('checklist_source', [
  'opportunity_requirement',
  'applicant_task',
  'caravan_suggestion',
]);

export const documentCategory = pgEnum('document_category', [
  'business_registration',
  'financial',
  'tax',
  'legal',
  'identification',
  'technical_proposal',
  'certificate',
  'reference',
  'other',
]);

export const documentStatus = pgEnum('document_status', [
  'pending_upload',
  'stored',
  'quarantined',
  'deleted',
]);

export const notificationChannel = pgEnum('notification_channel', ['in_app', 'email']);

/** Internal review workflow state. Never the applicant's own application status. */
export const reviewState = pgEnum('review_state', [
  'assigned',
  'in_review',
  'info_requested',
  'completed',
]);

/** An internal recommendation. It is not a funder decision and never changes the application. */
export const reviewRecommendation = pgEnum('review_recommendation', [
  'proceed',
  'further_preparation',
  'do_not_proceed',
  'unable_to_assess',
]);

export const reviewAssessmentVerdict = pgEnum('review_assessment_verdict', [
  'meets',
  'partially_meets',
  'does_not_meet',
  'unable_to_assess',
]);

export const reviewCommentKind = pgEnum('review_comment_kind', [
  'note',
  'info_request',
  'response',
]);

/**
 * `internal` is visible to organisation reviewers and managers only. `shared` is
 * the one channel an applicant can read: an information request and its answer.
 */
export const reviewCommentVisibility = pgEnum('review_comment_visibility', ['internal', 'shared']);

export const actorType = pgEnum('actor_type', ['user', 'system', 'integration']);

/** Who owns a subscription. A subscription is never shared across scopes. */
export const billingScope = pgEnum('billing_scope', ['user', 'organisation']);

export const billingInterval = pgEnum('billing_interval', ['month', 'year']);

/**
 * `cancelled` means "will not renew"; the subscription still entitles until
 * `current_period_end`. `expired` is terminal.
 */
export const subscriptionStatus = pgEnum('subscription_status', [
  'pending',
  'trialing',
  'active',
  'past_due',
  'suspended',
  'cancelled',
  'expired',
]);

export const invoiceStatus = pgEnum('invoice_status', ['open', 'paid', 'void', 'uncollectible']);

/** An attempt is what we asked the provider to do. It is not a payment. */
export const paymentAttemptStatus = pgEnum('payment_attempt_status', [
  'pending',
  'succeeded',
  'failed',
  'abandoned',
]);

/** A transaction only exists after the provider confirmed the money moved. */
export const paymentTransactionStatus = pgEnum('payment_transaction_status', [
  'succeeded',
  'reversed',
]);

export const refundStatus = pgEnum('refund_status', ['pending', 'succeeded', 'failed']);

/**
 * An integration principal is a machine identity, never a person. It is active
 * until a human suspends or revokes it; revocation is immediate and permanent.
 */
export const integrationClientStatus = pgEnum('integration_client_status', [
  'active',
  'suspended',
  'revoked',
]);

/**
 * A proposed action is a request from an integration for a change CARAVAN will
 * not perform on its own authority. Only `pending` can be decided, and only a
 * human can move it.
 */
export const proposedActionStatus = pgEnum('proposed_action_status', [
  'pending',
  'approved',
  'rejected',
  'expired',
  'executed',
  'failed',
]);

export const webhookEventStatus = pgEnum('webhook_event_status', [
  'received',
  'processed',
  'ignored',
  'rejected',
]);

/** What a usage record counts. One metric per row; never a mixed bag. */
export const usageMetric = pgEnum('usage_metric', [
  'saved_opportunities',
  'active_applications',
  'auriela_turns',
  'organisation_seats',
]);

/** Whose allowance a usage record consumes. */
export const usageSubject = pgEnum('usage_subject', ['user', 'organisation']);

/** Sales inbox lifecycle. `reviewing`/`declined`/`converted` extend the original five. */
export const salesEnquiryStatus = pgEnum('sales_enquiry_status', [
  'new',
  'reviewing',
  'contacted',
  'qualified',
  'converted',
  'declined',
  'closed',
  'spam',
]);

/** What happened to a sales enquiry. Every mutation writes one of these. */
export const salesEnquiryEventKind = pgEnum('sales_enquiry_event_kind', [
  'created',
  'assigned',
  'unassigned',
  'status_changed',
  'note_added',
]);

export const subscriptionTier = pgEnum('subscription_tier', [
  'free',
  'starter',
  'pro',
  'business',
  'enterprise',
  'institutional',
  'custom',
]);

/**
 * Provider verification is a statement about the *organisation*, not about any
 * single opportunity. An opportunity still has to satisfy its own source and
 * publication requirements before it can be seen publicly.
 */
export const providerVerificationStatus = pgEnum('provider_verification_status', [
  'unverified',
  'pending_review',
  'verified',
  'rejected',
  'suspended',
  'expired',
]);

export const providerVerificationAction = pgEnum('provider_verification_action', [
  'submitted',
  'approved',
  'rejected',
  'suspended',
  'reinstated',
  'revoked',
  'expired',
]);

/** What the funding provider itself decided about an application. */
export const providerDecision = pgEnum('provider_decision', [
  'received',
  'under_review',
  'information_requested',
  'shortlisted',
  'awarded',
  'rejected',
  'withdrawn',
]);

export const providerMessageKind = pgEnum('provider_message_kind', [
  'message',
  'info_request',
  'response',
]);

export const providerMessageVisibility = pgEnum('provider_message_visibility', [
  'internal',
  'shared',
]);

/** What a partner grant gives access to. Exactly one target is set. */
export const partnerGrantScope = pgEnum('partner_grant_scope', ['opportunity', 'application']);

export type ProviderVerificationStatus = (typeof providerVerificationStatus.enumValues)[number];
export type ProviderVerificationAction = (typeof providerVerificationAction.enumValues)[number];
export type ProviderDecision = (typeof providerDecision.enumValues)[number];
export type ProviderMessageKind = (typeof providerMessageKind.enumValues)[number];
export type ProviderMessageVisibility = (typeof providerMessageVisibility.enumValues)[number];
export type PartnerGrantScope = (typeof partnerGrantScope.enumValues)[number];

export type UserStatus = (typeof userStatus.enumValues)[number];
export type PlatformRole = (typeof platformRole.enumValues)[number];
export type OrganisationType = (typeof organisationType.enumValues)[number];
export type OrganisationMemberRole = (typeof organisationMemberRole.enumValues)[number];
export type MembershipStatus = (typeof membershipStatus.enumValues)[number];
export type FundingType = (typeof fundingType.enumValues)[number];
export type FundingModel = (typeof fundingModel.enumValues)[number];
export type FundingCertainty = (typeof fundingCertainty.enumValues)[number];
export type DataConfidence = (typeof dataConfidence.enumValues)[number];
export type BusinessStage = (typeof businessStage.enumValues)[number];
export type ProviderType = (typeof providerType.enumValues)[number];
export type SourceKind = (typeof sourceKind.enumValues)[number];
export type GeographicScope = (typeof geographicScope.enumValues)[number];
export type ApplicantType = (typeof applicantType.enumValues)[number];
export type VerificationStatus = (typeof verificationStatus.enumValues)[number];
export type PublicationStatus = (typeof publicationStatus.enumValues)[number];
export type EligibilityKind = (typeof eligibilityKind.enumValues)[number];
export type VerificationMethod = (typeof verificationMethod.enumValues)[number];
export type VerificationResult = (typeof verificationResult.enumValues)[number];
export type ApplicationStatus = (typeof applicationStatus.enumValues)[number];
export type DocumentStatus = (typeof documentStatus.enumValues)[number];
export type ChecklistSource = (typeof checklistSource.enumValues)[number];
export type DocumentCategory = (typeof documentCategory.enumValues)[number];
export type NotificationChannel = (typeof notificationChannel.enumValues)[number];
export type ReviewState = (typeof reviewState.enumValues)[number];
export type ReviewRecommendation = (typeof reviewRecommendation.enumValues)[number];
export type ReviewAssessmentVerdict = (typeof reviewAssessmentVerdict.enumValues)[number];
export type ReviewCommentKind = (typeof reviewCommentKind.enumValues)[number];
export type ReviewCommentVisibility = (typeof reviewCommentVisibility.enumValues)[number];
export type ActorType = (typeof actorType.enumValues)[number];
export type SubscriptionTier = (typeof subscriptionTier.enumValues)[number];
export type BillingScope = (typeof billingScope.enumValues)[number];
export type BillingInterval = (typeof billingInterval.enumValues)[number];
export type SubscriptionStatus = (typeof subscriptionStatus.enumValues)[number];
export type InvoiceStatus = (typeof invoiceStatus.enumValues)[number];
export type PaymentAttemptStatus = (typeof paymentAttemptStatus.enumValues)[number];
export type PaymentTransactionStatus = (typeof paymentTransactionStatus.enumValues)[number];
export type RefundStatus = (typeof refundStatus.enumValues)[number];
export type WebhookEventStatus = (typeof webhookEventStatus.enumValues)[number];
export type UsageMetric = (typeof usageMetric.enumValues)[number];
export type UsageSubjectType = (typeof usageSubject.enumValues)[number];
export type SalesEnquiryStatus = (typeof salesEnquiryStatus.enumValues)[number];
export type SalesEnquiryEventKind = (typeof salesEnquiryEventKind.enumValues)[number];
export type IntegrationClientStatus = (typeof integrationClientStatus.enumValues)[number];
export type ProposedActionStatus = (typeof proposedActionStatus.enumValues)[number];

/**
 * OLAJI security intelligence vocabulary.
 *
 * Categories describe the part of CARAVAN an event came from. Risk levels are
 * review priorities, not accusations: `informational` exists so a deterministic
 * signal can be recorded without implying wrongdoing. Severity (how much damage
 * the behaviour could cause) and confidence (how sure the rule is) are separate
 * columns, because a certain observation of a trivial action is not a serious
 * finding.
 */
export const securityEventCategory = pgEnum('security_event_category', [
  'identity',
  'session',
  'account',
  'application',
  'opportunity',
  'document',
  'payment',
  'integration',
  'administration',
  'ingestion',
  'abuse',
]);

/**
 * How much a stored event can be trusted. `authoritative` events come from
 * CARAVAN's own modules, `derived` events were computed by OLAJI from other
 * records, and `reported` events were supplied by a caller that is not the
 * system of record. A `reported` event may inform a review; it may never be
 * treated as proof on its own.
 */
export const securityEventTrust = pgEnum('security_event_trust', [
  'authoritative',
  'derived',
  'reported',
]);

export const securityProcessingStatus = pgEnum('security_processing_status', [
  'pending',
  'processed',
  'failed',
]);

export const riskLevel = pgEnum('risk_level', [
  'informational',
  'low',
  'medium',
  'high',
  'critical',
]);

export const riskReviewStatus = pgEnum('risk_review_status', [
  'open',
  'in_review',
  'confirmed',
  'dismissed',
]);

/**
 * What a reviewer concluded, as distinct from where the finding sits in the
 * review workflow. `review_status` says whether a finding is open, being read
 * or closed; this says *why* it was closed. Keeping them apart means a rule's
 * false-positive rate can be counted without parsing free text, and a finding
 * that is merely being investigated is not counted as either confirmed or
 * dismissed.
 */
export const riskReviewOutcome = pgEnum('risk_review_outcome', [
  'confirmed_violation',
  'benign',
  'insufficient_evidence',
  'duplicate',
  'needs_investigation',
]);

export const securityPolicyStatus = pgEnum('security_policy_status', [
  'draft',
  'active',
  'retired',
]);

export const securityCaseStatus = pgEnum('security_case_status', [
  'open',
  'triaged',
  'investigating',
  'resolved',
  'closed',
]);

/**
 * What a case timeline entry records. Notes are free text from a reviewer;
 * every other kind is written by the workflow itself, so the timeline cannot
 * silently lose a state change.
 */
export const securityCaseActivityKind = pgEnum('security_case_activity_kind', [
  'opened',
  'note',
  'status_change',
  'assignment',
  'severity_change',
  'finding_linked',
  'finding_unlinked',
  'resolution',
  // Milestone 7: acknowledgement, relationship changes and SLA governance are
  // timeline events of their own, so the case history shows who did what.
  'acknowledged',
  'relationship_linked',
  'relationship_withdrawn',
  'sla_paused',
  'sla_resumed',
  'sla_escalated',
]);

export type SecurityCaseActivityKind = (typeof securityCaseActivityKind.enumValues)[number];

/**
 * How urgent an operational alert is. Derived deterministically from the
 * finding's level and confidence by a versioned routing policy, never chosen by
 * a person at raise time.
 */
export const securityAlertPriority = pgEnum('security_alert_priority', [
  'low',
  'normal',
  'high',
  'urgent',
]);

/**
 * The operational alert lifecycle.
 *
 * `ready` means routed and waiting for delivery. `delivery_failed` keeps the
 * alert and its error so a bounded retry can run; `suppressed` is the only
 * terminal state and always carries a written reason.
 */
export const securityAlertState = pgEnum('security_alert_state', [
  'pending',
  'ready',
  'delivered',
  'acknowledged',
  'escalated',
  'resolved',
  'delivery_failed',
  'suppressed',
]);

/**
 * Outbound notification channels. `in_app` needs no provider; the others are
 * adapters that are only usable when an operator configures them and a test
 * delivery is accepted. `push` has no adapter in this build and is reported as
 * not implemented rather than shown as available.
 */
export const securityNotificationChannel = pgEnum('security_notification_channel', [
  'in_app',
  'email',
  'sms',
  'push',
  'pager',
]);

/**
 * The honest lifecycle of one outbound message.
 *
 * `queued` is not sent; `accepted` is the provider taking responsibility, not a
 * person receiving anything; `delivered` is only ever set from a verified
 * provider receipt. `dead` is terminal and needs a person.
 */
export const securityDeliveryState = pgEnum('security_delivery_state', [
  'queued',
  'claimed',
  'submitted',
  'accepted',
  'delivered',
  'failed',
  'dead',
  'skipped',
  'cancelled',
]);

export const securityReceiptOutcome = pgEnum('security_receipt_outcome', [
  'delivered',
  'bounced',
  'failed',
  'unknown',
]);

export type SecurityNotificationChannel = (typeof securityNotificationChannel.enumValues)[number];
export type SecurityDeliveryState = (typeof securityDeliveryState.enumValues)[number];
export type SecurityReceiptOutcome = (typeof securityReceiptOutcome.enumValues)[number];

export const securityAlertActivityKind = pgEnum('security_alert_activity_kind', [
  'created',
  'delivered',
  'delivery_failed',
  'acknowledged',
  'assigned',
  'escalated',
  'resolved',
  'reopened',
  'suppressed',
  'case_linked',
  'note',
]);

export type SecurityAlertPriority = (typeof securityAlertPriority.enumValues)[number];
export type SecurityAlertState = (typeof securityAlertState.enumValues)[number];
export type SecurityAlertActivityKind = (typeof securityAlertActivityKind.enumValues)[number];

export type SecurityEventCategory = (typeof securityEventCategory.enumValues)[number];
export type SecurityEventTrust = (typeof securityEventTrust.enumValues)[number];
export type SecurityProcessingStatus = (typeof securityProcessingStatus.enumValues)[number];
export type RiskLevel = (typeof riskLevel.enumValues)[number];
export type RiskReviewStatus = (typeof riskReviewStatus.enumValues)[number];
export type RiskReviewOutcome = (typeof riskReviewOutcome.enumValues)[number];
export type SecurityPolicyStatus = (typeof securityPolicyStatus.enumValues)[number];
export type SecurityCaseStatus = (typeof securityCaseStatus.enumValues)[number];

/** Who produced a stored AURIELA turn. System prompts are never persisted. */
export const aurielaMessageRole = pgEnum('auriela_message_role', ['user', 'assistant']);

/* ------------------------------------------------------------------ */
/* Security response (OLAJI milestone 6)                               */
/* ------------------------------------------------------------------ */

/**
 * The closed set of response actions OLAJI may propose. Every value here has a
 * real service behind it in `modules/olaji/response/catalogue.ts`; an operation
 * without a supported, scoped service is not in this list, and adding one is a
 * deliberate act rather than a configuration change.
 */
export const securityResponseAction = pgEnum('security_response_action', [
  'session_revoke',
  'session_revoke_all',
  'integration_token_revoke',
  'integration_principal_suspend',
]);

/**
 * The kind of record an action addresses. Stored beside the target id so a
 * proposal cannot be re-pointed at a different table by changing one column.
 */
export const securityResponseTargetType = pgEnum('security_response_target_type', [
  'session',
  'user_sessions',
  'integration_token',
  'integration_principal',
]);

/**
 * Proposal lifecycle. `executing` is a claim, not a decision: it exists so two
 * workers cannot run the same proposal at once.
 */
export const securityResponseStatus = pgEnum('security_response_status', [
  'draft',
  'submitted',
  'approved',
  'rejected',
  'expired',
  'executing',
  'completed',
  'failed',
  'reversed',
]);

export const securityResponseDecision = pgEnum('security_response_decision', [
  'approved',
  'rejected',
]);

/** Timeline entry kinds for a proposal. */
export const securityResponseActivityKind = pgEnum('security_response_activity_kind', [
  'created',
  'submitted',
  'approved',
  'rejected',
  'expired',
  'execution_started',
  'executed',
  'execution_failed',
  'containment_expired',
  'restored',
  'restoration_conflict',
  'recovery_task_created',
  'recovery_task_completed',
  'note',
]);

/**
 * Outcome of the last containment attempt, kept separate from the proposal's
 * status so "reversed" is never implied by a failed restore.
 */
export const securityResponseRecoveryState = pgEnum('security_response_recovery_state', [
  'not_required',
  'pending',
  'restored',
  'conflicted',
  'task_open',
]);

export const securityRecoveryTaskStatus = pgEnum('security_recovery_task_status', [
  'open',
  'done',
  'cancelled',
]);

export type SecurityResponseAction = (typeof securityResponseAction.enumValues)[number];
export type SecurityResponseTargetType = (typeof securityResponseTargetType.enumValues)[number];
export type SecurityResponseStatus = (typeof securityResponseStatus.enumValues)[number];
export type SecurityResponseDecision = (typeof securityResponseDecision.enumValues)[number];
export type SecurityResponseActivityKind = (typeof securityResponseActivityKind.enumValues)[number];
export type SecurityResponseRecoveryState =
  (typeof securityResponseRecoveryState.enumValues)[number];
export type SecurityRecoveryTaskStatus = (typeof securityRecoveryTaskStatus.enumValues)[number];

/* ------------------------------------------------------------------ */
/* Cross-case intelligence and SLA governance (OLAJI milestone 7)      */
/* ------------------------------------------------------------------ */

/**
 * The closed set of ways two investigation cases may be related. Each value
 * says only what the evidence supports: `same_subject` is a shared subject
 * reference, never a conclusion that two people are one person.
 */
export const securityCaseRelationshipType = pgEnum('security_case_relationship_type', [
  'same_subject',
  'shared_integration',
  'shared_finding',
  'related_pattern',
  'duplicate',
  'follow_on',
  'operator_defined',
]);

/**
 * `suggested` is inert — a rule proposed the link and nothing has been decided.
 * Only a person moves a row to `confirmed`, and only a person withdraws one.
 */
export const securityCaseRelationshipStatus = pgEnum('security_case_relationship_status', [
  'suggested',
  'confirmed',
  'withdrawn',
]);

/** SLA priority, derived from the case severity at clock start and then fixed. */
export const securitySlaPriority = pgEnum('security_sla_priority', [
  'urgent',
  'high',
  'normal',
  'low',
]);

/** The deadlines a clock tracks. One case can breach at most one of each. */
export const securitySlaTarget = pgEnum('security_sla_target', [
  'acknowledgement',
  'assignment',
  'first_update',
  'review',
  'escalation',
  'resolution',
]);

/**
 * `running` is the normal state, `paused` freezes the remaining time, `met`
 * means every required target was reached inside its deadline, and `breached`
 * means at least one deadline passed unreached.
 */
export const securitySlaState = pgEnum('security_sla_state', [
  'running',
  'paused',
  'met',
  'breached',
]);

export const securitySlaEventKind = pgEnum('security_sla_event_kind', [
  'started',
  'paused',
  'resumed',
  'breached',
  'met',
  'restarted',
]);

export const securityCaseEscalationKind = pgEnum('security_case_escalation_kind', [
  'approaching_deadline',
  'breach',
]);

export const securityCaseEscalationState = pgEnum('security_case_escalation_state', [
  'open',
  'acknowledged',
  'resolved',
]);

export type SecurityCaseRelationshipType = (typeof securityCaseRelationshipType.enumValues)[number];
export type SecurityCaseRelationshipStatus =
  (typeof securityCaseRelationshipStatus.enumValues)[number];
export type SecuritySlaPriority = (typeof securitySlaPriority.enumValues)[number];
export type SecuritySlaTarget = (typeof securitySlaTarget.enumValues)[number];
export type SecuritySlaState = (typeof securitySlaState.enumValues)[number];
export type SecuritySlaEventKind = (typeof securitySlaEventKind.enumValues)[number];
export type SecurityCaseEscalationKind = (typeof securityCaseEscalationKind.enumValues)[number];
export type SecurityCaseEscalationState = (typeof securityCaseEscalationState.enumValues)[number];
