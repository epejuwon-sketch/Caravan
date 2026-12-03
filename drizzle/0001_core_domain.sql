CREATE TYPE "public"."actor_type" AS ENUM('user', 'system', 'automation');--> statement-breakpoint
CREATE TYPE "public"."applicant_profile_status" AS ENUM('incomplete', 'in_progress', 'complete');--> statement-breakpoint
CREATE TYPE "public"."application_status" AS ENUM('draft', 'preparing', 'submitted', 'under_review', 'successful', 'unsuccessful', 'withdrawn', 'closed');--> statement-breakpoint
CREATE TYPE "public"."document_upload_status" AS ENUM('pending', 'uploaded', 'quarantined', 'failed');--> statement-breakpoint
CREATE TYPE "public"."document_verification_status" AS ENUM('unverified', 'verified', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."eligibility_criterion_type" AS ENUM('applicant_type', 'country', 'region', 'city', 'organisation_type', 'business_stage', 'sector', 'organisation_size', 'organisation_age', 'custom');--> statement-breakpoint
CREATE TYPE "public"."eligibility_requirement" AS ENUM('required', 'preferred', 'excluded', 'unknown');--> statement-breakpoint
CREATE TYPE "public"."evidence_source_type" AS ENUM('provider_page', 'application_page', 'programme_announcement', 'government_publication', 'supporting_document', 'other');--> statement-breakpoint
CREATE TYPE "public"."evidence_status" AS ENUM('pending', 'accepted', 'rejected', 'stale', 'unreachable');--> statement-breakpoint
CREATE TYPE "public"."geographic_scope" AS ENUM('local', 'subnational', 'national', 'regional', 'international');--> statement-breakpoint
CREATE TYPE "public"."membership_role" AS ENUM('owner', 'administrator', 'member', 'viewer');--> statement-breakpoint
CREATE TYPE "public"."membership_status" AS ENUM('invited', 'active', 'suspended', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."opportunity_status" AS ENUM('draft', 'pending_review', 'verified', 'published', 'rejected', 'expired', 'archived');--> statement-breakpoint
CREATE TYPE "public"."opportunity_type" AS ENUM('grant', 'competition', 'accelerator', 'fellowship', 'support_programme', 'loan', 'equity_investment', 'prize', 'other');--> statement-breakpoint
CREATE TYPE "public"."organisation_size" AS ENUM('micro', 'small', 'medium', 'large');--> statement-breakpoint
CREATE TYPE "public"."organisation_status" AS ENUM('active', 'archived');--> statement-breakpoint
CREATE TYPE "public"."provider_verification_status" AS ENUM('unverified', 'under_review', 'verified', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."registration_status" AS ENUM('unknown', 'unregistered', 'pending', 'registered', 'verified');--> statement-breakpoint
CREATE TYPE "public"."source_check_outcome" AS ENUM('ok', 'changed', 'unreachable');--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('active', 'suspended', 'deactivated', 'deleted');--> statement-breakpoint
CREATE TABLE "administrative_regions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"country_code" char(2) NOT NULL,
	"code" varchar(20) NOT NULL,
	"name" varchar(120) NOT NULL,
	"kind" varchar(32) DEFAULT 'state' NOT NULL,
	"parent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "administrative_regions_kind_allowed" CHECK ("administrative_regions"."kind" in ('state', 'province', 'region', 'federal_capital_territory', 'county', 'district')),
	CONSTRAINT "administrative_regions_not_own_parent" CHECK ("administrative_regions"."parent_id" is null or "administrative_regions"."parent_id" <> "administrative_regions"."id")
);
--> statement-breakpoint
CREATE TABLE "cities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"country_code" char(2) NOT NULL,
	"region_id" uuid,
	"name" varchar(120) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cities_name_not_blank" CHECK (length(btrim("cities"."name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "countries" (
	"code" char(2) PRIMARY KEY NOT NULL,
	"name" varchar(120) NOT NULL,
	"default_currency_code" char(3) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "countries_code_uppercase" CHECK ("countries"."code" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "currencies" (
	"code" char(3) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"minor_unit" smallint NOT NULL,
	"symbol" varchar(8),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "currencies_code_uppercase" CHECK ("currencies"."code" ~ '^[A-Z]{3}$'),
	CONSTRAINT "currencies_minor_unit_range" CHECK ("currencies"."minor_unit" between 0 and 4)
);
--> statement-breakpoint
CREATE TABLE "applicant_types" (
	"slug" varchar(40) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "applicant_types_slug_format" CHECK ("applicant_types"."slug" ~ '^[a-z][a-z0-9-]*$')
);
--> statement-breakpoint
CREATE TABLE "business_stages" (
	"slug" varchar(40) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_stages_slug_format" CHECK ("business_stages"."slug" ~ '^[a-z][a-z0-9-]*$')
);
--> statement-breakpoint
CREATE TABLE "document_categories" (
	"slug" varchar(40) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_categories_slug_format" CHECK ("document_categories"."slug" ~ '^[a-z][a-z0-9-]*$')
);
--> statement-breakpoint
CREATE TABLE "funding_categories" (
	"slug" varchar(48) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" text NOT NULL,
	"parent_slug" varchar(48),
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "funding_categories_slug_format" CHECK ("funding_categories"."slug" ~ '^[a-z][a-z0-9-]*$'),
	CONSTRAINT "funding_categories_not_own_parent" CHECK ("funding_categories"."parent_slug" is null or "funding_categories"."parent_slug" <> "funding_categories"."slug")
);
--> statement-breakpoint
CREATE TABLE "organisation_types" (
	"slug" varchar(40) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisation_types_slug_format" CHECK ("organisation_types"."slug" ~ '^[a-z][a-z0-9-]*$')
);
--> statement-breakpoint
CREATE TABLE "provider_types" (
	"slug" varchar(40) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_types_slug_format" CHECK ("provider_types"."slug" ~ '^[a-z][a-z0-9-]*$')
);
--> statement-breakpoint
CREATE TABLE "sectors" (
	"slug" varchar(40) PRIMARY KEY NOT NULL,
	"name" varchar(80) NOT NULL,
	"description" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sectors_slug_format" CHECK ("sectors"."slug" ~ '^[a-z][a-z0-9-]*$')
);
--> statement-breakpoint
CREATE TABLE "applicant_profile_categories" (
	"profile_id" uuid NOT NULL,
	"category_slug" varchar(48) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "applicant_profile_categories_profile_id_category_slug_pk" PRIMARY KEY("profile_id","category_slug")
);
--> statement-breakpoint
CREATE TABLE "applicant_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"applicant_type_slug" varchar(40) NOT NULL,
	"country_code" char(2),
	"region_id" uuid,
	"city_id" uuid,
	"headline" varchar(160),
	"background" text,
	"completion_status" "applicant_profile_status" DEFAULT 'incomplete' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "applicant_profiles_headline_not_blank" CHECK ("applicant_profiles"."headline" is null or length(btrim("applicant_profiles"."headline")) > 0)
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(320) NOT NULL,
	"email_normalized" varchar(320) NOT NULL,
	"display_name" varchar(120),
	"status" "user_status" DEFAULT 'active' NOT NULL,
	"email_verified_at" timestamp with time zone,
	"preferred_locale" varchar(35) DEFAULT 'en' NOT NULL,
	"preferred_country_code" char(2),
	"timezone" varchar(64) DEFAULT 'Africa/Lagos' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "users_email_normalized_matches_email" CHECK (lower(btrim("users"."email")) = "users"."email_normalized"),
	CONSTRAINT "users_email_normalized_is_lowercase" CHECK ("users"."email_normalized" = lower("users"."email_normalized")),
	CONSTRAINT "users_email_shape" CHECK ("users"."email_normalized" ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
	CONSTRAINT "users_deleted_at_matches_status" CHECK (("users"."status" = 'deleted') = ("users"."deleted_at" is not null)),
	CONSTRAINT "users_display_name_not_blank" CHECK ("users"."display_name" is null or length(btrim("users"."display_name")) > 0)
);
--> statement-breakpoint
CREATE TABLE "organisation_memberships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"user_id" uuid,
	"invited_email" varchar(320),
	"role" "membership_role" NOT NULL,
	"status" "membership_status" DEFAULT 'invited' NOT NULL,
	"invited_by_user_id" uuid,
	"invited_at" timestamp with time zone,
	"joined_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisation_memberships_identity_present" CHECK ("organisation_memberships"."user_id" is not null or "organisation_memberships"."invited_email" is not null),
	CONSTRAINT "organisation_memberships_invited_email_shape" CHECK ("organisation_memberships"."invited_email" is null or "organisation_memberships"."invited_email" ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
	CONSTRAINT "organisation_memberships_active_requires_user" CHECK ("organisation_memberships"."status" <> 'active' or "organisation_memberships"."user_id" is not null),
	CONSTRAINT "organisation_memberships_joined_at_matches_status" CHECK ("organisation_memberships"."status" <> 'active' or "organisation_memberships"."joined_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "organisations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"legal_name" varchar(200) NOT NULL,
	"display_name" varchar(200) NOT NULL,
	"organisation_type_slug" varchar(40) NOT NULL,
	"country_code" char(2) NOT NULL,
	"region_id" uuid,
	"city_id" uuid,
	"website_url" text,
	"registration_status" "registration_status" DEFAULT 'unknown' NOT NULL,
	"registration_identifier" varchar(120),
	"sector_slug" varchar(40),
	"size_category" "organisation_size",
	"description" text,
	"status" "organisation_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "organisations_names_not_blank" CHECK (length(btrim("organisations"."legal_name")) > 0 and length(btrim("organisations"."display_name")) > 0),
	CONSTRAINT "organisations_website_scheme" CHECK ("organisations"."website_url" is null or "organisations"."website_url" ~ '^https?://[^[:space:]]+$'),
	CONSTRAINT "organisations_archived_at_matches_status" CHECK (("organisations"."status" = 'archived') = ("organisations"."archived_at" is not null)),
	CONSTRAINT "organisations_registration_identifier_not_blank" CHECK ("organisations"."registration_identifier" is null or length(btrim("organisations"."registration_identifier")) > 0)
);
--> statement-breakpoint
CREATE TABLE "funding_providers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(120) NOT NULL,
	"official_name" varchar(200) NOT NULL,
	"display_name" varchar(200) NOT NULL,
	"provider_type_slug" varchar(40) NOT NULL,
	"official_website_url" text NOT NULL,
	"contact_url" text,
	"country_code" char(2),
	"description" text,
	"verification_status" "provider_verification_status" DEFAULT 'unverified' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "funding_providers_slug_format" CHECK ("funding_providers"."slug" ~ '^[a-z0-9][a-z0-9-]*$'),
	CONSTRAINT "funding_providers_names_not_blank" CHECK (length(btrim("funding_providers"."official_name")) > 0 and length(btrim("funding_providers"."display_name")) > 0),
	CONSTRAINT "funding_providers_website_scheme" CHECK ("funding_providers"."official_website_url" ~ '^https?://[^[:space:]]+$'),
	CONSTRAINT "funding_providers_contact_url_scheme" CHECK ("funding_providers"."contact_url" is null or "funding_providers"."contact_url" ~ '^https?://[^[:space:]]+$')
);
--> statement-breakpoint
CREATE TABLE "opportunities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(160) NOT NULL,
	"title" varchar(200) NOT NULL,
	"summary" varchar(400) NOT NULL,
	"description" text NOT NULL,
	"provider_id" uuid NOT NULL,
	"opportunity_type" "opportunity_type" NOT NULL,
	"status" "opportunity_status" DEFAULT 'draft' NOT NULL,
	"opens_at" timestamp with time zone,
	"closes_at" timestamp with time zone,
	"deadline_timezone" varchar(64) DEFAULT 'Africa/Lagos' NOT NULL,
	"funding_min_minor" bigint,
	"funding_max_minor" bigint,
	"currency_code" char(3),
	"geographic_scope" "geographic_scope" DEFAULT 'national' NOT NULL,
	"application_url" text,
	"information_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"published_at" timestamp with time zone,
	"archived_at" timestamp with time zone,
	CONSTRAINT "opportunities_slug_format" CHECK ("opportunities"."slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
	CONSTRAINT "opportunities_text_not_blank" CHECK (length(btrim("opportunities"."title")) > 0 and length(btrim("opportunities"."summary")) > 0 and length(btrim("opportunities"."description")) > 0),
	CONSTRAINT "opportunities_deadline_order" CHECK ("opportunities"."opens_at" is null or "opportunities"."closes_at" is null or "opportunities"."closes_at" > "opportunities"."opens_at"),
	CONSTRAINT "opportunities_funding_non_negative" CHECK (("opportunities"."funding_min_minor" is null or "opportunities"."funding_min_minor" >= 0) and ("opportunities"."funding_max_minor" is null or "opportunities"."funding_max_minor" >= 0)),
	CONSTRAINT "opportunities_funding_order" CHECK ("opportunities"."funding_min_minor" is null or "opportunities"."funding_max_minor" is null or "opportunities"."funding_max_minor" >= "opportunities"."funding_min_minor"),
	CONSTRAINT "opportunities_funding_ceiling" CHECK (("opportunities"."funding_min_minor" is null or "opportunities"."funding_min_minor" <= 1000000000000000) and ("opportunities"."funding_max_minor" is null or "opportunities"."funding_max_minor" <= 1000000000000000)),
	CONSTRAINT "opportunities_funding_requires_currency" CHECK (("opportunities"."funding_min_minor" is null and "opportunities"."funding_max_minor" is null) or "opportunities"."currency_code" is not null),
	CONSTRAINT "opportunities_application_url_scheme" CHECK ("opportunities"."application_url" is null or "opportunities"."application_url" ~ '^https?://[^[:space:]]+$'),
	CONSTRAINT "opportunities_information_url_scheme" CHECK ("opportunities"."information_url" is null or "opportunities"."information_url" ~ '^https?://[^[:space:]]+$'),
	CONSTRAINT "opportunities_published_at_matches_status" CHECK (("opportunities"."status" in ('published', 'expired', 'archived')) = ("opportunities"."published_at" is not null)),
	CONSTRAINT "opportunities_archived_at_matches_status" CHECK (("opportunities"."status" = 'archived') = ("opportunities"."archived_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "opportunity_categories" (
	"opportunity_id" uuid NOT NULL,
	"category_slug" varchar(48) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_categories_opportunity_id_category_slug_pk" PRIMARY KEY("opportunity_id","category_slug")
);
--> statement-breakpoint
CREATE TABLE "opportunity_countries" (
	"opportunity_id" uuid NOT NULL,
	"country_code" char(2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_countries_opportunity_id_country_code_pk" PRIMARY KEY("opportunity_id","country_code")
);
--> statement-breakpoint
CREATE TABLE "opportunity_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"from_status" "opportunity_status",
	"to_status" "opportunity_status" NOT NULL,
	"actor_type" "actor_type" NOT NULL,
	"actor_user_id" uuid,
	"evidence_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_status_history_human_required" CHECK ("opportunity_status_history"."to_status" not in ('verified', 'published') or ("opportunity_status_history"."actor_type" = 'user' and "opportunity_status_history"."actor_user_id" is not null)),
	CONSTRAINT "opportunity_status_history_change_is_real" CHECK ("opportunity_status_history"."from_status" is null or "opportunity_status_history"."from_status" <> "opportunity_status_history"."to_status"),
	CONSTRAINT "opportunity_status_history_user_actor" CHECK ("opportunity_status_history"."actor_type" <> 'user' or "opportunity_status_history"."actor_user_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "opportunity_source_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" "source_check_outcome" NOT NULL,
	"http_status" smallint,
	"content_sha256" char(64),
	"note" text,
	CONSTRAINT "opportunity_source_checks_http_status_range" CHECK ("opportunity_source_checks"."http_status" is null or "opportunity_source_checks"."http_status" between 100 and 599),
	CONSTRAINT "opportunity_source_checks_hash_format" CHECK ("opportunity_source_checks"."content_sha256" is null or "opportunity_source_checks"."content_sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "opportunity_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"source_url" text NOT NULL,
	"source_title" varchar(300) NOT NULL,
	"source_type" "evidence_source_type" NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"last_checked_at" timestamp with time zone NOT NULL,
	"status" "evidence_status" DEFAULT 'pending' NOT NULL,
	"reviewer_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"reviewer_note" text,
	"content_sha256" char(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_sources_url_scheme" CHECK ("opportunity_sources"."source_url" ~ '^https?://[^[:space:]]+$'),
	CONSTRAINT "opportunity_sources_title_not_blank" CHECK (length(btrim("opportunity_sources"."source_title")) > 0),
	CONSTRAINT "opportunity_sources_checked_after_retrieval" CHECK ("opportunity_sources"."last_checked_at" >= "opportunity_sources"."retrieved_at"),
	CONSTRAINT "opportunity_sources_hash_format" CHECK ("opportunity_sources"."content_sha256" is null or "opportunity_sources"."content_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "opportunity_sources_acceptance_requires_reviewer" CHECK ("opportunity_sources"."status" <> 'accepted' or ("opportunity_sources"."reviewer_user_id" is not null and "opportunity_sources"."reviewed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "eligibility_criteria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"criterion_type" "eligibility_criterion_type" NOT NULL,
	"requirement" "eligibility_requirement" DEFAULT 'required' NOT NULL,
	"applicant_type_slug" varchar(40),
	"country_code" char(2),
	"region_id" uuid,
	"city_id" uuid,
	"organisation_type_slug" varchar(40),
	"business_stage_slug" varchar(40),
	"sector_slug" varchar(40),
	"organisation_size" "organisation_size",
	"min_organisation_age_months" integer,
	"max_organisation_age_months" integer,
	"label" varchar(200),
	"details" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eligibility_criteria_payload_matches_type" CHECK (case "eligibility_criteria"."criterion_type"
        when 'applicant_type' then "eligibility_criteria"."applicant_type_slug" is not null and num_nonnulls("eligibility_criteria"."country_code", "eligibility_criteria"."region_id", "eligibility_criteria"."city_id", "eligibility_criteria"."organisation_type_slug", "eligibility_criteria"."business_stage_slug", "eligibility_criteria"."sector_slug", "eligibility_criteria"."organisation_size", "eligibility_criteria"."min_organisation_age_months", "eligibility_criteria"."max_organisation_age_months") = 0
        when 'country' then "eligibility_criteria"."country_code" is not null and num_nonnulls("eligibility_criteria"."applicant_type_slug", "eligibility_criteria"."region_id", "eligibility_criteria"."city_id", "eligibility_criteria"."organisation_type_slug", "eligibility_criteria"."business_stage_slug", "eligibility_criteria"."sector_slug", "eligibility_criteria"."organisation_size", "eligibility_criteria"."min_organisation_age_months", "eligibility_criteria"."max_organisation_age_months") = 0
        when 'region' then "eligibility_criteria"."region_id" is not null and num_nonnulls("eligibility_criteria"."applicant_type_slug", "eligibility_criteria"."country_code", "eligibility_criteria"."city_id", "eligibility_criteria"."organisation_type_slug", "eligibility_criteria"."business_stage_slug", "eligibility_criteria"."sector_slug", "eligibility_criteria"."organisation_size", "eligibility_criteria"."min_organisation_age_months", "eligibility_criteria"."max_organisation_age_months") = 0
        when 'city' then "eligibility_criteria"."city_id" is not null and num_nonnulls("eligibility_criteria"."applicant_type_slug", "eligibility_criteria"."country_code", "eligibility_criteria"."region_id", "eligibility_criteria"."organisation_type_slug", "eligibility_criteria"."business_stage_slug", "eligibility_criteria"."sector_slug", "eligibility_criteria"."organisation_size", "eligibility_criteria"."min_organisation_age_months", "eligibility_criteria"."max_organisation_age_months") = 0
        when 'organisation_type' then "eligibility_criteria"."organisation_type_slug" is not null and num_nonnulls("eligibility_criteria"."applicant_type_slug", "eligibility_criteria"."country_code", "eligibility_criteria"."region_id", "eligibility_criteria"."city_id", "eligibility_criteria"."business_stage_slug", "eligibility_criteria"."sector_slug", "eligibility_criteria"."organisation_size", "eligibility_criteria"."min_organisation_age_months", "eligibility_criteria"."max_organisation_age_months") = 0
        when 'business_stage' then "eligibility_criteria"."business_stage_slug" is not null and num_nonnulls("eligibility_criteria"."applicant_type_slug", "eligibility_criteria"."country_code", "eligibility_criteria"."region_id", "eligibility_criteria"."city_id", "eligibility_criteria"."organisation_type_slug", "eligibility_criteria"."sector_slug", "eligibility_criteria"."organisation_size", "eligibility_criteria"."min_organisation_age_months", "eligibility_criteria"."max_organisation_age_months") = 0
        when 'sector' then "eligibility_criteria"."sector_slug" is not null and num_nonnulls("eligibility_criteria"."applicant_type_slug", "eligibility_criteria"."country_code", "eligibility_criteria"."region_id", "eligibility_criteria"."city_id", "eligibility_criteria"."organisation_type_slug", "eligibility_criteria"."business_stage_slug", "eligibility_criteria"."organisation_size", "eligibility_criteria"."min_organisation_age_months", "eligibility_criteria"."max_organisation_age_months") = 0
        when 'organisation_size' then "eligibility_criteria"."organisation_size" is not null and num_nonnulls("eligibility_criteria"."applicant_type_slug", "eligibility_criteria"."country_code", "eligibility_criteria"."region_id", "eligibility_criteria"."city_id", "eligibility_criteria"."organisation_type_slug", "eligibility_criteria"."business_stage_slug", "eligibility_criteria"."sector_slug", "eligibility_criteria"."min_organisation_age_months", "eligibility_criteria"."max_organisation_age_months") = 0
        when 'organisation_age' then ("eligibility_criteria"."min_organisation_age_months" is not null or "eligibility_criteria"."max_organisation_age_months" is not null) and num_nonnulls("eligibility_criteria"."applicant_type_slug", "eligibility_criteria"."country_code", "eligibility_criteria"."region_id", "eligibility_criteria"."city_id", "eligibility_criteria"."organisation_type_slug", "eligibility_criteria"."business_stage_slug", "eligibility_criteria"."sector_slug", "eligibility_criteria"."organisation_size") = 0
        when 'custom' then "eligibility_criteria"."label" is not null and num_nonnulls("eligibility_criteria"."applicant_type_slug", "eligibility_criteria"."country_code", "eligibility_criteria"."region_id", "eligibility_criteria"."city_id", "eligibility_criteria"."organisation_type_slug", "eligibility_criteria"."business_stage_slug", "eligibility_criteria"."sector_slug", "eligibility_criteria"."organisation_size", "eligibility_criteria"."min_organisation_age_months", "eligibility_criteria"."max_organisation_age_months") = 0
        else false
      end),
	CONSTRAINT "eligibility_criteria_age_range" CHECK (("eligibility_criteria"."min_organisation_age_months" is null or "eligibility_criteria"."min_organisation_age_months" >= 0) and ("eligibility_criteria"."max_organisation_age_months" is null or "eligibility_criteria"."max_organisation_age_months" >= 0) and ("eligibility_criteria"."min_organisation_age_months" is null or "eligibility_criteria"."max_organisation_age_months" is null or "eligibility_criteria"."max_organisation_age_months" >= "eligibility_criteria"."min_organisation_age_months")),
	CONSTRAINT "eligibility_criteria_label_not_blank" CHECK ("eligibility_criteria"."label" is null or length(btrim("eligibility_criteria"."label")) > 0)
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid,
	"owner_organisation_id" uuid,
	"category_slug" varchar(40) NOT NULL,
	"display_name" varchar(200) NOT NULL,
	"storage_provider" varchar(40),
	"storage_key" text,
	"mime_type" varchar(150),
	"size_bytes" bigint,
	"checksum_sha256" char(64),
	"upload_status" "document_upload_status" DEFAULT 'pending' NOT NULL,
	"verification_status" "document_verification_status" DEFAULT 'unverified' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "documents_single_owner" CHECK (num_nonnulls("documents"."owner_user_id", "documents"."owner_organisation_id") = 1),
	CONSTRAINT "documents_display_name_not_blank" CHECK (length(btrim("documents"."display_name")) > 0),
	CONSTRAINT "documents_size_non_negative" CHECK ("documents"."size_bytes" is null or "documents"."size_bytes" >= 0),
	CONSTRAINT "documents_checksum_format" CHECK ("documents"."checksum_sha256" is null or "documents"."checksum_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "documents_uploaded_requires_storage" CHECK ("documents"."upload_status" <> 'uploaded' or ("documents"."storage_key" is not null and "documents"."storage_provider" is not null and "documents"."size_bytes" is not null)),
	CONSTRAINT "documents_storage_key_not_blank" CHECK ("documents"."storage_key" is null or length(btrim("documents"."storage_key")) > 0)
);
--> statement-breakpoint
CREATE TABLE "application_status_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"from_status" "application_status",
	"to_status" "application_status" NOT NULL,
	"actor_type" "actor_type" NOT NULL,
	"actor_user_id" uuid,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_status_history_change_is_real" CHECK ("application_status_history"."from_status" is null or "application_status_history"."from_status" <> "application_status_history"."to_status"),
	CONSTRAINT "application_status_history_user_actor" CHECK ("application_status_history"."actor_type" <> 'user' or "application_status_history"."actor_user_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"owner_user_id" uuid,
	"owner_organisation_id" uuid,
	"status" "application_status" DEFAULT 'draft' NOT NULL,
	"reference" varchar(120),
	"submitted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "applications_single_owner" CHECK (num_nonnulls("applications"."owner_user_id", "applications"."owner_organisation_id") = 1),
	CONSTRAINT "applications_submitted_at_matches_status" CHECK ("applications"."status" not in ('submitted', 'under_review', 'successful', 'unsuccessful') or "applications"."submitted_at" is not null),
	CONSTRAINT "applications_reference_not_blank" CHECK ("applications"."reference" is null or length(btrim("applications"."reference")) > 0)
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_type" "actor_type" DEFAULT 'system' NOT NULL,
	"actor_user_id" uuid,
	"event_type" varchar(100) NOT NULL,
	"entity_type" varchar(60) NOT NULL,
	"entity_id" uuid,
	"entity_ref" varchar(120),
	"request_id" varchar(100),
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_events_entity_present" CHECK ("audit_events"."entity_id" is not null or "audit_events"."entity_ref" is not null),
	CONSTRAINT "audit_events_metadata_size" CHECK (pg_column_size("audit_events"."metadata") <= 4096),
	CONSTRAINT "audit_events_metadata_is_object" CHECK (jsonb_typeof("audit_events"."metadata") = 'object'),
	CONSTRAINT "audit_events_user_actor" CHECK ("audit_events"."actor_type" <> 'user' or "audit_events"."actor_user_id" is not null),
	CONSTRAINT "audit_events_event_type_format" CHECK ("audit_events"."event_type" ~ '^[a-z][a-z0-9_.]*$'),
	CONSTRAINT "audit_events_entity_type_format" CHECK ("audit_events"."entity_type" ~ '^[a-z][a-z0-9_]*$')
);
--> statement-breakpoint
ALTER TABLE "administrative_regions" ADD CONSTRAINT "administrative_regions_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "administrative_regions" ADD CONSTRAINT "administrative_regions_parent_id_administrative_regions_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."administrative_regions"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cities" ADD CONSTRAINT "cities_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "cities" ADD CONSTRAINT "cities_region_id_administrative_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."administrative_regions"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "countries" ADD CONSTRAINT "countries_default_currency_code_currencies_code_fk" FOREIGN KEY ("default_currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "funding_categories" ADD CONSTRAINT "funding_categories_parent_slug_funding_categories_slug_fk" FOREIGN KEY ("parent_slug") REFERENCES "public"."funding_categories"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_profile_categories" ADD CONSTRAINT "applicant_profile_categories_profile_id_applicant_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."applicant_profiles"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_profile_categories" ADD CONSTRAINT "applicant_profile_categories_category_slug_funding_categories_slug_fk" FOREIGN KEY ("category_slug") REFERENCES "public"."funding_categories"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_applicant_type_slug_applicant_types_slug_fk" FOREIGN KEY ("applicant_type_slug") REFERENCES "public"."applicant_types"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_region_id_administrative_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."administrative_regions"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_preferred_country_code_countries_code_fk" FOREIGN KEY ("preferred_country_code") REFERENCES "public"."countries"("code") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisation_memberships" ADD CONSTRAINT "organisation_memberships_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisation_memberships" ADD CONSTRAINT "organisation_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisation_memberships" ADD CONSTRAINT "organisation_memberships_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_organisation_type_slug_organisation_types_slug_fk" FOREIGN KEY ("organisation_type_slug") REFERENCES "public"."organisation_types"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_region_id_administrative_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."administrative_regions"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisations" ADD CONSTRAINT "organisations_sector_slug_sectors_slug_fk" FOREIGN KEY ("sector_slug") REFERENCES "public"."sectors"("slug") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "funding_providers" ADD CONSTRAINT "funding_providers_provider_type_slug_provider_types_slug_fk" FOREIGN KEY ("provider_type_slug") REFERENCES "public"."provider_types"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "funding_providers" ADD CONSTRAINT "funding_providers_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_provider_id_funding_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."funding_providers"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_categories" ADD CONSTRAINT "opportunity_categories_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_categories" ADD CONSTRAINT "opportunity_categories_category_slug_funding_categories_slug_fk" FOREIGN KEY ("category_slug") REFERENCES "public"."funding_categories"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_countries" ADD CONSTRAINT "opportunity_countries_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_countries" ADD CONSTRAINT "opportunity_countries_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_status_history" ADD CONSTRAINT "opportunity_status_history_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_status_history" ADD CONSTRAINT "opportunity_status_history_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_source_checks" ADD CONSTRAINT "opportunity_source_checks_source_id_opportunity_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."opportunity_sources"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_criteria" ADD CONSTRAINT "eligibility_criteria_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_criteria" ADD CONSTRAINT "eligibility_criteria_applicant_type_slug_applicant_types_slug_fk" FOREIGN KEY ("applicant_type_slug") REFERENCES "public"."applicant_types"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_criteria" ADD CONSTRAINT "eligibility_criteria_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_criteria" ADD CONSTRAINT "eligibility_criteria_region_id_administrative_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."administrative_regions"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_criteria" ADD CONSTRAINT "eligibility_criteria_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_criteria" ADD CONSTRAINT "eligibility_criteria_organisation_type_slug_organisation_types_slug_fk" FOREIGN KEY ("organisation_type_slug") REFERENCES "public"."organisation_types"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_criteria" ADD CONSTRAINT "eligibility_criteria_business_stage_slug_business_stages_slug_fk" FOREIGN KEY ("business_stage_slug") REFERENCES "public"."business_stages"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_criteria" ADD CONSTRAINT "eligibility_criteria_sector_slug_sectors_slug_fk" FOREIGN KEY ("sector_slug") REFERENCES "public"."sectors"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_owner_organisation_id_organisations_id_fk" FOREIGN KEY ("owner_organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_category_slug_document_categories_slug_fk" FOREIGN KEY ("category_slug") REFERENCES "public"."document_categories"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_status_history" ADD CONSTRAINT "application_status_history_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_status_history" ADD CONSTRAINT "application_status_history_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_owner_organisation_id_organisations_id_fk" FOREIGN KEY ("owner_organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "administrative_regions_country_code_unique_idx" ON "administrative_regions" USING btree ("country_code","code");--> statement-breakpoint
CREATE INDEX "administrative_regions_country_idx" ON "administrative_regions" USING btree ("country_code","name");--> statement-breakpoint
CREATE INDEX "cities_region_idx" ON "cities" USING btree ("region_id","name");--> statement-breakpoint
CREATE INDEX "cities_country_idx" ON "cities" USING btree ("country_code","name");--> statement-breakpoint
CREATE UNIQUE INDEX "cities_country_region_name_unique_idx" ON "cities" USING btree ("country_code","region_id",lower("name")) WHERE "cities"."region_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "cities_country_name_without_region_unique_idx" ON "cities" USING btree ("country_code",lower("name")) WHERE "cities"."region_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "countries_name_unique_idx" ON "countries" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "applicant_types_name_unique_idx" ON "applicant_types" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "business_stages_name_unique_idx" ON "business_stages" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "document_categories_name_unique_idx" ON "document_categories" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "funding_categories_name_unique_idx" ON "funding_categories" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "funding_categories_parent_idx" ON "funding_categories" USING btree ("parent_slug");--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_types_name_unique_idx" ON "organisation_types" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "provider_types_name_unique_idx" ON "provider_types" USING btree (lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "sectors_name_unique_idx" ON "sectors" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "applicant_profile_categories_category_idx" ON "applicant_profile_categories" USING btree ("category_slug");--> statement-breakpoint
CREATE UNIQUE INDEX "applicant_profiles_user_unique_idx" ON "applicant_profiles" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "applicant_profiles_type_country_idx" ON "applicant_profiles" USING btree ("applicant_type_slug","country_code");--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_normalized_unique_idx" ON "users" USING btree ("email_normalized");--> statement-breakpoint
CREATE INDEX "users_status_idx" ON "users" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_memberships_org_user_unique_idx" ON "organisation_memberships" USING btree ("organisation_id","user_id") WHERE "organisation_memberships"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_memberships_org_invite_unique_idx" ON "organisation_memberships" USING btree ("organisation_id",lower("invited_email")) WHERE "organisation_memberships"."invited_email" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_memberships_single_active_owner_idx" ON "organisation_memberships" USING btree ("organisation_id") WHERE "organisation_memberships"."role" = 'owner' and "organisation_memberships"."status" = 'active';--> statement-breakpoint
CREATE INDEX "organisation_memberships_user_idx" ON "organisation_memberships" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "organisations_country_type_idx" ON "organisations" USING btree ("country_code","organisation_type_slug");--> statement-breakpoint
CREATE UNIQUE INDEX "organisations_legal_name_country_unique_idx" ON "organisations" USING btree ("country_code",lower("legal_name"));--> statement-breakpoint
CREATE UNIQUE INDEX "funding_providers_slug_unique_idx" ON "funding_providers" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "funding_providers_official_name_unique_idx" ON "funding_providers" USING btree (lower("official_name"));--> statement-breakpoint
CREATE INDEX "funding_providers_country_type_idx" ON "funding_providers" USING btree ("country_code","provider_type_slug");--> statement-breakpoint
CREATE UNIQUE INDEX "opportunities_slug_unique_idx" ON "opportunities" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "opportunities_status_closes_idx" ON "opportunities" USING btree ("status","closes_at");--> statement-breakpoint
CREATE INDEX "opportunities_provider_idx" ON "opportunities" USING btree ("provider_id","status");--> statement-breakpoint
CREATE INDEX "opportunities_published_idx" ON "opportunities" USING btree ("published_at") WHERE "opportunities"."status" = 'published';--> statement-breakpoint
CREATE INDEX "opportunity_categories_category_idx" ON "opportunity_categories" USING btree ("category_slug");--> statement-breakpoint
CREATE INDEX "opportunity_countries_country_idx" ON "opportunity_countries" USING btree ("country_code");--> statement-breakpoint
CREATE INDEX "opportunity_status_history_opportunity_idx" ON "opportunity_status_history" USING btree ("opportunity_id","created_at");--> statement-breakpoint
CREATE INDEX "opportunity_source_checks_source_idx" ON "opportunity_source_checks" USING btree ("source_id","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "opportunity_sources_opportunity_url_unique_idx" ON "opportunity_sources" USING btree ("opportunity_id","source_url");--> statement-breakpoint
CREATE INDEX "opportunity_sources_opportunity_status_idx" ON "opportunity_sources" USING btree ("opportunity_id","status");--> statement-breakpoint
CREATE INDEX "opportunity_sources_last_checked_idx" ON "opportunity_sources" USING btree ("last_checked_at");--> statement-breakpoint
CREATE INDEX "eligibility_criteria_opportunity_idx" ON "eligibility_criteria" USING btree ("opportunity_id","sort_order");--> statement-breakpoint
CREATE INDEX "eligibility_criteria_country_idx" ON "eligibility_criteria" USING btree ("country_code");--> statement-breakpoint
CREATE INDEX "eligibility_criteria_applicant_type_idx" ON "eligibility_criteria" USING btree ("applicant_type_slug");--> statement-breakpoint
CREATE INDEX "documents_owner_user_idx" ON "documents" USING btree ("owner_user_id","created_at");--> statement-breakpoint
CREATE INDEX "documents_owner_organisation_idx" ON "documents" USING btree ("owner_organisation_id","created_at");--> statement-breakpoint
CREATE INDEX "application_status_history_application_idx" ON "application_status_history" USING btree ("application_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "applications_opportunity_user_unique_idx" ON "applications" USING btree ("opportunity_id","owner_user_id") WHERE "applications"."owner_user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "applications_opportunity_organisation_unique_idx" ON "applications" USING btree ("opportunity_id","owner_organisation_id") WHERE "applications"."owner_organisation_id" is not null;--> statement-breakpoint
CREATE INDEX "applications_user_status_idx" ON "applications" USING btree ("owner_user_id","status");--> statement-breakpoint
CREATE INDEX "applications_organisation_status_idx" ON "applications" USING btree ("owner_organisation_id","status");--> statement-breakpoint
CREATE INDEX "audit_events_entity_idx" ON "audit_events" USING btree ("entity_type","entity_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_events_actor_idx" ON "audit_events" USING btree ("actor_user_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_events_created_at_idx" ON "audit_events" USING btree ("created_at");--> statement-breakpoint
-- Hand-maintained below this line: drizzle-kit does not model triggers.
-- Keeping them in the same migration means a fresh database and an upgraded
-- database receive identical behaviour.

CREATE OR REPLACE FUNCTION "caravan_set_updated_at"() RETURNS trigger AS $$
BEGIN
  NEW."updated_at" = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER "users_set_updated_at" BEFORE UPDATE ON "users" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "applicant_profiles_set_updated_at" BEFORE UPDATE ON "applicant_profiles" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "organisations_set_updated_at" BEFORE UPDATE ON "organisations" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "organisation_memberships_set_updated_at" BEFORE UPDATE ON "organisation_memberships" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "funding_providers_set_updated_at" BEFORE UPDATE ON "funding_providers" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "opportunities_set_updated_at" BEFORE UPDATE ON "opportunities" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "documents_set_updated_at" BEFORE UPDATE ON "documents" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "applications_set_updated_at" BEFORE UPDATE ON "applications" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint

-- An opportunity can only become PUBLISHED when published_at is set and at
-- least one human-accepted source exists. Automated discovery alone can never
-- satisfy this.
CREATE OR REPLACE FUNCTION "caravan_assert_opportunity_publishable"() RETURNS trigger AS $$
BEGIN
  IF NEW."status" = 'published' AND (TG_OP = 'INSERT' OR OLD."status" IS DISTINCT FROM 'published') THEN
    IF NEW."published_at" IS NULL THEN
      RAISE EXCEPTION 'opportunity % cannot be published without published_at', NEW."id" USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM "opportunity_sources" s
      WHERE s."opportunity_id" = NEW."id" AND s."status" = 'accepted'
    ) THEN
      RAISE EXCEPTION 'opportunity % cannot be published without accepted source evidence', NEW."id" USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER "opportunities_require_evidence_before_publish" BEFORE INSERT OR UPDATE OF "status" ON "opportunities" FOR EACH ROW EXECUTE FUNCTION "caravan_assert_opportunity_publishable"();--> statement-breakpoint

-- Audit and workflow history are append-only. Corrections are new rows.
CREATE OR REPLACE FUNCTION "caravan_reject_mutation"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'table % is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER "audit_events_append_only" BEFORE UPDATE OR DELETE ON "audit_events" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint
CREATE TRIGGER "opportunity_status_history_append_only" BEFORE UPDATE OR DELETE ON "opportunity_status_history" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint
CREATE TRIGGER "application_status_history_append_only" BEFORE UPDATE OR DELETE ON "application_status_history" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint
CREATE TRIGGER "opportunity_source_checks_append_only" BEFORE UPDATE OR DELETE ON "opportunity_source_checks" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();
