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
  "other",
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
  "other",
]);

export const opportunityStatus = pgEnum("opportunity_status", [
  "draft",
  "pending_review",
  "verified",
  "published",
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
  "stale",
  "unreachable",
]);

export const sourceCheckOutcome = pgEnum("source_check_outcome", [
  "ok",
  "changed",
  "unreachable",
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

export const applicationStatus = pgEnum("application_status", [
  "draft",
  "preparing",
  "submitted",
  "under_review",
  "successful",
  "unsuccessful",
  "withdrawn",
  "closed",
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
export type ActorType = (typeof actorType.enumValues)[number];
export type DocumentUploadStatus = (typeof documentUploadStatus.enumValues)[number];
export type DocumentVerificationStatus =
  (typeof documentVerificationStatus.enumValues)[number];
export type ApplicationStatus = (typeof applicationStatus.enumValues)[number];

export const authTokenPurpose = pgEnum("auth_token_purpose", [
  "email_verification",
  "password_reset",
]);

export type AuthTokenPurpose = (typeof authTokenPurpose.enumValues)[number];
