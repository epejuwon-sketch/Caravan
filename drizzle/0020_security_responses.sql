CREATE TYPE "public"."security_recovery_task_status" AS ENUM('open', 'done', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."security_response_action" AS ENUM('session_revoke', 'session_revoke_all', 'integration_token_revoke', 'integration_principal_suspend');--> statement-breakpoint
CREATE TYPE "public"."security_response_activity_kind" AS ENUM('created', 'submitted', 'approved', 'rejected', 'expired', 'execution_started', 'executed', 'execution_failed', 'containment_expired', 'restored', 'restoration_conflict', 'recovery_task_created', 'recovery_task_completed', 'note');--> statement-breakpoint
CREATE TYPE "public"."security_response_decision" AS ENUM('approved', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."security_response_recovery_state" AS ENUM('not_required', 'pending', 'restored', 'conflicted', 'task_open');--> statement-breakpoint
CREATE TYPE "public"."security_response_status" AS ENUM('draft', 'submitted', 'approved', 'rejected', 'expired', 'executing', 'completed', 'failed', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."security_response_target_type" AS ENUM('session', 'user_sessions', 'integration_token', 'integration_principal');--> statement-breakpoint
CREATE TABLE "security_recovery_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposal_id" uuid NOT NULL,
	"target_type" "security_response_target_type" NOT NULL,
	"target_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"status" "security_recovery_task_status" DEFAULT 'open' NOT NULL,
	"created_by_user_id" uuid,
	"resolved_by_user_id" uuid,
	"resolved_at" timestamp with time zone,
	"resolution_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_recovery_tasks_reason_length" CHECK (length("security_recovery_tasks"."reason") between 20 and 2000),
	CONSTRAINT "security_recovery_tasks_resolution_consistency" CHECK (("security_recovery_tasks"."status" = 'open' and "security_recovery_tasks"."resolved_at" is null)
        or ("security_recovery_tasks"."status" <> 'open' and "security_recovery_tasks"."resolved_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "security_response_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposal_id" uuid NOT NULL,
	"kind" "security_response_activity_kind" NOT NULL,
	"actor_user_id" uuid,
	"note" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_response_activity_note_length" CHECK (length("security_response_activity"."note") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "security_response_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"proposal_id" uuid NOT NULL,
	"approver_user_id" uuid NOT NULL,
	"decision" "security_response_decision" NOT NULL,
	"reason" text NOT NULL,
	"payload_hash" text NOT NULL,
	"decided_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_response_approvals_hash_format" CHECK ("security_response_approvals"."payload_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "security_response_approvals_reason_length" CHECK (length("security_response_approvals"."reason") between 10 and 2000)
);
--> statement-breakpoint
CREATE TABLE "security_response_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"action" "security_response_action" NOT NULL,
	"target_type" "security_response_target_type" NOT NULL,
	"target_id" uuid NOT NULL,
	"target_label" text NOT NULL,
	"subject_user_id" uuid,
	"subject_organisation_id" uuid,
	"finding_id" uuid NOT NULL,
	"case_id" uuid,
	"alert_id" uuid,
	"reason" text NOT NULL,
	"evidence_refs" text[] DEFAULT '{}'::text[] NOT NULL,
	"expected_state" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"required_approvals" smallint NOT NULL,
	"status" "security_response_status" DEFAULT 'draft' NOT NULL,
	"submitted_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"decided_at" timestamp with time zone,
	"rejection_reason" text,
	"execution_attempts" smallint DEFAULT 0 NOT NULL,
	"execution_claimed_at" timestamp with time zone,
	"execution_started_at" timestamp with time zone,
	"executed_at" timestamp with time zone,
	"executed_by_user_id" uuid,
	"execution_result" jsonb,
	"failure_reason" text,
	"containment_minutes" smallint,
	"containment_started_at" timestamp with time zone,
	"containment_until" timestamp with time zone,
	"recovery_state" "security_response_recovery_state" DEFAULT 'not_required' NOT NULL,
	"restored_at" timestamp with time zone,
	"restoration_result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_response_proposals_reference_format" CHECK ("security_response_proposals"."reference" ~ '^RESP-[0-9]{6,}$'),
	CONSTRAINT "security_response_proposals_hash_format" CHECK ("security_response_proposals"."payload_hash" ~ '^[a-f0-9]{64}$'),
	CONSTRAINT "security_response_proposals_reason_length" CHECK (length("security_response_proposals"."reason") between 20 and 2000),
	CONSTRAINT "security_response_proposals_label_length" CHECK (length("security_response_proposals"."target_label") between 1 and 200),
	CONSTRAINT "security_response_proposals_evidence_bounds" CHECK (cardinality("security_response_proposals"."evidence_refs") <= 20),
	CONSTRAINT "security_response_proposals_approval_bounds" CHECK ("security_response_proposals"."required_approvals" between 1 and 2),
	CONSTRAINT "security_response_proposals_attempt_bounds" CHECK ("security_response_proposals"."execution_attempts" between 0 and 5),
	CONSTRAINT "security_response_proposals_submission_consistency" CHECK (("security_response_proposals"."status" = 'draft' and "security_response_proposals"."submitted_at" is null and "security_response_proposals"."expires_at" is null)
        or ("security_response_proposals"."status" <> 'draft' and "security_response_proposals"."submitted_at" is not null and "security_response_proposals"."expires_at" is not null)),
	CONSTRAINT "security_response_proposals_expiry_order" CHECK ("security_response_proposals"."expires_at" is null or "security_response_proposals"."expires_at" > "security_response_proposals"."submitted_at"),
	CONSTRAINT "security_response_proposals_containment_minutes" CHECK ("security_response_proposals"."containment_minutes" is null or "security_response_proposals"."containment_minutes" between 5 and 1440),
	CONSTRAINT "security_response_proposals_containment_order" CHECK ("security_response_proposals"."containment_until" is null
        or ("security_response_proposals"."containment_started_at" is not null and "security_response_proposals"."containment_until" > "security_response_proposals"."containment_started_at")),
	CONSTRAINT "security_response_proposals_execution_consistency" CHECK (("security_response_proposals"."status" in ('completed', 'reversed') and "security_response_proposals"."executed_at" is not null)
        or ("security_response_proposals"."status" <> 'completed' and "security_response_proposals"."status" <> 'reversed' and "security_response_proposals"."executed_at" is null)),
	CONSTRAINT "security_response_proposals_failure_consistency" CHECK (("security_response_proposals"."status" = 'failed' and "security_response_proposals"."failure_reason" is not null)
        or ("security_response_proposals"."status" <> 'failed' and "security_response_proposals"."failure_reason" is null)),
	CONSTRAINT "security_response_proposals_rejection_consistency" CHECK (("security_response_proposals"."status" = 'rejected' and "security_response_proposals"."rejection_reason" is not null)
        or ("security_response_proposals"."status" <> 'rejected' and "security_response_proposals"."rejection_reason" is null))
);
--> statement-breakpoint
ALTER TABLE "security_recovery_tasks" ADD CONSTRAINT "security_recovery_tasks_proposal_id_security_response_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."security_response_proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_recovery_tasks" ADD CONSTRAINT "security_recovery_tasks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_recovery_tasks" ADD CONSTRAINT "security_recovery_tasks_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_activity" ADD CONSTRAINT "security_response_activity_proposal_id_security_response_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."security_response_proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_activity" ADD CONSTRAINT "security_response_activity_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_approvals" ADD CONSTRAINT "security_response_approvals_proposal_id_security_response_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."security_response_proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_approvals" ADD CONSTRAINT "security_response_approvals_approver_user_id_users_id_fk" FOREIGN KEY ("approver_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_proposals" ADD CONSTRAINT "security_response_proposals_subject_user_id_users_id_fk" FOREIGN KEY ("subject_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_proposals" ADD CONSTRAINT "security_response_proposals_subject_organisation_id_organisations_id_fk" FOREIGN KEY ("subject_organisation_id") REFERENCES "public"."organisations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_proposals" ADD CONSTRAINT "security_response_proposals_finding_id_risk_findings_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."risk_findings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_proposals" ADD CONSTRAINT "security_response_proposals_case_id_security_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."security_cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_proposals" ADD CONSTRAINT "security_response_proposals_alert_id_security_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."security_alerts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_proposals" ADD CONSTRAINT "security_response_proposals_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_response_proposals" ADD CONSTRAINT "security_response_proposals_executed_by_user_id_users_id_fk" FOREIGN KEY ("executed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "security_recovery_tasks_proposal_key" ON "security_recovery_tasks" USING btree ("proposal_id");--> statement-breakpoint
CREATE INDEX "security_recovery_tasks_status_idx" ON "security_recovery_tasks" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "security_response_activity_proposal_idx" ON "security_response_activity" USING btree ("proposal_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "security_response_approvals_proposal_approver_key" ON "security_response_approvals" USING btree ("proposal_id","approver_user_id");--> statement-breakpoint
CREATE INDEX "security_response_approvals_proposal_idx" ON "security_response_approvals" USING btree ("proposal_id","decided_at");--> statement-breakpoint
CREATE UNIQUE INDEX "security_response_proposals_reference_key" ON "security_response_proposals" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "security_response_proposals_status_idx" ON "security_response_proposals" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "security_response_proposals_target_idx" ON "security_response_proposals" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "security_response_proposals_finding_idx" ON "security_response_proposals" USING btree ("finding_id");--> statement-breakpoint
CREATE INDEX "security_response_proposals_case_idx" ON "security_response_proposals" USING btree ("case_id");--> statement-breakpoint
CREATE INDEX "security_response_proposals_expiry_idx" ON "security_response_proposals" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "security_response_proposals_containment_idx" ON "security_response_proposals" USING btree ("recovery_state","containment_until");