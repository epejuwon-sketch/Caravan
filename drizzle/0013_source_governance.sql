CREATE TYPE "public"."source_compliance_status" AS ENUM('not_reviewed', 'permitted', 'restricted', 'prohibited');--> statement-breakpoint
CREATE TYPE "public"."source_health" AS ENUM('unknown', 'healthy', 'degraded', 'failing', 'blocked');--> statement-breakpoint
CREATE TYPE "public"."source_reliability_grade" AS ENUM('unknown', 'low', 'medium', 'high', 'under_review');--> statement-breakpoint
CREATE TYPE "public"."source_review_decision" AS ENUM('review', 'approve', 'reject', 'suspend', 'reinstate', 'degrade', 'block', 'retire');--> statement-breakpoint
ALTER TYPE "public"."reviewer_permission" ADD VALUE 'source.read';--> statement-breakpoint
ALTER TYPE "public"."reviewer_permission" ADD VALUE 'source.manage';--> statement-breakpoint
ALTER TYPE "public"."reviewer_permission" ADD VALUE 'discovery.run';--> statement-breakpoint
CREATE TABLE "discovery_source_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"reviewer_user_id" uuid,
	"decision" "source_review_decision" NOT NULL,
	"reason" text NOT NULL,
	"evidence_url" text,
	"evidence_notes" text,
	"previous_status" varchar(20) NOT NULL,
	"resulting_status" varchar(20) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_source_reviews_reason_length" CHECK (length(btrim("discovery_source_reviews"."reason")) >= 10),
	CONSTRAINT "discovery_source_reviews_evidence_https" CHECK ("discovery_source_reviews"."evidence_url" is null or "discovery_source_reviews"."evidence_url" ~ '^https://[^[:space:]]+$')
);
--> statement-breakpoint
ALTER TABLE "opportunities" DROP CONSTRAINT "opportunities_instrument_matches_category";--> statement-breakpoint
ALTER TABLE "discovery_runs" DROP CONSTRAINT "discovery_runs_status_valid";--> statement-breakpoint
ALTER TABLE "discovery_runs" DROP CONSTRAINT "discovery_runs_trigger_valid";--> statement-breakpoint
ALTER TABLE "discovery_sources" DROP CONSTRAINT "discovery_sources_status_valid";--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "discovery_run_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "connector_id" varchar(80);--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "last_modified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "excerpt" text;--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD COLUMN "connector_id" varchar(80);--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD COLUMN "connector_version" varchar(20);--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD COLUMN "rejected_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD COLUMN "retry_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD COLUMN "error_class" varchar(40);--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "publisher" varchar(200);--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "opportunities_url" text;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "contact_url" text;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "jurisdictions" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "reliability_grade" "source_reliability_grade" DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "reliability_rationale" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "reliability_reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "health" "source_health" DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "failure_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "consecutive_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "last_error_class" varchar(40);--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "last_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "discovered_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "activated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "terms_review_status" "source_compliance_status" DEFAULT 'not_reviewed' NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "robots_review_status" "source_compliance_status" DEFAULT 'not_reviewed' NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "attribution_requirements" text;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD COLUMN "evidence_retention_days" integer;--> statement-breakpoint
ALTER TABLE "discovery_source_reviews" ADD CONSTRAINT "discovery_source_reviews_source_id_discovery_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."discovery_sources"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_source_reviews" ADD CONSTRAINT "discovery_source_reviews_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "discovery_source_reviews_source_created_idx" ON "discovery_source_reviews" USING btree ("source_id","created_at");--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_discovery_run_id_discovery_runs_id_fk" FOREIGN KEY ("discovery_run_id") REFERENCES "public"."discovery_runs"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_instrument_matches_category" CHECK (("opportunities"."opportunity_type"::text <> 'tender' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'procurement_contract')
        and ("opportunities"."opportunity_type"::text <> 'procurement_contract' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'procurement_contract')
        and ("opportunities"."opportunity_type"::text <> 'scholarship' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'scholarship_award')
        and ("opportunities"."opportunity_type"::text <> 'fellowship' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'fellowship_award')
        and ("opportunities"."opportunity_type"::text <> 'loan' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'loan')
        and ("opportunities"."opportunity_type"::text <> 'equity_investment' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'equity_investment'));--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD CONSTRAINT "discovery_runs_status_valid" CHECK ("discovery_runs"."status" in ('scheduled','queued','running','normalizing','succeeded','partial','partially_completed','failed','cancelled','blocked','retry_pending'));--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD CONSTRAINT "discovery_runs_trigger_valid" CHECK ("discovery_runs"."trigger" in ('manual','schedule','admin'));--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD CONSTRAINT "discovery_sources_counters_non_negative" CHECK ("discovery_sources"."failure_count" >= 0 and "discovery_sources"."consecutive_failures" >= 0);--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD CONSTRAINT "discovery_sources_retention_positive" CHECK ("discovery_sources"."evidence_retention_days" is null or "discovery_sources"."evidence_retention_days" between 1 and 3650);--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD CONSTRAINT "discovery_sources_opportunities_url_https" CHECK ("discovery_sources"."opportunities_url" is null or "discovery_sources"."opportunities_url" ~ '^https://[^[:space:]]+$');--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD CONSTRAINT "discovery_sources_status_valid" CHECK ("discovery_sources"."status" in ('discovered','under_review','active','paused','degraded','blocked','failed','retired'));--> statement-breakpoint
CREATE TRIGGER "discovery_source_reviews_append_only" BEFORE UPDATE OR DELETE ON "discovery_source_reviews" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();
