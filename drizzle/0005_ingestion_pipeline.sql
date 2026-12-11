CREATE TYPE "public"."duplicate_match_strength" AS ENUM('canonical_url', 'provider_and_title', 'similar_title');--> statement-breakpoint
CREATE TYPE "public"."ingestion_candidate_status" AS ENUM('pending_review', 'promoted', 'rejected', 'duplicate');--> statement-breakpoint
CREATE TYPE "public"."ingestion_job_status" AS ENUM('queued', 'running', 'completed', 'partially_completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."ingestion_job_trigger" AS ENUM('manual', 'scheduled');--> statement-breakpoint
CREATE TYPE "public"."retrieval_outcome" AS ENUM('succeeded', 'not_modified', 'failed', 'blocked');--> statement-breakpoint
CREATE TYPE "public"."source_access_method" AS ENUM('manual', 'http_page', 'json_feed', 'rss_feed', 'official_api');--> statement-breakpoint
CREATE TABLE "ingestion_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid,
	"source_id" uuid,
	"provider_id" uuid,
	"title" text NOT NULL,
	"source_url" text NOT NULL,
	"external_id" text,
	"provider_name" text,
	"funding_type_guess" "funding_type",
	"currency_code" char(3),
	"amount_text" text,
	"deadline_text" text,
	"extracted" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"missing_fields" text[] DEFAULT '{}'::text[] NOT NULL,
	"confidence" "data_confidence" DEFAULT 'unknown' NOT NULL,
	"fingerprint" text NOT NULL,
	"duplicate_of_opportunity_id" uuid,
	"duplicate_of_candidate_id" uuid,
	"duplicate_strength" "duplicate_match_strength",
	"status" "ingestion_candidate_status" DEFAULT 'pending_review' NOT NULL,
	"promoted_opportunity_id" uuid,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"review_notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ingestion_candidates_source_url_scheme" CHECK ("ingestion_candidates"."source_url" ~* '^https?://'),
	CONSTRAINT "ingestion_candidates_title_length" CHECK (length("ingestion_candidates"."title") between 3 and 300),
	CONSTRAINT "ingestion_candidates_promoted_requires_opportunity" CHECK ("ingestion_candidates"."status"::text <> 'promoted' or "ingestion_candidates"."promoted_opportunity_id" is not null),
	CONSTRAINT "ingestion_candidates_duplicate_requires_match" CHECK ("ingestion_candidates"."status"::text <> 'duplicate' or "ingestion_candidates"."duplicate_of_opportunity_id" is not null or "ingestion_candidates"."duplicate_of_candidate_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "ingestion_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"status" "ingestion_job_status" DEFAULT 'queued' NOT NULL,
	"trigger" "ingestion_job_trigger" DEFAULT 'manual' NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"requested_by_user_id" uuid,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"records_found" integer DEFAULT 0 NOT NULL,
	"records_created" integer DEFAULT 0 NOT NULL,
	"records_duplicate" integer DEFAULT 0 NOT NULL,
	"records_skipped" integer DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ingestion_jobs_attempt_range" CHECK ("ingestion_jobs"."attempt" between 1 and "ingestion_jobs"."max_attempts"),
	CONSTRAINT "ingestion_jobs_max_attempts_range" CHECK ("ingestion_jobs"."max_attempts" between 1 and 10),
	CONSTRAINT "ingestion_jobs_error_length" CHECK ("ingestion_jobs"."error" is null or length("ingestion_jobs"."error") <= 500),
	CONSTRAINT "ingestion_jobs_counts_non_negative" CHECK ("ingestion_jobs"."records_found" >= 0 and "ingestion_jobs"."records_created" >= 0 and "ingestion_jobs"."records_duplicate" >= 0 and "ingestion_jobs"."records_skipped" >= 0)
);
--> statement-breakpoint
CREATE TABLE "source_retrievals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"job_id" uuid,
	"outcome" "retrieval_outcome" NOT NULL,
	"http_status" integer,
	"content_type" text,
	"bytes" integer,
	"duration_ms" integer,
	"records_found" integer DEFAULT 0 NOT NULL,
	"error" text,
	"attempted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "source_retrievals_error_length" CHECK ("source_retrievals"."error" is null or length("source_retrievals"."error") <= 500),
	CONSTRAINT "source_retrievals_counts_non_negative" CHECK ("source_retrievals"."bytes" is null or ("source_retrievals"."bytes" >= 0 and "source_retrievals"."duration_ms" >= 0 and "source_retrievals"."records_found" >= 0))
);
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "revalidation_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "country_code" char(2);--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "is_official" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "access_method" "source_access_method" DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "verification_status" "verification_status" DEFAULT 'unverified' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "verified_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "last_success_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "last_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "last_error_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "min_interval_minutes" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "http_etag" text;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "http_last_modified" text;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "ingestion_candidates" ADD CONSTRAINT "ingestion_candidates_job_id_ingestion_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."ingestion_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_candidates" ADD CONSTRAINT "ingestion_candidates_source_id_opportunity_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."opportunity_sources"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_candidates" ADD CONSTRAINT "ingestion_candidates_provider_id_funding_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."funding_providers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_candidates" ADD CONSTRAINT "ingestion_candidates_duplicate_of_opportunity_id_opportunities_id_fk" FOREIGN KEY ("duplicate_of_opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_candidates" ADD CONSTRAINT "ingestion_candidates_promoted_opportunity_id_opportunities_id_fk" FOREIGN KEY ("promoted_opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_candidates" ADD CONSTRAINT "ingestion_candidates_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_source_id_opportunity_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."opportunity_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_retrievals" ADD CONSTRAINT "source_retrievals_source_id_opportunity_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."opportunity_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_retrievals" ADD CONSTRAINT "source_retrievals_job_id_ingestion_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."ingestion_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ingestion_candidates_status_idx" ON "ingestion_candidates" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "ingestion_candidates_source_idx" ON "ingestion_candidates" USING btree ("source_id","created_at");--> statement-breakpoint
CREATE INDEX "ingestion_candidates_fingerprint_idx" ON "ingestion_candidates" USING btree ("fingerprint");--> statement-breakpoint
CREATE UNIQUE INDEX "ingestion_candidates_pending_fingerprint_key" ON "ingestion_candidates" USING btree ("source_id","fingerprint") WHERE status = 'pending_review';--> statement-breakpoint
CREATE INDEX "ingestion_jobs_source_idx" ON "ingestion_jobs" USING btree ("source_id","created_at");--> statement-breakpoint
CREATE INDEX "ingestion_jobs_status_idx" ON "ingestion_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "ingestion_jobs_active_source_key" ON "ingestion_jobs" USING btree ("source_id") WHERE status in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "source_retrievals_source_idx" ON "source_retrievals" USING btree ("source_id","attempted_at");--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "opportunity_sources_active_idx" ON "opportunity_sources" USING btree ("is_active","last_success_at");--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_min_interval" CHECK ("opportunity_sources"."min_interval_minutes" between 5 and 10080);--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_error_length" CHECK ("opportunity_sources"."last_error" is null or length("opportunity_sources"."last_error") <= 500);--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_official_requires_verification" CHECK (not "opportunity_sources"."is_official" or "opportunity_sources"."verification_status" = 'verified');