CREATE TYPE "public"."review_assessment_verdict" AS ENUM('meets', 'partially_meets', 'does_not_meet', 'unable_to_assess');--> statement-breakpoint
CREATE TYPE "public"."review_comment_kind" AS ENUM('note', 'info_request', 'response');--> statement-breakpoint
CREATE TYPE "public"."review_comment_visibility" AS ENUM('internal', 'shared');--> statement-breakpoint
CREATE TYPE "public"."review_recommendation" AS ENUM('proceed', 'further_preparation', 'do_not_proceed', 'unable_to_assess');--> statement-breakpoint
CREATE TYPE "public"."review_state" AS ENUM('assigned', 'in_review', 'info_requested', 'completed');--> statement-breakpoint
CREATE TABLE "application_review_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"review_id" uuid NOT NULL,
	"reviewer_user_id" uuid NOT NULL,
	"criterion_id" uuid NOT NULL,
	"verdict" "review_assessment_verdict" NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_review_assessments_note_length" CHECK ("application_review_assessments"."note" is null or length("application_review_assessments"."note") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "application_review_comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"review_id" uuid NOT NULL,
	"author_user_id" uuid,
	"kind" "review_comment_kind" DEFAULT 'note' NOT NULL,
	"visibility" "review_comment_visibility" DEFAULT 'internal' NOT NULL,
	"body" text NOT NULL,
	"parent_id" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_review_comments_request_is_shared" CHECK ("application_review_comments"."kind"::text <> 'info_request' or "application_review_comments"."visibility"::text = 'shared'),
	CONSTRAINT "application_review_comments_response_has_parent" CHECK ("application_review_comments"."kind"::text <> 'response' or "application_review_comments"."parent_id" is not null),
	CONSTRAINT "application_review_comments_body_length" CHECK (length("application_review_comments"."body") between 1 and 4000)
);
--> statement-breakpoint
CREATE TABLE "application_reviewers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"review_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"assigned_by_user_id" uuid,
	"note" text,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	CONSTRAINT "application_reviewers_note_length" CHECK ("application_reviewers"."note" is null or length("application_reviewers"."note") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "application_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"state" "review_state" DEFAULT 'assigned' NOT NULL,
	"recommendation" "review_recommendation",
	"summary" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"completed_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_reviews_completed_fields" CHECK ("application_reviews"."state"::text <> 'completed' or ("application_reviews"."completed_at" is not null and "application_reviews"."recommendation" is not null)),
	CONSTRAINT "application_reviews_open_has_no_outcome" CHECK ("application_reviews"."state"::text = 'completed' or ("application_reviews"."recommendation" is null and "application_reviews"."completed_at" is null)),
	CONSTRAINT "application_reviews_summary_length" CHECK ("application_reviews"."summary" is null or length("application_reviews"."summary") <= 4000)
);
--> statement-breakpoint
CREATE TABLE "review_criteria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"is_required" boolean DEFAULT true NOT NULL,
	"weight" integer DEFAULT 1 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_criteria_weight_range" CHECK ("review_criteria"."weight" between 1 and 5),
	CONSTRAINT "review_criteria_title_length" CHECK (length("review_criteria"."title") between 1 and 160),
	CONSTRAINT "review_criteria_description_length" CHECK ("review_criteria"."description" is null or length("review_criteria"."description") <= 600)
);
--> statement-breakpoint
ALTER TABLE "application_review_assessments" ADD CONSTRAINT "application_review_assessments_review_id_application_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."application_reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_review_assessments" ADD CONSTRAINT "application_review_assessments_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_review_assessments" ADD CONSTRAINT "application_review_assessments_criterion_id_review_criteria_id_fk" FOREIGN KEY ("criterion_id") REFERENCES "public"."review_criteria"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_review_comments" ADD CONSTRAINT "application_review_comments_review_id_application_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."application_reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_review_comments" ADD CONSTRAINT "application_review_comments_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_review_comments" ADD CONSTRAINT "application_review_comments_parent_id_application_review_comments_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."application_review_comments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_reviewers" ADD CONSTRAINT "application_reviewers_review_id_application_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."application_reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_reviewers" ADD CONSTRAINT "application_reviewers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_reviewers" ADD CONSTRAINT "application_reviewers_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_reviews" ADD CONSTRAINT "application_reviews_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_reviews" ADD CONSTRAINT "application_reviews_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_reviews" ADD CONSTRAINT "application_reviews_completed_by_user_id_users_id_fk" FOREIGN KEY ("completed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_criteria" ADD CONSTRAINT "review_criteria_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_criteria" ADD CONSTRAINT "review_criteria_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "application_review_assessments_key" ON "application_review_assessments" USING btree ("review_id","reviewer_user_id","criterion_id");--> statement-breakpoint
CREATE INDEX "application_review_assessments_review_idx" ON "application_review_assessments" USING btree ("review_id");--> statement-breakpoint
CREATE INDEX "application_review_comments_review_idx" ON "application_review_comments" USING btree ("review_id","created_at");--> statement-breakpoint
CREATE INDEX "application_reviewers_review_idx" ON "application_reviewers" USING btree ("review_id");--> statement-breakpoint
CREATE INDEX "application_reviewers_user_idx" ON "application_reviewers" USING btree ("user_id","removed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "application_reviewers_active_key" ON "application_reviewers" USING btree ("review_id","user_id") WHERE "application_reviewers"."removed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "application_reviews_application_key" ON "application_reviews" USING btree ("application_id");--> statement-breakpoint
CREATE INDEX "application_reviews_organisation_idx" ON "application_reviews" USING btree ("organisation_id","state");--> statement-breakpoint
CREATE INDEX "review_criteria_organisation_idx" ON "review_criteria" USING btree ("organisation_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "review_criteria_organisation_title_key" ON "review_criteria" USING btree ("organisation_id",lower("title")) WHERE "review_criteria"."archived_at" is null;