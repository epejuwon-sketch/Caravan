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
  'prize',
  'procurement',
  'scholarship',
  'fellowship',
  'accelerator',
  'research',
  'guarantee',
  'subsidy',
  'other',
]);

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
  'startup',
  'sme',
  'ngo',
  'hospital',
  'university',
  'research_institute',
  'government',
  'cooperative',
  'other',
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

export const publicationStatus = pgEnum('publication_status', [
  'draft',
  'in_review',
  'published',
  'archived',
]);

export const eligibilityKind = pgEnum('eligibility_kind', [
  'applicant_type',
  'geography',
  'organisation_age',
  'revenue',
  'registration',
  'certification',
  'co_funding',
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
