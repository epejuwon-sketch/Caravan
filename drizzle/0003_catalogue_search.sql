ALTER TABLE "opportunities" ADD COLUMN "search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('english', coalesce(title, '') || ' ' || coalesce(summary, '')), 'A') || setweight(to_tsvector('english', coalesce(description, '')), 'B') || setweight(to_tsvector('english', coalesce(eligibility_summary, '')), 'C')) STORED;--> statement-breakpoint
CREATE INDEX "opportunities_search_idx" ON "opportunities" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "opportunities_category_idx" ON "opportunities" USING btree ("category_id");--> statement-breakpoint
CREATE INDEX "opportunities_provider_idx" ON "opportunities" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "opportunities_region_idx" ON "opportunities" USING btree ("region_code");--> statement-breakpoint
CREATE INDEX "opportunities_currency_idx" ON "opportunities" USING btree ("currency_code");--> statement-breakpoint
CREATE INDEX "opportunities_funding_model_idx" ON "opportunities" USING btree ("funding_model");--> statement-breakpoint
CREATE INDEX "opportunities_public_newest_idx" ON "opportunities" USING btree ("published_at" DESC NULLS LAST) WHERE publication_status = 'published' and deleted_at is null;--> statement-breakpoint
CREATE INDEX "opportunities_public_deadline_idx" ON "opportunities" USING btree ("closes_at") WHERE publication_status = 'published' and deleted_at is null;