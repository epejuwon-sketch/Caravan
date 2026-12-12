CREATE TYPE "public"."risk_level" AS ENUM('informational', 'low', 'medium', 'high', 'critical');--> statement-breakpoint
CREATE TYPE "public"."risk_review_status" AS ENUM('open', 'in_review', 'confirmed', 'dismissed');--> statement-breakpoint
CREATE TYPE "public"."security_case_status" AS ENUM('open', 'triaged', 'investigating', 'resolved', 'closed');--> statement-breakpoint
CREATE TYPE "public"."security_event_category" AS ENUM('identity', 'session', 'account', 'application', 'opportunity', 'document', 'payment', 'integration', 'administration', 'ingestion', 'abuse');--> statement-breakpoint
CREATE TYPE "public"."security_event_trust" AS ENUM('authoritative', 'derived', 'reported');--> statement-breakpoint
CREATE TYPE "public"."security_policy_status" AS ENUM('draft', 'active', 'retired');--> statement-breakpoint
CREATE TYPE "public"."security_processing_status" AS ENUM('pending', 'processed', 'failed');--> statement-breakpoint
CREATE TABLE "risk_finding_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"finding_id" uuid NOT NULL,
	"event_id" uuid NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "risk_finding_evidence_note_length" CHECK ("risk_finding_evidence"."note" is null or length("risk_finding_evidence"."note") <= 300)
);
--> statement-breakpoint
CREATE TABLE "risk_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"finding_key" text NOT NULL,
	"event_id" uuid,
	"signal_type" text NOT NULL,
	"level" "risk_level" NOT NULL,
	"severity" smallint NOT NULL,
	"confidence" smallint NOT NULL,
	"explanation" text NOT NULL,
	"subject_user_id" uuid,
	"subject_organisation_id" uuid,
	"subject_integration_id" uuid,
	"policy_key" text NOT NULL,
	"policy_version" integer NOT NULL,
	"evaluated_at" timestamp with time zone NOT NULL,
	"review_status" "risk_review_status" DEFAULT 'open' NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"case_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "risk_findings_severity_bounds" CHECK ("risk_findings"."severity" between 1 and 5),
	CONSTRAINT "risk_findings_confidence_bounds" CHECK ("risk_findings"."confidence" between 0 and 100),
	CONSTRAINT "risk_findings_explanation_length" CHECK (length("risk_findings"."explanation") between 20 and 2000),
	CONSTRAINT "risk_findings_signal_format" CHECK ("risk_findings"."signal_type" ~ '^[a-z][a-z0-9_]*$' and length("risk_findings"."signal_type") <= 80),
	CONSTRAINT "risk_findings_policy_key_format" CHECK ("risk_findings"."policy_key" ~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$' and length("risk_findings"."policy_key") <= 100),
	CONSTRAINT "risk_findings_policy_version_positive" CHECK ("risk_findings"."policy_version" >= 1),
	CONSTRAINT "risk_findings_review_consistency" CHECK (("risk_findings"."review_status" = 'open' and "risk_findings"."reviewed_at" is null)
        or ("risk_findings"."review_status" <> 'open' and "risk_findings"."reviewed_at" is not null)),
	CONSTRAINT "risk_findings_review_note_length" CHECK ("risk_findings"."review_note" is null or length("risk_findings"."review_note") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "security_cases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"title" text NOT NULL,
	"summary" text,
	"status" "security_case_status" DEFAULT 'open' NOT NULL,
	"severity" "risk_level" DEFAULT 'informational' NOT NULL,
	"opened_by_user_id" uuid,
	"assigned_to_user_id" uuid,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_cases_reference_format" CHECK ("security_cases"."reference" ~ '^OLAJI-[0-9]{6,}$'),
	CONSTRAINT "security_cases_title_length" CHECK (length("security_cases"."title") between 3 and 200),
	CONSTRAINT "security_cases_summary_length" CHECK ("security_cases"."summary" is null or length("security_cases"."summary") <= 4000),
	CONSTRAINT "security_cases_closure_consistency" CHECK (("security_cases"."status" in ('resolved', 'closed') and "security_cases"."closed_at" is not null)
        or ("security_cases"."status" not in ('resolved', 'closed') and "security_cases"."closed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "security_event_processing" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"status" "security_processing_status" DEFAULT 'pending' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"last_error" text,
	"processed_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_event_processing_attempts_bounds" CHECK ("security_event_processing"."attempts" between 0 and 100),
	CONSTRAINT "security_event_processing_error_length" CHECK ("security_event_processing"."last_error" is null or length("security_event_processing"."last_error") <= 500)
);
--> statement-breakpoint
CREATE TABLE "security_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_key" text NOT NULL,
	"schema_version" smallint DEFAULT 1 NOT NULL,
	"category" "security_event_category" NOT NULL,
	"type" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"ingested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_type" "actor_type" DEFAULT 'system' NOT NULL,
	"actor_user_id" uuid,
	"actor_integration_id" uuid,
	"target_type" text,
	"target_id" uuid,
	"organisation_id" uuid,
	"source_module" text NOT NULL,
	"request_id" text,
	"ip_hash" text,
	"trust" "security_event_trust" DEFAULT 'authoritative' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"retain_until" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_events_event_key_length" CHECK (length("security_events"."event_key") between 8 and 200),
	CONSTRAINT "security_events_type_format" CHECK ("security_events"."type" ~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$' and length("security_events"."type") <= 100),
	CONSTRAINT "security_events_source_format" CHECK ("security_events"."source_module" ~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)*$' and length("security_events"."source_module") <= 60),
	CONSTRAINT "security_events_target_type_format" CHECK ("security_events"."target_type" is null or ("security_events"."target_type" ~ '^[a-z][a-z0-9_]*$' and length("security_events"."target_type") <= 60)),
	CONSTRAINT "security_events_request_id_format" CHECK ("security_events"."request_id" is null or ("security_events"."request_id" ~ '^[A-Za-z0-9._:-]{8,128}$')),
	CONSTRAINT "security_events_metadata_bounded" CHECK (octet_length("security_events"."metadata"::text) <= 8192),
	CONSTRAINT "security_events_schema_version_positive" CHECK ("security_events"."schema_version" >= 1),
	CONSTRAINT "security_events_retention_after_occurrence" CHECK ("security_events"."retain_until" > "security_events"."occurred_at")
);
--> statement-breakpoint
CREATE TABLE "security_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"status" "security_policy_status" DEFAULT 'draft' NOT NULL,
	"definition" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"may_restrict" boolean DEFAULT false NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"activated_at" timestamp with time zone,
	"retired_at" timestamp with time zone,
	CONSTRAINT "security_policies_key_format" CHECK ("security_policies"."key" ~ '^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$' and length("security_policies"."key") <= 100),
	CONSTRAINT "security_policies_version_positive" CHECK ("security_policies"."version" >= 1),
	CONSTRAINT "security_policies_definition_bounded" CHECK (octet_length("security_policies"."definition"::text) <= 8192),
	CONSTRAINT "security_policies_activation_consistency" CHECK ("security_policies"."status" = 'draft' or "security_policies"."activated_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "risk_finding_evidence" ADD CONSTRAINT "risk_finding_evidence_finding_id_risk_findings_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."risk_findings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_finding_evidence" ADD CONSTRAINT "risk_finding_evidence_event_id_security_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."security_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_findings" ADD CONSTRAINT "risk_findings_event_id_security_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."security_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_findings" ADD CONSTRAINT "risk_findings_subject_user_id_users_id_fk" FOREIGN KEY ("subject_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_findings" ADD CONSTRAINT "risk_findings_subject_organisation_id_organisations_id_fk" FOREIGN KEY ("subject_organisation_id") REFERENCES "public"."organisations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_findings" ADD CONSTRAINT "risk_findings_subject_integration_id_integration_clients_id_fk" FOREIGN KEY ("subject_integration_id") REFERENCES "public"."integration_clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_findings" ADD CONSTRAINT "risk_findings_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_findings" ADD CONSTRAINT "risk_findings_case_id_security_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."security_cases"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_cases" ADD CONSTRAINT "security_cases_opened_by_user_id_users_id_fk" FOREIGN KEY ("opened_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_cases" ADD CONSTRAINT "security_cases_assigned_to_user_id_users_id_fk" FOREIGN KEY ("assigned_to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_event_processing" ADD CONSTRAINT "security_event_processing_event_id_security_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."security_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_actor_integration_id_integration_clients_id_fk" FOREIGN KEY ("actor_integration_id") REFERENCES "public"."integration_clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_events" ADD CONSTRAINT "security_events_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_policies" ADD CONSTRAINT "security_policies_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "risk_finding_evidence_pair_key" ON "risk_finding_evidence" USING btree ("finding_id","event_id");--> statement-breakpoint
CREATE INDEX "risk_finding_evidence_event_idx" ON "risk_finding_evidence" USING btree ("event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "risk_findings_finding_key_key" ON "risk_findings" USING btree ("finding_key");--> statement-breakpoint
CREATE INDEX "risk_findings_level_idx" ON "risk_findings" USING btree ("level","created_at");--> statement-breakpoint
CREATE INDEX "risk_findings_review_idx" ON "risk_findings" USING btree ("review_status","created_at");--> statement-breakpoint
CREATE INDEX "risk_findings_subject_user_idx" ON "risk_findings" USING btree ("subject_user_id","created_at");--> statement-breakpoint
CREATE INDEX "risk_findings_subject_organisation_idx" ON "risk_findings" USING btree ("subject_organisation_id","created_at");--> statement-breakpoint
CREATE INDEX "risk_findings_case_idx" ON "risk_findings" USING btree ("case_id");--> statement-breakpoint
CREATE UNIQUE INDEX "security_cases_reference_key" ON "security_cases" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "security_cases_status_idx" ON "security_cases" USING btree ("status","opened_at");--> statement-breakpoint
CREATE INDEX "security_event_processing_status_idx" ON "security_event_processing" USING btree ("status","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "security_events_event_key_key" ON "security_events" USING btree ("event_key");--> statement-breakpoint
CREATE INDEX "security_events_category_time_idx" ON "security_events" USING btree ("category","occurred_at");--> statement-breakpoint
CREATE INDEX "security_events_occurred_idx" ON "security_events" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "security_events_actor_idx" ON "security_events" USING btree ("actor_user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "security_events_organisation_idx" ON "security_events" USING btree ("organisation_id","occurred_at");--> statement-breakpoint
CREATE INDEX "security_events_target_idx" ON "security_events" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "security_events_retention_idx" ON "security_events" USING btree ("retain_until");--> statement-breakpoint
CREATE UNIQUE INDEX "security_policies_key_version_key" ON "security_policies" USING btree ("key","version");--> statement-breakpoint
CREATE INDEX "security_policies_status_idx" ON "security_policies" USING btree ("status");