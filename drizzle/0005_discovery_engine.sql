CREATE TABLE "discovery_candidate_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"previous_sha256" varchar(64) NOT NULL,
	"current_sha256" varchar(64) NOT NULL,
	"changed_fields" text[] NOT NULL,
	"previous_values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"current_values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_candidate_changes_hash_format" CHECK ("discovery_candidate_changes"."previous_sha256" ~ '^[0-9a-f]{64}$' and "discovery_candidate_changes"."current_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "discovery_candidate_changes_real_change" CHECK ("discovery_candidate_changes"."previous_sha256" <> "discovery_candidate_changes"."current_sha256" or cardinality("discovery_candidate_changes"."changed_fields") > 0),
	CONSTRAINT "discovery_candidate_changes_fields_present" CHECK (cardinality("discovery_candidate_changes"."changed_fields") between 1 and 50)
);
--> statement-breakpoint
CREATE TABLE "discovery_candidate_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" uuid NOT NULL,
	"matched_candidate_id" uuid,
	"matched_opportunity_id" uuid,
	"method" varchar(30) NOT NULL,
	"score_basis_points" integer NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'pending_review' NOT NULL,
	"detected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolution_note" text,
	CONSTRAINT "discovery_candidate_matches_target_present" CHECK ("discovery_candidate_matches"."matched_opportunity_id" is not null or "discovery_candidate_matches"."matched_candidate_id" is not null),
	CONSTRAINT "discovery_candidate_matches_not_self" CHECK ("discovery_candidate_matches"."matched_candidate_id" is null or "discovery_candidate_matches"."matched_candidate_id" <> "discovery_candidate_matches"."candidate_id"),
	CONSTRAINT "discovery_candidate_matches_method_valid" CHECK ("discovery_candidate_matches"."method" in ('canonical_url','provider_and_title','title_similarity','application_url')),
	CONSTRAINT "discovery_candidate_matches_score_range" CHECK ("discovery_candidate_matches"."score_basis_points" between 0 and 1000),
	CONSTRAINT "discovery_candidate_matches_status_valid" CHECK ("discovery_candidate_matches"."status" in ('pending_review','confirmed_duplicate','not_a_duplicate','related_programme','unresolved')),
	CONSTRAINT "discovery_candidate_matches_evidence_is_object" CHECK (jsonb_typeof("discovery_candidate_matches"."evidence") = 'object')
);
--> statement-breakpoint
CREATE TABLE "discovery_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"original_url" text NOT NULL,
	"canonical_url" text NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"http_status" integer,
	"content_sha256" varchar(64) NOT NULL,
	"title" varchar(300),
	"provider_name" varchar(200),
	"extracted" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"extraction_method" varchar(20) NOT NULL,
	"extraction_status" varchar(20) NOT NULL,
	"evidence_excerpt" text,
	"status" varchar(20) DEFAULT 'new' NOT NULL,
	"opportunity_id" uuid,
	"first_seen_at" timestamp with time zone NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_candidates_url_scheme" CHECK ("discovery_candidates"."original_url" ~ '^https?://[^[:space:]]+$' and "discovery_candidates"."canonical_url" ~ '^https?://[^[:space:]]+$'),
	CONSTRAINT "discovery_candidates_hash_format" CHECK ("discovery_candidates"."content_sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "discovery_candidates_status_valid" CHECK ("discovery_candidates"."status" in ('new','duplicate','related','ingested','ignored','error')),
	CONSTRAINT "discovery_candidates_extraction_method_valid" CHECK ("discovery_candidates"."extraction_method" in ('rss','atom','json_feed','html','xml','text')),
	CONSTRAINT "discovery_candidates_extraction_status_valid" CHECK ("discovery_candidates"."extraction_status" in ('extracted','partial','failed','unsupported')),
	CONSTRAINT "discovery_candidates_http_status_range" CHECK ("discovery_candidates"."http_status" is null or "discovery_candidates"."http_status" between 100 and 599),
	CONSTRAINT "discovery_candidates_extracted_is_object" CHECK (jsonb_typeof("discovery_candidates"."extracted") = 'object'),
	CONSTRAINT "discovery_candidates_seen_order" CHECK ("discovery_candidates"."last_seen_at" >= "discovery_candidates"."first_seen_at"),
	CONSTRAINT "discovery_candidates_ingested_has_opportunity" CHECK ("discovery_candidates"."status" <> 'ingested' or "discovery_candidates"."opportunity_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "discovery_run_errors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"stage" varchar(20) NOT NULL,
	"code" varchar(60) NOT NULL,
	"message" text NOT NULL,
	"url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_run_errors_stage_valid" CHECK ("discovery_run_errors"."stage" in ('retrieval','parsing','extraction','deduplication','ingestion','scheduling','internal')),
	CONSTRAINT "discovery_run_errors_message_not_blank" CHECK (length(btrim("discovery_run_errors"."message")) > 0)
);
--> statement-breakpoint
CREATE TABLE "discovery_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_id" uuid NOT NULL,
	"trigger" varchar(20) NOT NULL,
	"status" varchar(20) DEFAULT 'queued' NOT NULL,
	"initiated_by" varchar(40) NOT NULL,
	"request_id" varchar(64),
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"retrieved_count" integer DEFAULT 0 NOT NULL,
	"extracted_count" integer DEFAULT 0 NOT NULL,
	"failed_count" integer DEFAULT 0 NOT NULL,
	"duplicate_count" integer DEFAULT 0 NOT NULL,
	"draft_count" integer DEFAULT 0 NOT NULL,
	"changed_count" integer DEFAULT 0 NOT NULL,
	"error_summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_runs_status_valid" CHECK ("discovery_runs"."status" in ('queued','running','succeeded','partial','failed','cancelled')),
	CONSTRAINT "discovery_runs_trigger_valid" CHECK ("discovery_runs"."trigger" in ('manual','schedule')),
	CONSTRAINT "discovery_runs_initiated_by_valid" CHECK ("discovery_runs"."initiated_by" in ('discovery','admin_console','background_job')),
	CONSTRAINT "discovery_runs_counts_non_negative" CHECK ("discovery_runs"."retrieved_count" >= 0 and "discovery_runs"."extracted_count" >= 0 and "discovery_runs"."failed_count" >= 0 and "discovery_runs"."duplicate_count" >= 0 and "discovery_runs"."draft_count" >= 0 and "discovery_runs"."changed_count" >= 0),
	CONSTRAINT "discovery_runs_finished_after_start" CHECK ("discovery_runs"."finished_at" is null or "discovery_runs"."started_at" is null or "discovery_runs"."finished_at" >= "discovery_runs"."started_at"),
	CONSTRAINT "discovery_runs_terminal_have_finished_at" CHECK ("discovery_runs"."status" in ('queued','running') or "discovery_runs"."finished_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "discovery_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(120) NOT NULL,
	"name" varchar(200) NOT NULL,
	"category" varchar(40) NOT NULL,
	"base_url" text NOT NULL,
	"country_code" varchar(2),
	"languages" text[] DEFAULT '{en}'::text[] NOT NULL,
	"retrieval_method" varchar(20) NOT NULL,
	"strategy" varchar(20) NOT NULL,
	"allowed_domains" text[] NOT NULL,
	"polling_interval_minutes" integer DEFAULT 1440 NOT NULL,
	"reliability" "source_reliability" DEFAULT 'unknown' NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_attempt_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discovery_sources_slug_format" CHECK ("discovery_sources"."slug" ~ '^[a-z0-9][a-z0-9-]*$'),
	CONSTRAINT "discovery_sources_name_not_blank" CHECK (length(btrim("discovery_sources"."name")) > 0),
	CONSTRAINT "discovery_sources_https_base_url" CHECK ("discovery_sources"."base_url" ~ '^https://[^[:space:]]+$'),
	CONSTRAINT "discovery_sources_category_valid" CHECK ("discovery_sources"."category" in ('government_portal','government_ministry','development_finance','international_development','foundation','university','research_funder','accelerator','ngo_portal','healthcare_funder','corporate_csr','application_portal','directory')),
	CONSTRAINT "discovery_sources_retrieval_method_valid" CHECK ("discovery_sources"."retrieval_method" in ('rss','atom','json_feed','html','xml','text')),
	CONSTRAINT "discovery_sources_strategy_valid" CHECK ("discovery_sources"."strategy" in ('feed_items','listing_page','single_page')),
	CONSTRAINT "discovery_sources_status_valid" CHECK ("discovery_sources"."status" in ('active','paused','failed','under_review','retired')),
	CONSTRAINT "discovery_sources_allowed_domains_present" CHECK (cardinality("discovery_sources"."allowed_domains") between 1 and 20),
	CONSTRAINT "discovery_sources_allowed_domains_format" CHECK (array_to_string("discovery_sources"."allowed_domains", ',') ~ '^[a-z0-9.-]+(,[a-z0-9.-]+)*$'),
	CONSTRAINT "discovery_sources_polling_interval_range" CHECK ("discovery_sources"."polling_interval_minutes" between 15 and 10080),
	CONSTRAINT "discovery_sources_languages_present" CHECK (cardinality("discovery_sources"."languages") between 1 and 5),
	CONSTRAINT "discovery_sources_config_is_object" CHECK (jsonb_typeof("discovery_sources"."config") = 'object')
);
--> statement-breakpoint
ALTER TABLE "discovery_candidate_changes" ADD CONSTRAINT "discovery_candidate_changes_candidate_id_discovery_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."discovery_candidates"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_candidate_changes" ADD CONSTRAINT "discovery_candidate_changes_run_id_discovery_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."discovery_runs"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_candidate_matches" ADD CONSTRAINT "discovery_candidate_matches_candidate_id_discovery_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."discovery_candidates"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_candidate_matches" ADD CONSTRAINT "discovery_candidate_matches_matched_candidate_id_discovery_candidates_id_fk" FOREIGN KEY ("matched_candidate_id") REFERENCES "public"."discovery_candidates"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_candidate_matches" ADD CONSTRAINT "discovery_candidate_matches_matched_opportunity_id_opportunities_id_fk" FOREIGN KEY ("matched_opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_candidates" ADD CONSTRAINT "discovery_candidates_run_id_discovery_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."discovery_runs"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_candidates" ADD CONSTRAINT "discovery_candidates_source_id_discovery_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."discovery_sources"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_candidates" ADD CONSTRAINT "discovery_candidates_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_run_errors" ADD CONSTRAINT "discovery_run_errors_run_id_discovery_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."discovery_runs"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD CONSTRAINT "discovery_runs_source_id_discovery_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."discovery_sources"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "discovery_sources" ADD CONSTRAINT "discovery_sources_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "discovery_candidate_changes_candidate_idx" ON "discovery_candidate_changes" USING btree ("candidate_id","detected_at");--> statement-breakpoint
CREATE UNIQUE INDEX "discovery_candidate_matches_pair_unique_idx" ON "discovery_candidate_matches" USING btree ("candidate_id","method","matched_opportunity_id","matched_candidate_id");--> statement-breakpoint
CREATE INDEX "discovery_candidate_matches_status_idx" ON "discovery_candidate_matches" USING btree ("status","detected_at");--> statement-breakpoint
CREATE UNIQUE INDEX "discovery_candidates_source_url_unique_idx" ON "discovery_candidates" USING btree ("source_id","canonical_url");--> statement-breakpoint
CREATE INDEX "discovery_candidates_run_idx" ON "discovery_candidates" USING btree ("run_id","status");--> statement-breakpoint
CREATE INDEX "discovery_candidates_status_idx" ON "discovery_candidates" USING btree ("status","last_seen_at");--> statement-breakpoint
CREATE INDEX "discovery_candidates_opportunity_idx" ON "discovery_candidates" USING btree ("opportunity_id");--> statement-breakpoint
CREATE INDEX "discovery_run_errors_run_idx" ON "discovery_run_errors" USING btree ("run_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "discovery_runs_one_live_per_source_idx" ON "discovery_runs" USING btree ("source_id") WHERE "discovery_runs"."status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "discovery_runs_source_created_idx" ON "discovery_runs" USING btree ("source_id","created_at");--> statement-breakpoint
CREATE INDEX "discovery_runs_status_idx" ON "discovery_runs" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "discovery_sources_slug_unique_idx" ON "discovery_sources" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "discovery_sources_base_url_unique_idx" ON "discovery_sources" USING btree ("base_url");--> statement-breakpoint
CREATE INDEX "discovery_sources_status_idx" ON "discovery_sources" USING btree ("status","last_success_at");
-- Hand-maintained below this line: drizzle-kit does not model triggers.
-- Discovery observations are evidence of what a source said at a point in time,
-- so the change log and the run error log are append-only. A later retrieval
-- never rewrites what an earlier one saw.

CREATE TRIGGER "discovery_sources_set_updated_at" BEFORE UPDATE ON "discovery_sources" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "discovery_candidate_changes_append_only" BEFORE UPDATE OR DELETE ON "discovery_candidate_changes" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint
CREATE TRIGGER "discovery_run_errors_append_only" BEFORE UPDATE OR DELETE ON "discovery_run_errors" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();
