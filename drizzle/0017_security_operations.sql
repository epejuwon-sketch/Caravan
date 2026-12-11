CREATE TYPE "public"."security_alert_activity_kind" AS ENUM('created', 'delivered', 'delivery_failed', 'acknowledged', 'assigned', 'escalated', 'resolved', 'reopened', 'suppressed', 'case_linked', 'note');--> statement-breakpoint
CREATE TYPE "public"."security_alert_priority" AS ENUM('low', 'normal', 'high', 'urgent');--> statement-breakpoint
CREATE TYPE "public"."security_alert_state" AS ENUM('pending', 'ready', 'delivered', 'acknowledged', 'escalated', 'resolved', 'delivery_failed', 'suppressed');--> statement-breakpoint
CREATE TABLE "security_alert_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"alert_id" uuid NOT NULL,
	"kind" "security_alert_activity_kind" NOT NULL,
	"actor_user_id" uuid,
	"note" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_alert_activity_note_length" CHECK ("security_alert_activity"."note" is null or length("security_alert_activity"."note") <= 2000),
	CONSTRAINT "security_alert_activity_metadata_bounded" CHECK (octet_length("security_alert_activity"."metadata"::text) <= 4096)
);
--> statement-breakpoint
CREATE TABLE "security_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"finding_id" uuid NOT NULL,
	"case_id" uuid,
	"signal_type" text NOT NULL,
	"category" "security_event_category" NOT NULL,
	"level" "risk_level" NOT NULL,
	"severity" smallint NOT NULL,
	"confidence" smallint NOT NULL,
	"priority" "security_alert_priority" NOT NULL,
	"state" "security_alert_state" DEFAULT 'pending' NOT NULL,
	"routing_policy_key" text NOT NULL,
	"routing_policy_version" integer NOT NULL,
	"routing_explanation" text NOT NULL,
	"recipient_count" smallint DEFAULT 0 NOT NULL,
	"assigned_to_user_id" uuid,
	"acknowledged_by_user_id" uuid,
	"acknowledged_at" timestamp with time zone,
	"escalated_at" timestamp with time zone,
	"escalation_count" smallint DEFAULT 0 NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolution" text,
	"suppression_reason" text,
	"delivery_attempts" smallint DEFAULT 0 NOT NULL,
	"delivered_at" timestamp with time zone,
	"last_delivery_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_alerts_reference_format" CHECK ("security_alerts"."reference" ~ '^ALERT-[0-9]{6,}$'),
	CONSTRAINT "security_alerts_signal_format" CHECK ("security_alerts"."signal_type" ~ '^[a-z][a-z0-9_]*$' and length("security_alerts"."signal_type") <= 80),
	CONSTRAINT "security_alerts_severity_bounds" CHECK ("security_alerts"."severity" between 1 and 5),
	CONSTRAINT "security_alerts_confidence_bounds" CHECK ("security_alerts"."confidence" between 0 and 100),
	CONSTRAINT "security_alerts_escalation_bounds" CHECK ("security_alerts"."escalation_count" between 0 and 5),
	CONSTRAINT "security_alerts_delivery_bounds" CHECK ("security_alerts"."delivery_attempts" between 0 and 20),
	CONSTRAINT "security_alerts_routing_explanation_length" CHECK (length("security_alerts"."routing_explanation") between 20 and 2000),
	CONSTRAINT "security_alerts_resolution_consistency" CHECK (("security_alerts"."state" = 'resolved' and "security_alerts"."resolved_at" is not null and "security_alerts"."resolution" is not null)
        or ("security_alerts"."state" <> 'resolved' and "security_alerts"."resolved_at" is null and "security_alerts"."resolution" is null)),
	CONSTRAINT "security_alerts_suppression_consistency" CHECK (("security_alerts"."state" = 'suppressed' and "security_alerts"."suppression_reason" is not null)
        or ("security_alerts"."state" <> 'suppressed' and "security_alerts"."suppression_reason" is null)),
	CONSTRAINT "security_alerts_resolution_length" CHECK ("security_alerts"."resolution" is null or length("security_alerts"."resolution") between 10 and 2000),
	CONSTRAINT "security_alerts_suppression_length" CHECK ("security_alerts"."suppression_reason" is null or length("security_alerts"."suppression_reason") between 10 and 1000),
	CONSTRAINT "security_alerts_acknowledgement_consistency" CHECK (("security_alerts"."acknowledged_at" is null and "security_alerts"."acknowledged_by_user_id" is null)
        or ("security_alerts"."acknowledged_at" is not null and "security_alerts"."acknowledged_by_user_id" is not null)),
	CONSTRAINT "security_alerts_escalation_consistency" CHECK (("security_alerts"."escalation_count" = 0 and "security_alerts"."escalated_at" is null)
        or ("security_alerts"."escalation_count" > 0 and "security_alerts"."escalated_at" is not null)),
	CONSTRAINT "security_alerts_delivery_consistency" CHECK ("security_alerts"."delivered_at" is null or "security_alerts"."delivered_at" >= "security_alerts"."created_at")
);
--> statement-breakpoint
ALTER TABLE "security_alert_activity" ADD CONSTRAINT "security_alert_activity_alert_id_security_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."security_alerts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_alert_activity" ADD CONSTRAINT "security_alert_activity_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_finding_id_risk_findings_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."risk_findings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_case_id_security_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."security_cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_assigned_to_user_id_users_id_fk" FOREIGN KEY ("assigned_to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_alerts" ADD CONSTRAINT "security_alerts_acknowledged_by_user_id_users_id_fk" FOREIGN KEY ("acknowledged_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "security_alert_activity_alert_idx" ON "security_alert_activity" USING btree ("alert_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "security_alerts_reference_key" ON "security_alerts" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "security_alerts_finding_key" ON "security_alerts" USING btree ("finding_id");--> statement-breakpoint
CREATE INDEX "security_alerts_state_idx" ON "security_alerts" USING btree ("state","created_at");--> statement-breakpoint
CREATE INDEX "security_alerts_priority_idx" ON "security_alerts" USING btree ("priority","state");--> statement-breakpoint
CREATE INDEX "security_alerts_assignee_idx" ON "security_alerts" USING btree ("assigned_to_user_id","state");--> statement-breakpoint
CREATE INDEX "security_alerts_case_idx" ON "security_alerts" USING btree ("case_id");