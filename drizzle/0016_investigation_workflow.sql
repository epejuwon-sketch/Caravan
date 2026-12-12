CREATE TYPE "public"."security_case_activity_kind" AS ENUM('opened', 'note', 'status_change', 'assignment', 'severity_change', 'finding_linked', 'finding_unlinked', 'resolution');--> statement-breakpoint
CREATE TABLE "security_case_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"kind" "security_case_activity_kind" NOT NULL,
	"actor_user_id" uuid,
	"from_status" "security_case_status",
	"to_status" "security_case_status",
	"note" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_case_activity_note_length" CHECK ("security_case_activity"."note" is null or length("security_case_activity"."note") <= 4000),
	CONSTRAINT "security_case_activity_status_pair" CHECK (("security_case_activity"."kind" in ('status_change', 'resolution')
          and "security_case_activity"."from_status" is not null and "security_case_activity"."to_status" is not null)
        or ("security_case_activity"."kind" not in ('status_change', 'resolution')
          and "security_case_activity"."from_status" is null and "security_case_activity"."to_status" is null)),
	CONSTRAINT "security_case_activity_metadata_bounded" CHECK (octet_length("security_case_activity"."metadata"::text) <= 4096)
);
--> statement-breakpoint
ALTER TABLE "security_cases" ADD COLUMN "assigned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "security_cases" ADD COLUMN "resolution" text;--> statement-breakpoint
ALTER TABLE "security_case_activity" ADD CONSTRAINT "security_case_activity_case_id_security_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."security_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_activity" ADD CONSTRAINT "security_case_activity_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "security_case_activity_case_idx" ON "security_case_activity" USING btree ("case_id","created_at");--> statement-breakpoint
CREATE INDEX "security_cases_assignee_idx" ON "security_cases" USING btree ("assigned_to_user_id","status");--> statement-breakpoint
ALTER TABLE "risk_findings" ADD CONSTRAINT "risk_findings_single_subject" CHECK (num_nonnulls("risk_findings"."subject_user_id", "risk_findings"."subject_organisation_id", "risk_findings"."subject_integration_id") <= 1);--> statement-breakpoint
ALTER TABLE "security_cases" ADD CONSTRAINT "security_cases_resolution_required" CHECK ("security_cases"."status" not in ('resolved', 'closed') or "security_cases"."resolution" is not null);--> statement-breakpoint
ALTER TABLE "security_cases" ADD CONSTRAINT "security_cases_resolution_length" CHECK ("security_cases"."resolution" is null or length("security_cases"."resolution") between 10 and 4000);--> statement-breakpoint
ALTER TABLE "security_cases" ADD CONSTRAINT "security_cases_assignment_consistency" CHECK (("security_cases"."assigned_to_user_id" is null and "security_cases"."assigned_at" is null)
        or ("security_cases"."assigned_to_user_id" is not null and "security_cases"."assigned_at" is not null));