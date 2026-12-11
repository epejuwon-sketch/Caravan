CREATE TYPE "public"."security_case_escalation_kind" AS ENUM('approaching_deadline', 'breach');--> statement-breakpoint
CREATE TYPE "public"."security_case_escalation_state" AS ENUM('open', 'acknowledged', 'resolved');--> statement-breakpoint
CREATE TYPE "public"."security_case_relationship_status" AS ENUM('suggested', 'confirmed', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."security_case_relationship_type" AS ENUM('same_subject', 'shared_integration', 'shared_finding', 'related_pattern', 'duplicate', 'follow_on', 'operator_defined');--> statement-breakpoint
CREATE TYPE "public"."security_sla_event_kind" AS ENUM('started', 'paused', 'resumed', 'breached', 'met', 'restarted');--> statement-breakpoint
CREATE TYPE "public"."security_sla_priority" AS ENUM('urgent', 'high', 'normal', 'low');--> statement-breakpoint
CREATE TYPE "public"."security_sla_state" AS ENUM('running', 'paused', 'met', 'breached');--> statement-breakpoint
CREATE TYPE "public"."security_sla_target" AS ENUM('acknowledgement', 'assignment', 'first_update', 'review', 'escalation', 'resolution');--> statement-breakpoint
ALTER TYPE "public"."security_case_activity_kind" ADD VALUE 'acknowledged';--> statement-breakpoint
ALTER TYPE "public"."security_case_activity_kind" ADD VALUE 'relationship_linked';--> statement-breakpoint
ALTER TYPE "public"."security_case_activity_kind" ADD VALUE 'relationship_withdrawn';--> statement-breakpoint
ALTER TYPE "public"."security_case_activity_kind" ADD VALUE 'sla_paused';--> statement-breakpoint
ALTER TYPE "public"."security_case_activity_kind" ADD VALUE 'sla_resumed';--> statement-breakpoint
ALTER TYPE "public"."security_case_activity_kind" ADD VALUE 'sla_escalated';--> statement-breakpoint
CREATE TABLE "security_case_escalations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"clock_id" uuid NOT NULL,
	"kind" "security_case_escalation_kind" NOT NULL,
	"target" "security_sla_target" NOT NULL,
	"state" "security_case_escalation_state" DEFAULT 'open' NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"lateness_seconds" integer DEFAULT 0 NOT NULL,
	"raised_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notified_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"delivery_note" text NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by_user_id" uuid,
	"resolved_at" timestamp with time zone,
	"resolved_by_user_id" uuid,
	"resolution_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_case_escalations_lateness" CHECK ("security_case_escalations"."lateness_seconds" >= 0),
	CONSTRAINT "security_case_escalations_attempt_bounds" CHECK ("security_case_escalations"."attempts" between 0 and 3),
	CONSTRAINT "security_case_escalations_resolution_consistency" CHECK (("security_case_escalations"."state" = 'resolved'
            and "security_case_escalations"."resolved_at" is not null and "security_case_escalations"."resolved_by_user_id" is not null
            and "security_case_escalations"."resolution_note" is not null)
        or ("security_case_escalations"."state" <> 'resolved'
            and "security_case_escalations"."resolved_at" is null and "security_case_escalations"."resolution_note" is null)),
	CONSTRAINT "security_case_escalations_acknowledgement_consistency" CHECK (("security_case_escalations"."acknowledged_at" is null and "security_case_escalations"."acknowledged_by_user_id" is null)
        or ("security_case_escalations"."acknowledged_at" is not null and "security_case_escalations"."acknowledged_by_user_id" is not null)),
	CONSTRAINT "security_case_escalations_resolution_note_length" CHECK ("security_case_escalations"."resolution_note" is null or length("security_case_escalations"."resolution_note") between 10 and 1000),
	CONSTRAINT "security_case_escalations_delivery_note_length" CHECK (length("security_case_escalations"."delivery_note") between 5 and 500)
);
--> statement-breakpoint
CREATE TABLE "security_case_relationships" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_case_id" uuid NOT NULL,
	"related_case_id" uuid NOT NULL,
	"type" "security_case_relationship_type" NOT NULL,
	"status" "security_case_relationship_status" DEFAULT 'suggested' NOT NULL,
	"rationale" text NOT NULL,
	"evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"origin" text DEFAULT 'operator' NOT NULL,
	"suggested_by_user_id" uuid,
	"confirmed_by_user_id" uuid,
	"confirmed_at" timestamp with time zone,
	"withdrawn_by_user_id" uuid,
	"withdrawn_at" timestamp with time zone,
	"withdrawal_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_case_relationships_no_self_link" CHECK ("security_case_relationships"."source_case_id" <> "security_case_relationships"."related_case_id"),
	CONSTRAINT "security_case_relationships_canonical_order" CHECK ("security_case_relationships"."source_case_id" < "security_case_relationships"."related_case_id"),
	CONSTRAINT "security_case_relationships_rationale_length" CHECK (length("security_case_relationships"."rationale") between 10 and 2000),
	CONSTRAINT "security_case_relationships_withdrawal_reason_length" CHECK ("security_case_relationships"."withdrawal_reason" is null or length("security_case_relationships"."withdrawal_reason") between 10 and 2000),
	CONSTRAINT "security_case_relationships_confirmed_consistency" CHECK (("security_case_relationships"."status" = 'confirmed' and "security_case_relationships"."confirmed_at" is not null)
        or ("security_case_relationships"."status" = 'suggested'
            and "security_case_relationships"."confirmed_at" is null and "security_case_relationships"."confirmed_by_user_id" is null)
        or "security_case_relationships"."status" = 'withdrawn'),
	CONSTRAINT "security_case_relationships_withdrawn_consistency" CHECK (("security_case_relationships"."status" = 'withdrawn'
            and "security_case_relationships"."withdrawn_at" is not null and "security_case_relationships"."withdrawn_by_user_id" is not null
            and "security_case_relationships"."withdrawal_reason" is not null)
        or ("security_case_relationships"."status" <> 'withdrawn'
            and "security_case_relationships"."withdrawn_at" is null and "security_case_relationships"."withdrawal_reason" is null)),
	CONSTRAINT "security_case_relationships_origin_format" CHECK ("security_case_relationships"."origin" in ('correlation', 'operator'))
);
--> statement-breakpoint
CREATE TABLE "security_case_sla_clocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"case_id" uuid NOT NULL,
	"priority" "security_sla_priority" NOT NULL,
	"policy_version" smallint NOT NULL,
	"policy_key" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"acknowledge_due_at" timestamp with time zone NOT NULL,
	"assign_due_at" timestamp with time zone NOT NULL,
	"first_update_due_at" timestamp with time zone NOT NULL,
	"review_due_at" timestamp with time zone NOT NULL,
	"escalate_due_at" timestamp with time zone NOT NULL,
	"resolve_due_at" timestamp with time zone NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"assigned_at" timestamp with time zone,
	"first_update_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"state" "security_sla_state" DEFAULT 'running' NOT NULL,
	"paused_at" timestamp with time zone,
	"paused_by_user_id" uuid,
	"pause_reason" text,
	"paused_seconds" integer DEFAULT 0 NOT NULL,
	"breached_at" timestamp with time zone,
	"breached_target" "security_sla_target",
	"cycle" smallint DEFAULT 1 NOT NULL,
	"last_evaluated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_case_sla_clocks_cycle_bounds" CHECK ("security_case_sla_clocks"."cycle" between 1 and 20),
	CONSTRAINT "security_case_sla_clocks_paused_seconds" CHECK ("security_case_sla_clocks"."paused_seconds" >= 0),
	CONSTRAINT "security_case_sla_clocks_policy_version" CHECK ("security_case_sla_clocks"."policy_version" >= 1),
	CONSTRAINT "security_case_sla_clocks_pause_consistency" CHECK (("security_case_sla_clocks"."state" = 'paused'
            and "security_case_sla_clocks"."paused_at" is not null and "security_case_sla_clocks"."paused_by_user_id" is not null
            and "security_case_sla_clocks"."pause_reason" is not null)
        or ("security_case_sla_clocks"."state" <> 'paused' and "security_case_sla_clocks"."paused_at" is null)),
	CONSTRAINT "security_case_sla_clocks_pause_reason_length" CHECK ("security_case_sla_clocks"."pause_reason" is null or length("security_case_sla_clocks"."pause_reason") between 10 and 500),
	CONSTRAINT "security_case_sla_clocks_breach_consistency" CHECK (("security_case_sla_clocks"."state" = 'breached' and "security_case_sla_clocks"."breached_at" is not null and "security_case_sla_clocks"."breached_target" is not null)
        or ("security_case_sla_clocks"."state" <> 'breached' and "security_case_sla_clocks"."breached_at" is null and "security_case_sla_clocks"."breached_target" is null))
);
--> statement-breakpoint
CREATE TABLE "security_case_sla_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clock_id" uuid NOT NULL,
	"kind" "security_sla_event_kind" NOT NULL,
	"target" "security_sla_target",
	"actor_user_id" uuid,
	"reason" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_case_sla_events_reason_length" CHECK ("security_case_sla_events"."reason" is null or length("security_case_sla_events"."reason") between 5 and 500)
);
--> statement-breakpoint
ALTER TABLE "security_case_escalations" ADD CONSTRAINT "security_case_escalations_case_id_security_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."security_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_escalations" ADD CONSTRAINT "security_case_escalations_clock_id_security_case_sla_clocks_id_fk" FOREIGN KEY ("clock_id") REFERENCES "public"."security_case_sla_clocks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_escalations" ADD CONSTRAINT "security_case_escalations_acknowledged_by_user_id_users_id_fk" FOREIGN KEY ("acknowledged_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_escalations" ADD CONSTRAINT "security_case_escalations_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_relationships" ADD CONSTRAINT "security_case_relationships_source_case_id_security_cases_id_fk" FOREIGN KEY ("source_case_id") REFERENCES "public"."security_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_relationships" ADD CONSTRAINT "security_case_relationships_related_case_id_security_cases_id_fk" FOREIGN KEY ("related_case_id") REFERENCES "public"."security_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_relationships" ADD CONSTRAINT "security_case_relationships_suggested_by_user_id_users_id_fk" FOREIGN KEY ("suggested_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_relationships" ADD CONSTRAINT "security_case_relationships_confirmed_by_user_id_users_id_fk" FOREIGN KEY ("confirmed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_relationships" ADD CONSTRAINT "security_case_relationships_withdrawn_by_user_id_users_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_sla_clocks" ADD CONSTRAINT "security_case_sla_clocks_case_id_security_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."security_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_sla_clocks" ADD CONSTRAINT "security_case_sla_clocks_paused_by_user_id_users_id_fk" FOREIGN KEY ("paused_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_sla_events" ADD CONSTRAINT "security_case_sla_events_clock_id_security_case_sla_clocks_id_fk" FOREIGN KEY ("clock_id") REFERENCES "public"."security_case_sla_clocks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_case_sla_events" ADD CONSTRAINT "security_case_sla_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "security_case_escalations_window_key" ON "security_case_escalations" USING btree ("clock_id","kind","target");--> statement-breakpoint
CREATE INDEX "security_case_escalations_case_idx" ON "security_case_escalations" USING btree ("case_id","raised_at");--> statement-breakpoint
CREATE INDEX "security_case_escalations_open_idx" ON "security_case_escalations" USING btree ("state","raised_at");--> statement-breakpoint
CREATE UNIQUE INDEX "security_case_relationships_pair_key" ON "security_case_relationships" USING btree (least("source_case_id", "related_case_id"),greatest("source_case_id", "related_case_id"),"type");--> statement-breakpoint
CREATE INDEX "security_case_relationships_source_idx" ON "security_case_relationships" USING btree ("source_case_id","status");--> statement-breakpoint
CREATE INDEX "security_case_relationships_related_idx" ON "security_case_relationships" USING btree ("related_case_id","status");--> statement-breakpoint
CREATE INDEX "security_case_relationships_status_idx" ON "security_case_relationships" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "security_case_sla_clocks_case_key" ON "security_case_sla_clocks" USING btree ("case_id");--> statement-breakpoint
CREATE INDEX "security_case_sla_clocks_state_idx" ON "security_case_sla_clocks" USING btree ("state","resolve_due_at");--> statement-breakpoint
CREATE INDEX "security_case_sla_events_clock_idx" ON "security_case_sla_events" USING btree ("clock_id","created_at");