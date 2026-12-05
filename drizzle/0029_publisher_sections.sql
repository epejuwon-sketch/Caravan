DROP INDEX "discovery_candidates_source_url_unique_idx";--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "section_key" varchar(120) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "section_label" varchar(300);--> statement-breakpoint
ALTER TABLE "discovery_candidates" ADD COLUMN "section_key" varchar(120) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_candidates" ADD COLUMN "section_label" varchar(300);--> statement-breakpoint
CREATE UNIQUE INDEX "discovery_candidates_source_url_unique_idx" ON "discovery_candidates" USING btree ("source_id","canonical_url","section_key");