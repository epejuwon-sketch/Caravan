CREATE TABLE "ai_invocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" varchar(32) DEFAULT 'gemini' NOT NULL,
	"model" varchar(120) NOT NULL,
	"purpose" varchar(64) NOT NULL,
	"status" varchar(24) NOT NULL,
	"error_category" varchar(32),
	"latency_ms" integer,
	"prompt_chars" integer,
	"output_chars" integer,
	"source_id" uuid,
	"document_url" text,
	"request_id" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_invocations_status_allowed" CHECK ("ai_invocations"."status" in ('succeeded', 'failed', 'skipped'))
);
--> statement-breakpoint
CREATE TABLE "ai_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invocation_id" uuid NOT NULL,
	"source_id" uuid,
	"document_url" text NOT NULL,
	"field" varchar(64) NOT NULL,
	"value" text,
	"evidence_quote" text,
	"evidence_verified" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ai_invocations" ADD CONSTRAINT "ai_invocations_source_id_discovery_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."discovery_sources"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_invocation_id_ai_invocations_id_fk" FOREIGN KEY ("invocation_id") REFERENCES "public"."ai_invocations"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_source_id_discovery_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."discovery_sources"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "ai_invocations_created_idx" ON "ai_invocations" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "ai_invocations_source_idx" ON "ai_invocations" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "ai_suggestions_invocation_idx" ON "ai_suggestions" USING btree ("invocation_id");--> statement-breakpoint
CREATE INDEX "ai_suggestions_source_idx" ON "ai_suggestions" USING btree ("source_id");