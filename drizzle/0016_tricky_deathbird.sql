CREATE TYPE "public"."application_due_source" AS ENUM('funder', 'applicant');--> statement-breakpoint
CREATE TYPE "public"."application_note_visibility" AS ENUM('applicant', 'internal');--> statement-breakpoint
CREATE TYPE "public"."application_question_type" AS ENUM('text', 'long_text', 'number', 'currency', 'date', 'yes_no');--> statement-breakpoint
CREATE TYPE "public"."application_response_status" AS ENUM('draft', 'ready');--> statement-breakpoint
CREATE TYPE "public"."application_task_kind" AS ENUM('task', 'milestone');--> statement-breakpoint
CREATE TYPE "public"."application_task_status" AS ENUM('open', 'in_progress', 'done', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."award_status" AS ENUM('offered', 'accepted', 'declined');--> statement-breakpoint
CREATE TYPE "public"."award_verification_status" AS ENUM('unverified', 'reviewed');--> statement-breakpoint
CREATE TYPE "public"."budget_contribution" AS ENUM('requested', 'applicant', 'other');--> statement-breakpoint
CREATE TYPE "public"."disbursement_status" AS ENUM('planned', 'confirmed', 'received');--> statement-breakpoint
CREATE TABLE "application_awards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"status" "award_status" DEFAULT 'offered' NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"awarded_at" timestamp with time zone NOT NULL,
	"funder_reference" varchar(120),
	"conditions" text,
	"reporting_obligations" text,
	"evidence_note" text NOT NULL,
	"verification_status" "award_verification_status" DEFAULT 'unverified' NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_awards_amount_positive" CHECK ("application_awards"."amount_minor" > 0),
	CONSTRAINT "application_awards_currency_upper" CHECK ("application_awards"."currency_code" = upper("application_awards"."currency_code")),
	CONSTRAINT "application_awards_evidence_not_blank" CHECK (length(btrim("application_awards"."evidence_note")) > 0),
	CONSTRAINT "application_awards_review_matches_status" CHECK (("application_awards"."verification_status" = 'unverified' and "application_awards"."reviewed_by_user_id" is null and "application_awards"."reviewed_at" is null) or ("application_awards"."verification_status" = 'reviewed' and "application_awards"."reviewed_by_user_id" is not null and "application_awards"."reviewed_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "application_budget_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"label" varchar(200) NOT NULL,
	"description" text,
	"justification" text,
	"quantity" numeric(12, 3) DEFAULT '1' NOT NULL,
	"unit_cost_minor" bigint NOT NULL,
	"total_minor" bigint NOT NULL,
	"contribution" "budget_contribution" DEFAULT 'requested' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_budget_items_label_not_blank" CHECK (length(btrim("application_budget_items"."label")) > 0),
	CONSTRAINT "application_budget_items_non_negative" CHECK ("application_budget_items"."unit_cost_minor" >= 0 and "application_budget_items"."total_minor" >= 0),
	CONSTRAINT "application_budget_items_quantity_positive" CHECK ("application_budget_items"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "application_disbursements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"award_id" uuid NOT NULL,
	"sequence" integer DEFAULT 1 NOT NULL,
	"amount_minor" bigint NOT NULL,
	"currency_code" char(3) NOT NULL,
	"status" "disbursement_status" DEFAULT 'planned' NOT NULL,
	"planned_at" timestamp with time zone,
	"confirmed_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	"evidence_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_disbursements_amount_positive" CHECK ("application_disbursements"."amount_minor" > 0),
	CONSTRAINT "application_disbursements_sequence_positive" CHECK ("application_disbursements"."sequence" > 0),
	CONSTRAINT "application_disbursements_currency_upper" CHECK ("application_disbursements"."currency_code" = upper("application_disbursements"."currency_code")),
	CONSTRAINT "application_disbursements_status_evidence" CHECK (("application_disbursements"."status" = 'planned' and "application_disbursements"."confirmed_at" is null and "application_disbursements"."received_at" is null) or ("application_disbursements"."status" = 'confirmed' and "application_disbursements"."confirmed_at" is not null and "application_disbursements"."received_at" is null) or ("application_disbursements"."status" = 'received' and "application_disbursements"."received_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "application_funding_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"requested_amount_minor" bigint,
	"currency_code" char(3),
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_funding_requests_amount_positive" CHECK ("application_funding_requests"."requested_amount_minor" is null or "application_funding_requests"."requested_amount_minor" > 0),
	CONSTRAINT "application_funding_requests_currency_upper" CHECK ("application_funding_requests"."currency_code" is null or "application_funding_requests"."currency_code" = upper("application_funding_requests"."currency_code"))
);
--> statement-breakpoint
CREATE TABLE "application_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"visibility" "application_note_visibility" DEFAULT 'applicant' NOT NULL,
	"body" text NOT NULL,
	"author_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_notes_body_not_blank" CHECK (length(btrim("application_notes"."body")) > 0)
);
--> statement-breakpoint
CREATE TABLE "application_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"prompt" text NOT NULL,
	"guidance" text,
	"question_type" "application_question_type" DEFAULT 'text' NOT NULL,
	"required" boolean DEFAULT true NOT NULL,
	"word_limit" integer,
	"character_limit" integer,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_questions_prompt_not_blank" CHECK (length(btrim("application_questions"."prompt")) > 0),
	CONSTRAINT "application_questions_limits_positive" CHECK (("application_questions"."word_limit" is null or "application_questions"."word_limit" > 0) and ("application_questions"."character_limit" is null or "application_questions"."character_limit" > 0))
);
--> statement-breakpoint
CREATE TABLE "application_response_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"response_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"body" text NOT NULL,
	"status" "application_response_status" NOT NULL,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "application_responses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"status" "application_response_status" DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"edited_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_responses_version_positive" CHECK ("application_responses"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "application_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"kind" "application_task_kind" DEFAULT 'task' NOT NULL,
	"title" varchar(200) NOT NULL,
	"description" text,
	"status" "application_task_status" DEFAULT 'open' NOT NULL,
	"priority" "action_priority" DEFAULT 'medium' NOT NULL,
	"owner_user_id" uuid,
	"due_at" timestamp with time zone,
	"due_source" "application_due_source" DEFAULT 'applicant' NOT NULL,
	"completed_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_tasks_title_not_blank" CHECK (length(btrim("application_tasks"."title")) > 0),
	CONSTRAINT "application_tasks_completion_matches_status" CHECK (("application_tasks"."status" = 'done') = ("application_tasks"."completed_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "applications" DROP CONSTRAINT "applications_submitted_at_matches_status";--> statement-breakpoint
ALTER TABLE "application_status_history" DROP CONSTRAINT "application_status_history_change_is_real";--> statement-breakpoint
ALTER TABLE "application_status_history" ALTER COLUMN "from_status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "application_status_history" ALTER COLUMN "to_status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "applications" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "applications" ALTER COLUMN "status" SET DEFAULT 'draft'::text;--> statement-breakpoint
DROP TYPE "public"."application_status";--> statement-breakpoint
CREATE TYPE "public"."application_status" AS ENUM('draft', 'preparing', 'ready_to_submit', 'submitted', 'acknowledged', 'under_review', 'additional_information_requested', 'interview_or_assessment', 'offer_received', 'awarded', 'rejected', 'withdrawn', 'closed');--> statement-breakpoint
ALTER TABLE "application_status_history" ALTER COLUMN "from_status" SET DATA TYPE "public"."application_status" USING (case "from_status" when 'successful' then 'awarded' when 'unsuccessful' then 'rejected' else "from_status" end)::"public"."application_status";--> statement-breakpoint
ALTER TABLE "application_status_history" ALTER COLUMN "to_status" SET DATA TYPE "public"."application_status" USING (case "to_status" when 'successful' then 'awarded' when 'unsuccessful' then 'rejected' else "to_status" end)::"public"."application_status";--> statement-breakpoint
ALTER TABLE "applications" ALTER COLUMN "status" SET DEFAULT 'draft'::"public"."application_status";--> statement-breakpoint
ALTER TABLE "applications" ALTER COLUMN "status" SET DATA TYPE "public"."application_status" USING (case "status" when 'successful' then 'awarded' when 'unsuccessful' then 'rejected' else "status" end)::"public"."application_status";--> statement-breakpoint
ALTER TABLE "application_status_history" ADD CONSTRAINT "application_status_history_change_is_real" CHECK ("application_status_history"."from_status" is null or "application_status_history"."from_status" <> "application_status_history"."to_status");--> statement-breakpoint
DROP INDEX "applications_opportunity_user_unique_idx";--> statement-breakpoint
DROP INDEX "applications_opportunity_organisation_unique_idx";--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "applicant_profile_id" uuid;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "eligibility_assessment_id" uuid;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "readiness_assessment_id" uuid;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "attempt" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "submitted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD COLUMN "tier_label" varchar(120);--> statement-breakpoint
ALTER TABLE "application_awards" ADD CONSTRAINT "application_awards_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_awards" ADD CONSTRAINT "application_awards_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_awards" ADD CONSTRAINT "application_awards_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_budget_items" ADD CONSTRAINT "application_budget_items_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_disbursements" ADD CONSTRAINT "application_disbursements_award_id_application_awards_id_fk" FOREIGN KEY ("award_id") REFERENCES "public"."application_awards"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_disbursements" ADD CONSTRAINT "application_disbursements_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_funding_requests" ADD CONSTRAINT "application_funding_requests_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_funding_requests" ADD CONSTRAINT "application_funding_requests_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_notes" ADD CONSTRAINT "application_notes_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_notes" ADD CONSTRAINT "application_notes_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_questions" ADD CONSTRAINT "application_questions_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_questions" ADD CONSTRAINT "application_questions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_response_versions" ADD CONSTRAINT "application_response_versions_response_id_application_responses_id_fk" FOREIGN KEY ("response_id") REFERENCES "public"."application_responses"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_response_versions" ADD CONSTRAINT "application_response_versions_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_responses" ADD CONSTRAINT "application_responses_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_responses" ADD CONSTRAINT "application_responses_question_id_application_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."application_questions"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_responses" ADD CONSTRAINT "application_responses_edited_by_user_id_users_id_fk" FOREIGN KEY ("edited_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_tasks" ADD CONSTRAINT "application_tasks_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_tasks" ADD CONSTRAINT "application_tasks_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "application_tasks" ADD CONSTRAINT "application_tasks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "application_awards_application_unique_idx" ON "application_awards" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "application_budget_items_application_idx" ON "application_budget_items" USING btree ("application_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "application_disbursements_sequence_unique_idx" ON "application_disbursements" USING btree ("award_id","sequence");--> statement-breakpoint
CREATE UNIQUE INDEX "application_funding_requests_application_unique_idx" ON "application_funding_requests" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "application_notes_application_idx" ON "application_notes" USING btree ("application_id","created_at");--> statement-breakpoint
CREATE INDEX "application_questions_application_idx" ON "application_questions" USING btree ("application_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "application_response_versions_unique_idx" ON "application_response_versions" USING btree ("response_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "application_responses_question_unique_idx" ON "application_responses" USING btree ("question_id");--> statement-breakpoint
CREATE INDEX "application_responses_application_idx" ON "application_responses" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "application_tasks_application_idx" ON "application_tasks" USING btree ("application_id","status");--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_applicant_profile_id_eligibility_profiles_id_fk" FOREIGN KEY ("applicant_profile_id") REFERENCES "public"."eligibility_profiles"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_eligibility_assessment_id_eligibility_assessments_id_fk" FOREIGN KEY ("eligibility_assessment_id") REFERENCES "public"."eligibility_assessments"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_readiness_assessment_id_readiness_assessments_id_fk" FOREIGN KEY ("readiness_assessment_id") REFERENCES "public"."readiness_assessments"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "applications_live_opportunity_user_unique_idx" ON "applications" USING btree ("opportunity_id","owner_user_id") WHERE "applications"."owner_user_id" is not null and "applications"."status" not in ('rejected', 'withdrawn', 'closed');--> statement-breakpoint
CREATE UNIQUE INDEX "applications_live_opportunity_organisation_unique_idx" ON "applications" USING btree ("opportunity_id","owner_organisation_id") WHERE "applications"."owner_organisation_id" is not null and "applications"."status" not in ('rejected', 'withdrawn', 'closed');--> statement-breakpoint
CREATE UNIQUE INDEX "applications_attempt_unique_idx" ON "applications" USING btree ("opportunity_id","owner_user_id","attempt") WHERE "applications"."owner_user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "applications_attempt_organisation_unique_idx" ON "applications" USING btree ("opportunity_id","owner_organisation_id","attempt") WHERE "applications"."owner_organisation_id" is not null;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_attempt_positive" CHECK ("applications"."attempt" > 0);--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_submitted_at_matches_status" CHECK ("applications"."status" not in ('submitted', 'acknowledged', 'under_review', 'additional_information_requested', 'interview_or_assessment', 'offer_received', 'awarded', 'rejected') or "applications"."submitted_at" is not null);