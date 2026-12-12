CREATE TYPE "public"."business_stage" AS ENUM('idea', 'pre_seed', 'seed', 'early_growth', 'growth', 'established');--> statement-breakpoint
CREATE TYPE "public"."data_confidence" AS ENUM('unknown', 'low', 'medium', 'high');--> statement-breakpoint
CREATE TYPE "public"."funding_certainty" AS ENUM('unknown', 'estimated', 'confirmed');--> statement-breakpoint
CREATE TYPE "public"."funding_model" AS ENUM('non_repayable_grant', 'repayable_loan', 'equity_investment', 'guarantee', 'prize_award', 'subsidy_reimbursement', 'in_kind_support', 'mixed', 'other');--> statement-breakpoint
ALTER TYPE "public"."applicant_type" ADD VALUE 'student' BEFORE 'startup';--> statement-breakpoint
ALTER TYPE "public"."applicant_type" ADD VALUE 'researcher' BEFORE 'startup';--> statement-breakpoint
ALTER TYPE "public"."applicant_type" ADD VALUE 'entrepreneur' BEFORE 'startup';--> statement-breakpoint
ALTER TYPE "public"."applicant_type" ADD VALUE 'large_business' BEFORE 'ngo';--> statement-breakpoint
ALTER TYPE "public"."applicant_type" ADD VALUE 'nonprofit' BEFORE 'hospital';--> statement-breakpoint
ALTER TYPE "public"."funding_type" ADD VALUE 'venture_capital' BEFORE 'prize';--> statement-breakpoint
ALTER TYPE "public"."funding_type" ADD VALUE 'angel_investment' BEFORE 'prize';--> statement-breakpoint
ALTER TYPE "public"."funding_type" ADD VALUE 'government_procurement' BEFORE 'scholarship';--> statement-breakpoint
ALTER TYPE "public"."funding_type" ADD VALUE 'corporate_procurement' BEFORE 'scholarship';--> statement-breakpoint
ALTER TYPE "public"."funding_type" ADD VALUE 'technical_assistance' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."publication_status" ADD VALUE 'rejected' BEFORE 'archived';--> statement-breakpoint
ALTER TYPE "public"."publication_status" ADD VALUE 'expired' BEFORE 'archived';--> statement-breakpoint
ALTER TYPE "public"."publication_status" ADD VALUE 'withdrawn' BEFORE 'archived';--> statement-breakpoint
CREATE TABLE "funding_type_definitions" (
	"code" "funding_type" PRIMARY KEY NOT NULL,
	"label" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "opportunity_revisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"actor_type" "actor_type" DEFAULT 'user' NOT NULL,
	"actor_user_id" uuid,
	"action" text NOT NULL,
	"from_status" "publication_status",
	"to_status" "publication_status",
	"changed_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_revisions_action_present" CHECK (length("opportunity_revisions"."action") between 2 and 40)
);
--> statement-breakpoint
ALTER TABLE "opportunities" DROP CONSTRAINT "opportunities_amount_requires_currency";--> statement-breakpoint
ALTER TABLE "eligibility_requirements" ALTER COLUMN "kind" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."eligibility_kind";--> statement-breakpoint
CREATE TYPE "public"."eligibility_kind" AS ENUM('applicant_type', 'geography', 'business_stage', 'sector', 'applicant_age', 'education', 'registration', 'organisation_age', 'operating_history', 'revenue', 'co_funding', 'matching_funds', 'project_requirement', 'required_document', 'certification', 'exclusion', 'other');--> statement-breakpoint
ALTER TABLE "eligibility_requirements" ALTER COLUMN "kind" SET DATA TYPE "public"."eligibility_kind" USING "kind"::"public"."eligibility_kind";--> statement-breakpoint
ALTER TABLE "eligibility_requirements" ADD COLUMN "is_exclusion" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "eligibility_requirements" ADD COLUMN "structured" jsonb;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "amount_fixed" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "funding_certainty" "funding_certainty" DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "funding_model" "funding_model";--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "equity_percent" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "loan_interest_rate_percent" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "loan_repayment_terms" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "disbursement_schedule" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "programme_budget_amount" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "programme_budget_currency_code" char(3);--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "awards_available" integer;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "funding_duration_months" integer;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "deadline_timezone" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "verification_notes" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "data_confidence" "data_confidence" DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "ai_summary" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "ai_summary_generated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "reviewed_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "review_notes" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "withdrawn_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "withdrawn_reason" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "expired_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_revisions" ADD CONSTRAINT "opportunity_revisions_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_revisions" ADD CONSTRAINT "opportunity_revisions_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "funding_type_definitions_active_idx" ON "funding_type_definitions" USING btree ("is_active","sort_order");--> statement-breakpoint
CREATE INDEX "opportunity_revisions_opportunity_idx" ON "opportunity_revisions" USING btree ("opportunity_id","created_at");--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_programme_budget_currency_code_currencies_code_fk" FOREIGN KEY ("programme_budget_currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eligibility_requirements" ADD CONSTRAINT "eligibility_requirements_not_both_mandatory_and_exclusion" CHECK (not ("eligibility_requirements"."is_exclusion" and "eligibility_requirements"."is_mandatory"));--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_fixed_amount_excludes_range" CHECK ("opportunities"."amount_fixed" is null or ("opportunities"."amount_min" is null and "opportunities"."amount_max" is null));--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_amounts_positive" CHECK (("opportunities"."amount_fixed" is null or "opportunities"."amount_fixed" > 0));--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_programme_budget_requires_currency" CHECK ("opportunities"."programme_budget_amount" is null or ("opportunities"."programme_budget_currency_code" is not null and "opportunities"."programme_budget_amount" >= 0));--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_equity_percent_range" CHECK ("opportunities"."equity_percent" is null or ("opportunities"."equity_percent" >= 0 and "opportunities"."equity_percent" <= 100));--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_interest_rate_range" CHECK ("opportunities"."loan_interest_rate_percent" is null or ("opportunities"."loan_interest_rate_percent" >= 0 and "opportunities"."loan_interest_rate_percent" <= 100));--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_awards_available_non_negative" CHECK ("opportunities"."awards_available" is null or "opportunities"."awards_available" >= 0);--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_funding_duration_positive" CHECK ("opportunities"."funding_duration_months" is null or "opportunities"."funding_duration_months" > 0);--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_withdrawn_requires_reason" CHECK ("opportunities"."publication_status"::text <> 'withdrawn' or ("opportunities"."withdrawn_reason" is not null and "opportunities"."withdrawn_at" is not null));--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_expired_requires_timestamp" CHECK ("opportunities"."publication_status"::text <> 'expired' or "opportunities"."expired_at" is not null);--> statement-breakpoint
UPDATE "opportunities" SET "reviewed_at" = COALESCE("published_at", "updated_at") WHERE "publication_status"::text IN ('published', 'rejected') AND "reviewed_at" IS NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_reviewed_requires_reviewer" CHECK ("opportunities"."publication_status"::text not in ('published', 'rejected') or "opportunities"."reviewed_at" is not null);--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_deadline_timezone_present" CHECK ("opportunities"."deadline_timezone" is null or length("opportunities"."deadline_timezone") between 3 and 64);--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_amount_requires_currency" CHECK (("opportunities"."amount_min" is null and "opportunities"."amount_max" is null and "opportunities"."amount_fixed" is null) or "opportunities"."currency_code" is not null);