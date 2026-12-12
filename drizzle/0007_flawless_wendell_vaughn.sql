CREATE TYPE "public"."eligibility_outcome" AS ENUM('meets', 'unknown', 'needs_review', 'conflicts');--> statement-breakpoint
CREATE TYPE "public"."profile_registration_status" AS ENUM('registered', 'in_progress', 'unregistered', 'unknown');--> statement-breakpoint
CREATE TABLE "applicant_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"organisation_id" uuid,
	"applicant_type" "applicant_type" NOT NULL,
	"country_code" char(2) NOT NULL,
	"region_code" text,
	"legal_structure" text,
	"registration_status" "profile_registration_status" DEFAULT 'unknown' NOT NULL,
	"registration_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"founded_year" smallint,
	"business_stage" "business_stage",
	"sectors" text[] DEFAULT '{}'::text[] NOT NULL,
	"team_size" integer,
	"annual_revenue_amount" numeric(18, 2),
	"annual_revenue_currency_code" char(3),
	"co_funding_capacity_percent" smallint,
	"education_level" text,
	"certifications" text[] DEFAULT '{}'::text[] NOT NULL,
	"project_themes" text[] DEFAULT '{}'::text[] NOT NULL,
	"funding_purpose" text,
	"age_years" smallint,
	"matching_enabled" boolean DEFAULT true NOT NULL,
	"use_financials_for_matching" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "applicant_profiles_founded_year_range" CHECK ("applicant_profiles"."founded_year" is null or "applicant_profiles"."founded_year" between 1900 and 2100),
	CONSTRAINT "applicant_profiles_team_size_range" CHECK ("applicant_profiles"."team_size" is null or "applicant_profiles"."team_size" between 0 and 1000000),
	CONSTRAINT "applicant_profiles_age_range" CHECK ("applicant_profiles"."age_years" is null or "applicant_profiles"."age_years" between 16 and 120),
	CONSTRAINT "applicant_profiles_co_funding_range" CHECK ("applicant_profiles"."co_funding_capacity_percent" is null or "applicant_profiles"."co_funding_capacity_percent" between 0 and 100),
	CONSTRAINT "applicant_profiles_revenue_pair" CHECK (("applicant_profiles"."annual_revenue_amount" is null) = ("applicant_profiles"."annual_revenue_currency_code" is null)),
	CONSTRAINT "applicant_profiles_funding_purpose_length" CHECK ("applicant_profiles"."funding_purpose" is null or length("applicant_profiles"."funding_purpose") between 1 and 600)
);
--> statement-breakpoint
CREATE TABLE "eligibility_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"outcome" "eligibility_outcome" NOT NULL,
	"score" smallint,
	"mandatory_met" smallint DEFAULT 0 NOT NULL,
	"mandatory_failed" smallint DEFAULT 0 NOT NULL,
	"mandatory_unknown" smallint DEFAULT 0 NOT NULL,
	"mandatory_review" smallint DEFAULT 0 NOT NULL,
	"preferred_met" smallint DEFAULT 0 NOT NULL,
	"preferred_failed" smallint DEFAULT 0 NOT NULL,
	"verdicts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rule_version" text NOT NULL,
	"evaluated_at" timestamp with time zone NOT NULL,
	"explanation_conversation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eligibility_evaluations_score_range" CHECK ("eligibility_evaluations"."score" is null or "eligibility_evaluations"."score" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_region_code_regions_code_fk" FOREIGN KEY ("region_code") REFERENCES "public"."regions"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_annual_revenue_currency_code_currencies_code_fk" FOREIGN KEY ("annual_revenue_currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_evaluations" ADD CONSTRAINT "eligibility_evaluations_profile_id_applicant_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."applicant_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_evaluations" ADD CONSTRAINT "eligibility_evaluations_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_evaluations" ADD CONSTRAINT "eligibility_evaluations_explanation_conversation_id_auriela_conversations_id_fk" FOREIGN KEY ("explanation_conversation_id") REFERENCES "public"."auriela_conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "applicant_profiles_personal_key" ON "applicant_profiles" USING btree ("user_id") WHERE "applicant_profiles"."organisation_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "applicant_profiles_organisation_key" ON "applicant_profiles" USING btree ("organisation_id") WHERE "applicant_profiles"."organisation_id" is not null;--> statement-breakpoint
CREATE INDEX "applicant_profiles_user_idx" ON "applicant_profiles" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "eligibility_evaluations_profile_opportunity_key" ON "eligibility_evaluations" USING btree ("profile_id","opportunity_id");--> statement-breakpoint
CREATE INDEX "eligibility_evaluations_profile_outcome_idx" ON "eligibility_evaluations" USING btree ("profile_id","outcome");--> statement-breakpoint
CREATE INDEX "eligibility_evaluations_opportunity_idx" ON "eligibility_evaluations" USING btree ("opportunity_id");