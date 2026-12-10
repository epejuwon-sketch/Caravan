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
  'submitted',
  'under_review',
  'shortlisted',
  'awarded',
  'rejected',
  'withdrawn',
]);

export const documentStatus = pgEnum('document_status', [
  'pending_upload',
  'stored',
  'quarantined',
  'deleted',
]);

export const notificationChannel = pgEnum('notification_channel', ['in_app', 'email']);

export const actorType = pgEnum('actor_type', ['user', 'system', 'integration']);

export const subscriptionTier = pgEnum('subscription_tier', [
  'free',
  'starter',
  'pro',
  'business',
  'enterprise',
  'institutional',
  'custom',
]);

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
export type NotificationChannel = (typeof notificationChannel.enumValues)[number];
export type ActorType = (typeof actorType.enumValues)[number];
export type SubscriptionTier = (typeof subscriptionTier.enumValues)[number];
