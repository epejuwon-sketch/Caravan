CREATE TYPE "public"."action_priority" AS ENUM('high', 'medium', 'low');--> statement-breakpoint
CREATE TYPE "public"."action_source" AS ENUM('eligibility', 'readiness');--> statement-breakpoint
CREATE TYPE "public"."action_status" AS ENUM('open', 'in_progress', 'done', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."document_privacy_class" AS ENUM('public', 'internal', 'confidential');--> statement-breakpoint
CREATE TYPE "public"."funding_amount_kind" AS ENUM('minimum', 'maximum', 'fixed', 'typical', 'per_beneficiary', 'programme_pool', 'stated', 'other');--> statement-breakpoint
CREATE TYPE "public"."readiness_claim_status" AS ENUM('provided', 'not_applicable');--> statement-breakpoint
CREATE TYPE "public"."readiness_outcome" AS ENUM('not_started', 'in_progress', 'needs_information', 'ready_for_application', 'requires_review');--> statement-breakpoint
CREATE TYPE "public"."readiness_requirement_status" AS ENUM('missing', 'provided', 'not_applicable', 'needs_review');--> statement-breakpoint
CREATE TYPE "public"."readiness_template_status" AS ENUM('draft', 'published', 'retired');--> statement-breakpoint
CREATE TABLE "opportunity_funding_amounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"kind" "funding_amount_kind" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"beneficiary_category" varchar(120),
	"qualifier" varchar(120),
	"source_wording" text NOT NULL,
	"evidence_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_funding_amounts_positive" CHECK ("opportunity_funding_amounts"."amount_minor" > 0),
	CONSTRAINT "opportunity_funding_amounts_wording_not_blank" CHECK (length(btrim("opportunity_funding_amounts"."source_wording")) > 0),
	CONSTRAINT "opportunity_funding_amounts_currency_upper" CHECK ("opportunity_funding_amounts"."currency_code" = upper("opportunity_funding_amounts"."currency_code"))
);
--> statement-breakpoint
CREATE TABLE "applicant_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"organisation_id" uuid,
	"profile_id" uuid,
	"opportunity_id" uuid,
	"source" "action_source" NOT NULL,
	"reference" varchar(120) NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text NOT NULL,
	"reason" text NOT NULL,
	"priority" "action_priority" DEFAULT 'medium' NOT NULL,
	"status" "action_status" DEFAULT 'open' NOT NULL,
	"due_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "applicant_actions_completion_matches_status" CHECK (("applicant_actions"."status" = 'done') = ("applicant_actions"."completed_at" is not null)),
	CONSTRAINT "applicant_actions_title_not_blank" CHECK (length(btrim("applicant_actions"."title")) > 0 and length(btrim("applicant_actions"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "readiness_assessment_requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assessment_id" uuid NOT NULL,
	"requirement_code" varchar(60) NOT NULL,
	"requirement_name" varchar(160) NOT NULL,
	"mandatory" boolean NOT NULL,
	"status" "readiness_requirement_status" NOT NULL,
	"explanation" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "readiness_assessment_requirements_explanation_not_blank" CHECK (length(btrim("readiness_assessment_requirements"."explanation")) > 0)
);
--> statement-breakpoint
CREATE TABLE "readiness_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"template_slug" varchar(60) NOT NULL,
	"template_version" integer NOT NULL,
	"profile_id" uuid NOT NULL,
	"profile_version" integer NOT NULL,
	"owner_type" "profile_owner_type" NOT NULL,
	"user_id" uuid,
	"organisation_id" uuid,
	"opportunity_id" uuid,
	"outcome" "readiness_outcome" NOT NULL,
	"engine_version" varchar(20) NOT NULL,
	"input_hash" char(64) NOT NULL,
	"requirements_total" integer NOT NULL,
	"requirements_satisfied" integer NOT NULL,
	"requirements_missing" integer NOT NULL,
	"requirements_needing_review" integer NOT NULL,
	"requirements_not_applicable" integer NOT NULL,
	"evaluated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "readiness_assessments_hash_format" CHECK ("readiness_assessments"."input_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "readiness_assessments_owner_identity" CHECK (("readiness_assessments"."owner_type" = 'individual' and "readiness_assessments"."organisation_id" is null)
        or ("readiness_assessments"."owner_type" = 'organisation' and "readiness_assessments"."organisation_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "readiness_requirement_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"requirement_code" varchar(60) NOT NULL,
	"status" "readiness_claim_status" NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "readiness_requirement_claims_note_not_blank" CHECK ("readiness_requirement_claims"."note" is null or length(btrim("readiness_requirement_claims"."note")) > 0)
);
--> statement-breakpoint
CREATE TABLE "readiness_template_requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"template_id" uuid NOT NULL,
	"code" varchar(60) NOT NULL,
	"name" varchar(160) NOT NULL,
	"description" text NOT NULL,
	"mandatory" boolean DEFAULT true NOT NULL,
	"profile_field" varchar(40),
	"applicant_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"verification_required" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "readiness_template_requirements_code_format" CHECK ("readiness_template_requirements"."code" ~ '^[a-z][a-z0-9_.-]*$')
);
--> statement-breakpoint
CREATE TABLE "readiness_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(60) NOT NULL,
	"version" integer NOT NULL,
	"name" varchar(160) NOT NULL,
	"description" text NOT NULL,
	"applicant_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"owner_type" "profile_owner_type",
	"status" "readiness_template_status" DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "readiness_templates_slug_format" CHECK ("readiness_templates"."slug" ~ '^[a-z][a-z0-9-]*$'),
	CONSTRAINT "readiness_templates_version_positive" CHECK ("readiness_templates"."version" > 0),
	CONSTRAINT "readiness_templates_published_has_timestamp" CHECK (("readiness_templates"."status" = 'published') = ("readiness_templates"."published_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "applicant_type_slug" varchar(40);--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "label" varchar(200);--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "mandatory" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "accepted_formats" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "requires_expiry" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "requires_verification" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "privacy_class" "document_privacy_class" DEFAULT 'confidential' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "retention_policy_ref" varchar(80);--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "source_evidence_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD COLUMN "sort_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_evidence" ADD COLUMN "excerpt_start" integer;--> statement-breakpoint
ALTER TABLE "opportunity_evidence" ADD COLUMN "excerpt_end" integer;--> statement-breakpoint
ALTER TABLE "opportunity_evidence" ADD COLUMN "extraction_method" varchar(40);--> statement-breakpoint
ALTER TABLE "opportunity_evidence" ADD COLUMN "connector_id" varchar(80);--> statement-breakpoint
ALTER TABLE "opportunity_evidence" ADD COLUMN "connector_version" varchar(20);--> statement-breakpoint
ALTER TABLE "opportunity_evidence" ADD COLUMN "retrieved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD CONSTRAINT "opportunity_funding_amounts_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD CONSTRAINT "opportunity_funding_amounts_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD CONSTRAINT "opportunity_funding_amounts_evidence_id_opportunity_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."opportunity_evidence"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_actions" ADD CONSTRAINT "applicant_actions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_actions" ADD CONSTRAINT "applicant_actions_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_actions" ADD CONSTRAINT "applicant_actions_profile_id_eligibility_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."eligibility_profiles"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applicant_actions" ADD CONSTRAINT "applicant_actions_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "readiness_assessment_requirements" ADD CONSTRAINT "readiness_assessment_requirements_assessment_id_readiness_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."readiness_assessments"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "readiness_assessments" ADD CONSTRAINT "readiness_assessments_template_id_readiness_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."readiness_templates"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "readiness_assessments" ADD CONSTRAINT "readiness_assessments_profile_id_eligibility_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."eligibility_profiles"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "readiness_assessments" ADD CONSTRAINT "readiness_assessments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "readiness_assessments" ADD CONSTRAINT "readiness_assessments_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "readiness_assessments" ADD CONSTRAINT "readiness_assessments_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "readiness_requirement_claims" ADD CONSTRAINT "readiness_requirement_claims_profile_id_eligibility_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."eligibility_profiles"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "readiness_template_requirements" ADD CONSTRAINT "readiness_template_requirements_template_id_readiness_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."readiness_templates"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "opportunity_funding_amounts_opportunity_idx" ON "opportunity_funding_amounts" USING btree ("opportunity_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "applicant_actions_origin_unique_idx" ON "applicant_actions" USING btree ("profile_id","opportunity_id","source","reference") WHERE "applicant_actions"."opportunity_id" is not null and "applicant_actions"."profile_id" is not null;--> statement-breakpoint
CREATE INDEX "applicant_actions_user_status_idx" ON "applicant_actions" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "applicant_actions_organisation_idx" ON "applicant_actions" USING btree ("organisation_id","status");--> statement-breakpoint
CREATE INDEX "readiness_assessment_requirements_assessment_idx" ON "readiness_assessment_requirements" USING btree ("assessment_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "readiness_assessments_input_unique_idx" ON "readiness_assessments" USING btree ("template_id","profile_id","profile_version","engine_version","input_hash");--> statement-breakpoint
CREATE INDEX "readiness_assessments_profile_idx" ON "readiness_assessments" USING btree ("profile_id","evaluated_at");--> statement-breakpoint
CREATE INDEX "readiness_assessments_opportunity_idx" ON "readiness_assessments" USING btree ("opportunity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "readiness_requirement_claims_profile_code_unique_idx" ON "readiness_requirement_claims" USING btree ("profile_id","requirement_code");--> statement-breakpoint
CREATE UNIQUE INDEX "readiness_template_requirements_code_unique_idx" ON "readiness_template_requirements" USING btree ("template_id","code");--> statement-breakpoint
CREATE INDEX "readiness_template_requirements_template_idx" ON "readiness_template_requirements" USING btree ("template_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "readiness_templates_slug_version_unique_idx" ON "readiness_templates" USING btree ("slug","version");--> statement-breakpoint
CREATE INDEX "readiness_templates_status_idx" ON "readiness_templates" USING btree ("status","slug");--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD CONSTRAINT "opportunity_required_documents_applicant_type_slug_applicant_types_slug_fk" FOREIGN KEY ("applicant_type_slug") REFERENCES "public"."applicant_types"("slug") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD CONSTRAINT "opportunity_required_documents_label_not_blank" CHECK ("opportunity_required_documents"."label" is null or length(btrim("opportunity_required_documents"."label")) > 0);--> statement-breakpoint
ALTER TABLE "opportunity_evidence" ADD CONSTRAINT "opportunity_evidence_excerpt_offsets" CHECK (("opportunity_evidence"."excerpt_start" is null and "opportunity_evidence"."excerpt_end" is null)
        or ("opportunity_evidence"."excerpt_start" >= 0 and "opportunity_evidence"."excerpt_end" > "opportunity_evidence"."excerpt_start"));