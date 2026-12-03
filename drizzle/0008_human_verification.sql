CREATE TYPE "public"."change_impact" AS ENUM('material', 'non_material');--> statement-breakpoint
CREATE TYPE "public"."checklist_item_status" AS ENUM('satisfied', 'not_applicable', 'failed');--> statement-breakpoint
CREATE TYPE "public"."claim_conflict_resolution" AS ENUM('accepted_primary', 'accepted_secondary', 'reviewer_corrected', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."claim_conflict_status" AS ENUM('open', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."duplicate_decision" AS ENUM('confirmed_duplicate', 'not_duplicate', 'related_programme', 'keep_separate', 'request_more');--> statement-breakpoint
CREATE TYPE "public"."evidence_decision_kind" AS ENUM('accept', 'reject', 'inconclusive', 'request_more');--> statement-breakpoint
CREATE TYPE "public"."review_decision" AS ENUM('accept', 'reject', 'request_information', 'return_to_draft', 'defer', 'inconclusive');--> statement-breakpoint
CREATE TYPE "public"."review_subject_type" AS ENUM('candidate', 'opportunity');--> statement-breakpoint
CREATE TYPE "public"."review_task_status" AS ENUM('open', 'in_progress', 'resolved', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."review_task_type" AS ENUM('material_change', 'recheck', 'conflict', 'duplicate', 'reverification', 'source_unavailable', 'reconsideration');--> statement-breakpoint
CREATE TYPE "public"."reviewer_permission" AS ENUM('review_queue.read', 'review_candidate.inspect', 'review_candidate.assign', 'review_candidate.edit', 'review_evidence.accept', 'review_evidence.reject', 'review_duplicate.resolve', 'review_opportunity.verify', 'review_opportunity.reject', 'review_opportunity.archive', 'review_opportunity.publish', 'review_opportunity.withdraw', 'review_source.recheck');--> statement-breakpoint
CREATE TYPE "public"."reviewer_status" AS ENUM('active', 'suspended', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."verification_item" AS ENUM('provider_identity', 'programme_identity', 'funding', 'eligibility', 'dates', 'application', 'availability');--> statement-breakpoint
CREATE TYPE "public"."verification_outcome" AS ENUM('verified', 'rejected', 'deferred');--> statement-breakpoint
CREATE TABLE "claim_conflicts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"claim" "evidence_claim" NOT NULL,
	"evidence_a_id" uuid NOT NULL,
	"evidence_b_id" uuid NOT NULL,
	"status" "claim_conflict_status" DEFAULT 'open' NOT NULL,
	"resolution" "claim_conflict_resolution",
	"resolution_note" text,
	"resolved_by_user_id" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "claim_conflicts_distinct_evidence" CHECK ("claim_conflicts"."evidence_a_id" <> "claim_conflicts"."evidence_b_id"),
	CONSTRAINT "claim_conflicts_resolution_complete" CHECK (("claim_conflicts"."status" = 'open') = ("claim_conflicts"."resolved_at" is null)),
	CONSTRAINT "claim_conflicts_resolution_present" CHECK ("claim_conflicts"."status" = 'open' or ("claim_conflicts"."resolution" is not null and "claim_conflicts"."resolved_by_user_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "discovery_change_assessments" (
	"change_id" uuid PRIMARY KEY NOT NULL,
	"impact" "change_impact" NOT NULL,
	"reason" text NOT NULL,
	"assessed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"review_task_id" uuid,
	CONSTRAINT "discovery_change_assessments_reason_not_blank" CHECK (length(btrim("discovery_change_assessments"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "duplicate_resolutions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"match_id" uuid NOT NULL,
	"reviewer_user_id" uuid NOT NULL,
	"decision" "duplicate_decision" NOT NULL,
	"canonical_opportunity_id" uuid,
	"reason" text NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "duplicate_resolutions_match_id_unique" UNIQUE("match_id"),
	CONSTRAINT "duplicate_resolutions_canonical_required" CHECK ("duplicate_resolutions"."decision" <> 'confirmed_duplicate' or "duplicate_resolutions"."canonical_opportunity_id" is not null),
	CONSTRAINT "duplicate_resolutions_reason_not_blank" CHECK (length(btrim("duplicate_resolutions"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "evidence_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"evidence_id" uuid NOT NULL,
	"reviewer_user_id" uuid NOT NULL,
	"decision" "evidence_decision_kind" NOT NULL,
	"reason" text NOT NULL,
	"notes" text,
	"evidence_version" char(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "evidence_decisions_reason_not_blank" CHECK (length(btrim("evidence_decisions"."reason")) > 0),
	CONSTRAINT "evidence_decisions_version_format" CHECK ("evidence_decisions"."evidence_version" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "opportunity_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"reviewer_user_id" uuid NOT NULL,
	"outcome" "verification_outcome" NOT NULL,
	"checklist" jsonb NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_verifications_reason_not_blank" CHECK (length(btrim("opportunity_verifications"."reason")) > 0),
	CONSTRAINT "opportunity_verifications_checklist_is_object" CHECK (jsonb_typeof("opportunity_verifications"."checklist") = 'object'),
	CONSTRAINT "opportunity_verifications_item_valid" CHECK ("opportunity_verifications"."checklist" -> 'items' is not null and jsonb_typeof("opportunity_verifications"."checklist" -> 'items') = 'array')
);
--> statement-breakpoint
CREATE TABLE "review_assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_type" "review_subject_type" NOT NULL,
	"subject_id" uuid NOT NULL,
	"reviewer_user_id" uuid NOT NULL,
	"assigned_by_user_id" uuid NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"released_at" timestamp with time zone,
	"released_by_user_id" uuid,
	"release_reason" text,
	CONSTRAINT "review_assignments_release_complete" CHECK ("review_assignments"."released_at" is null or ("review_assignments"."released_by_user_id" is not null and "review_assignments"."release_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "review_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_type" "review_subject_type" NOT NULL,
	"subject_id" uuid NOT NULL,
	"reviewer_user_id" uuid NOT NULL,
	"decision" "review_decision" NOT NULL,
	"reason" text NOT NULL,
	"notes" text,
	"previous_state" varchar(30),
	"new_state" varchar(30),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "review_decisions_reason_not_blank" CHECK (length(btrim("review_decisions"."reason")) > 0)
);
--> statement-breakpoint
CREATE TABLE "review_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"task_type" "review_task_type" NOT NULL,
	"subject_type" "review_subject_type" NOT NULL,
	"subject_id" uuid NOT NULL,
	"status" "review_task_status" DEFAULT 'open' NOT NULL,
	"priority" smallint DEFAULT 2 NOT NULL,
	"reason" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by_type" "actor_type" DEFAULT 'system' NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by_user_id" uuid,
	"resolution_note" text,
	"version" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "review_tasks_priority_range" CHECK ("review_tasks"."priority" between 1 and 3),
	CONSTRAINT "review_tasks_reason_not_blank" CHECK (length(btrim("review_tasks"."reason")) > 0),
	CONSTRAINT "review_tasks_resolution_complete" CHECK (("review_tasks"."status" in ('resolved', 'dismissed')) = ("review_tasks"."resolved_at" is not null and "review_tasks"."resolved_by_user_id" is not null)),
	CONSTRAINT "review_tasks_metadata_is_object" CHECK (jsonb_typeof("review_tasks"."metadata") = 'object')
);
--> statement-breakpoint
CREATE TABLE "reviewer_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reviewer_user_id" uuid NOT NULL,
	"event_type" varchar(40) NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"permission" "reviewer_permission",
	"reason" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviewer_events_type_valid" CHECK ("reviewer_events"."event_type" in ('granted','suspended','reactivated','revoked','permission_granted','permission_revoked')),
	CONSTRAINT "reviewer_events_reason_not_blank" CHECK (length(btrim("reviewer_events"."reason")) > 0),
	CONSTRAINT "reviewer_events_metadata_is_object" CHECK (jsonb_typeof("reviewer_events"."metadata") = 'object')
);
--> statement-breakpoint
CREATE TABLE "reviewer_permissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reviewer_user_id" uuid NOT NULL,
	"permission" "reviewer_permission" NOT NULL,
	"granted_by_user_id" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"revoke_reason" text,
	CONSTRAINT "reviewer_permissions_revocation_complete" CHECK ("reviewer_permissions"."revoked_at" is null or ("reviewer_permissions"."revoked_by_user_id" is not null and "reviewer_permissions"."revoke_reason" is not null))
);
--> statement-breakpoint
CREATE TABLE "reviewers" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"status" "reviewer_status" DEFAULT 'active' NOT NULL,
	"granted_by_user_id" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"grant_reason" text NOT NULL,
	"suspended_at" timestamp with time zone,
	"suspension_reason" text,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"revoked_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reviewers_grant_reason_not_blank" CHECK (length(btrim("reviewers"."grant_reason")) > 0),
	CONSTRAINT "reviewers_active_has_no_stop" CHECK ("reviewers"."status" <> 'active' or ("reviewers"."suspended_at" is null and "reviewers"."revoked_at" is null)),
	CONSTRAINT "reviewers_suspended_has_timestamp" CHECK ("reviewers"."status" <> 'suspended' or ("reviewers"."suspended_at" is not null and "reviewers"."revoked_at" is null)),
	CONSTRAINT "reviewers_revoked_has_actor" CHECK ("reviewers"."status" <> 'revoked' or ("reviewers"."revoked_at" is not null and "reviewers"."revoked_by_user_id" is not null and "reviewers"."revoked_reason" is not null))
);
--> statement-breakpoint
ALTER TABLE "opportunities" DROP CONSTRAINT "opportunities_published_at_matches_status";--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "merged_into_opportunity_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunity_source_checks" ADD COLUMN "checked_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "claim_conflicts" ADD CONSTRAINT "claim_conflicts_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "claim_conflicts" ADD CONSTRAINT "claim_conflicts_evidence_a_id_opportunity_evidence_id_fk" FOREIGN KEY ("evidence_a_id") REFERENCES "public"."opportunity_evidence"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "claim_conflicts" ADD CONSTRAINT "claim_conflicts_evidence_b_id_opportunity_evidence_id_fk" FOREIGN KEY ("evidence_b_id") REFERENCES "public"."opportunity_evidence"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "claim_conflicts" ADD CONSTRAINT "claim_conflicts_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_change_assessments" ADD CONSTRAINT "discovery_change_assessments_change_id_discovery_candidate_changes_id_fk" FOREIGN KEY ("change_id") REFERENCES "public"."discovery_candidate_changes"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_change_assessments" ADD CONSTRAINT "discovery_change_assessments_review_task_id_review_tasks_id_fk" FOREIGN KEY ("review_task_id") REFERENCES "public"."review_tasks"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "duplicate_resolutions" ADD CONSTRAINT "duplicate_resolutions_match_id_discovery_candidate_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."discovery_candidate_matches"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "duplicate_resolutions" ADD CONSTRAINT "duplicate_resolutions_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "duplicate_resolutions" ADD CONSTRAINT "duplicate_resolutions_canonical_opportunity_id_opportunities_id_fk" FOREIGN KEY ("canonical_opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "evidence_decisions" ADD CONSTRAINT "evidence_decisions_evidence_id_opportunity_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."opportunity_evidence"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "evidence_decisions" ADD CONSTRAINT "evidence_decisions_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_verifications" ADD CONSTRAINT "opportunity_verifications_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_verifications" ADD CONSTRAINT "opportunity_verifications_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "review_assignments" ADD CONSTRAINT "review_assignments_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "review_assignments" ADD CONSTRAINT "review_assignments_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "review_assignments" ADD CONSTRAINT "review_assignments_released_by_user_id_users_id_fk" FOREIGN KEY ("released_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "review_decisions" ADD CONSTRAINT "review_decisions_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "review_tasks" ADD CONSTRAINT "review_tasks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "review_tasks" ADD CONSTRAINT "review_tasks_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "reviewer_events" ADD CONSTRAINT "reviewer_events_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "reviewer_events" ADD CONSTRAINT "reviewer_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "reviewer_permissions" ADD CONSTRAINT "reviewer_permissions_reviewer_user_id_reviewers_user_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."reviewers"("user_id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "reviewer_permissions" ADD CONSTRAINT "reviewer_permissions_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "reviewer_permissions" ADD CONSTRAINT "reviewer_permissions_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "reviewers" ADD CONSTRAINT "reviewers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "reviewers" ADD CONSTRAINT "reviewers_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "reviewers" ADD CONSTRAINT "reviewers_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "claim_conflicts_pair_unique_idx" ON "claim_conflicts" USING btree ("evidence_a_id","evidence_b_id");--> statement-breakpoint
CREATE INDEX "claim_conflicts_opportunity_idx" ON "claim_conflicts" USING btree ("opportunity_id","status");--> statement-breakpoint
CREATE INDEX "discovery_change_assessments_impact_idx" ON "discovery_change_assessments" USING btree ("impact","assessed_at");--> statement-breakpoint
CREATE INDEX "evidence_decisions_evidence_idx" ON "evidence_decisions" USING btree ("evidence_id","created_at");--> statement-breakpoint
CREATE INDEX "opportunity_verifications_opportunity_idx" ON "opportunity_verifications" USING btree ("opportunity_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "review_assignments_active_unique_idx" ON "review_assignments" USING btree ("subject_type","subject_id") WHERE "review_assignments"."released_at" is null;--> statement-breakpoint
CREATE INDEX "review_assignments_reviewer_idx" ON "review_assignments" USING btree ("reviewer_user_id","released_at");--> statement-breakpoint
CREATE INDEX "review_decisions_subject_idx" ON "review_decisions" USING btree ("subject_type","subject_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "review_tasks_open_unique_idx" ON "review_tasks" USING btree ("task_type","subject_type","subject_id") WHERE "review_tasks"."status" in ('open', 'in_progress');--> statement-breakpoint
CREATE INDEX "review_tasks_status_idx" ON "review_tasks" USING btree ("status","priority","created_at");--> statement-breakpoint
CREATE INDEX "review_tasks_subject_idx" ON "review_tasks" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "reviewer_events_reviewer_idx" ON "reviewer_events" USING btree ("reviewer_user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reviewer_permissions_active_unique_idx" ON "reviewer_permissions" USING btree ("reviewer_user_id","permission") WHERE "reviewer_permissions"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "reviewer_permissions_reviewer_idx" ON "reviewer_permissions" USING btree ("reviewer_user_id");--> statement-breakpoint
CREATE INDEX "reviewers_status_idx" ON "reviewers" USING btree ("status");--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_merged_into_opportunity_id_opportunities_id_fk" FOREIGN KEY ("merged_into_opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_source_checks" ADD CONSTRAINT "opportunity_source_checks_checked_by_user_id_users_id_fk" FOREIGN KEY ("checked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_merge_not_self" CHECK ("opportunities"."merged_into_opportunity_id" is null or "opportunities"."merged_into_opportunity_id" <> "opportunities"."id");--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_merged_not_published" CHECK ("opportunities"."merged_into_opportunity_id" is null or "opportunities"."status" <> 'published');--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_published_at_matches_status" CHECK ((("opportunities"."status")::text in ('published', 'expired', 'suspended', 'withdrawn')) = ("opportunities"."published_at" is not null));
-- Hand-maintained below this line: drizzle-kit does not model triggers.
-- Review history is evidence of what a human decided. A later decision is a new
-- row, never an edit of an earlier one.
CREATE TRIGGER "reviewers_set_updated_at" BEFORE UPDATE ON "reviewers" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "reviewer_events_append_only" BEFORE UPDATE OR DELETE ON "reviewer_events" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint
CREATE TRIGGER "review_decisions_append_only" BEFORE UPDATE OR DELETE ON "review_decisions" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint
CREATE TRIGGER "evidence_decisions_append_only" BEFORE UPDATE OR DELETE ON "evidence_decisions" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint
CREATE TRIGGER "opportunity_verifications_append_only" BEFORE UPDATE OR DELETE ON "opportunity_verifications" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint
CREATE TRIGGER "duplicate_resolutions_append_only" BEFORE UPDATE OR DELETE ON "duplicate_resolutions" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();
