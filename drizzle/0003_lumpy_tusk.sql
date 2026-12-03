CREATE TYPE "public"."evidence_claim" AS ENUM('provider_identity', 'award_amount', 'opening_date', 'deadline', 'eligible_countries', 'applicant_category', 'business_registration', 'programme_purpose', 'application_url', 'availability', 'other');--> statement-breakpoint
CREATE TYPE "public"."funding_structure" AS ENUM('grant', 'loan', 'equity', 'prize', 'reimbursement', 'in_kind', 'mixed', 'none', 'other');--> statement-breakpoint
CREATE TYPE "public"."provider_status" AS ENUM('active', 'inactive', 'under_review', 'archived');--> statement-breakpoint
CREATE TYPE "public"."source_reliability" AS ENUM('official_primary', 'official_secondary', 'third_party', 'unknown');--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'scholarship' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'award' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'incubator' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'technical_assistance' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'training_programme' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'equipment_support' BEFORE 'other';--> statement-breakpoint
CREATE TABLE "provider_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_id" uuid NOT NULL,
	"source_url" text NOT NULL,
	"source_title" varchar(300) NOT NULL,
	"source_type" "evidence_source_type" NOT NULL,
	"retrieved_at" timestamp with time zone NOT NULL,
	"last_checked_at" timestamp with time zone NOT NULL,
	"status" "evidence_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_sources_url_scheme" CHECK ("provider_sources"."source_url" ~ '^https?://[^[:space:]]+$'),
	CONSTRAINT "provider_sources_title_not_blank" CHECK (length(btrim("provider_sources"."source_title")) > 0),
	CONSTRAINT "provider_sources_checked_after_retrieval" CHECK ("provider_sources"."last_checked_at" >= "provider_sources"."retrieved_at")
);
--> statement-breakpoint
CREATE TABLE "opportunity_beneficiary_types" (
	"opportunity_id" uuid NOT NULL,
	"applicant_type_slug" varchar(40) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_beneficiary_types_opportunity_id_applicant_type_slug_pk" PRIMARY KEY("opportunity_id","applicant_type_slug")
);
--> statement-breakpoint
CREATE TABLE "opportunity_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"source_id" uuid NOT NULL,
	"claim" "evidence_claim" NOT NULL,
	"value_text" text,
	"excerpt" text,
	"source_location" text,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "evidence_status" DEFAULT 'pending' NOT NULL,
	"reviewer_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"reviewer_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_evidence_has_content" CHECK ("opportunity_evidence"."excerpt" is not null or "opportunity_evidence"."value_text" is not null),
	CONSTRAINT "opportunity_evidence_acceptance_requires_reviewer" CHECK ("opportunity_evidence"."status" <> 'accepted' or ("opportunity_evidence"."reviewer_user_id" is not null and "opportunity_evidence"."reviewed_at" is not null)),
	CONSTRAINT "opportunity_evidence_location_not_blank" CHECK ("opportunity_evidence"."source_location" is null or length(btrim("opportunity_evidence"."source_location")) > 0)
);
--> statement-breakpoint
ALTER TABLE "opportunities" DROP CONSTRAINT "opportunities_funding_requires_currency";--> statement-breakpoint
ALTER TABLE "funding_providers" ADD COLUMN "normalised_name" varchar(200);--> statement-breakpoint
UPDATE "funding_providers" SET "normalised_name" = lower(regexp_replace(btrim("official_name"), '[^a-zA-Z0-9]+', '', 'g')) WHERE "normalised_name" is null;--> statement-breakpoint
ALTER TABLE "funding_providers" ALTER COLUMN "normalised_name" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "funding_providers" ADD COLUMN "status" "provider_status" DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "funding_providers" ADD COLUMN "geographic_coverage" text;--> statement-breakpoint
ALTER TABLE "funding_providers" ADD COLUMN "duplicate_of_provider_id" uuid;--> statement-breakpoint
ALTER TABLE "funding_providers" ADD COLUMN "last_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "announcement_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "rolling_deadline" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "programme_start_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "programme_end_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "last_source_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "fixed_award_minor" bigint;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "funding_structure" "funding_structure";--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "cofunding_required" boolean;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "matching_required" boolean;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "geographic_restrictions" text;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "remote_participation" boolean;--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "application_instructions" text;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "canonical_url" text;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "publisher_name" varchar(200);--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD COLUMN "reliability" "source_reliability" DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_sources" ADD CONSTRAINT "provider_sources_provider_id_funding_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."funding_providers"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_beneficiary_types" ADD CONSTRAINT "opportunity_beneficiary_types_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_beneficiary_types" ADD CONSTRAINT "opportunity_beneficiary_types_applicant_type_slug_applicant_types_slug_fk" FOREIGN KEY ("applicant_type_slug") REFERENCES "public"."applicant_types"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_evidence" ADD CONSTRAINT "opportunity_evidence_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_evidence" ADD CONSTRAINT "opportunity_evidence_source_id_opportunity_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."opportunity_sources"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_evidence" ADD CONSTRAINT "opportunity_evidence_reviewer_user_id_users_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_sources_provider_url_unique_idx" ON "provider_sources" USING btree ("provider_id","source_url");--> statement-breakpoint
CREATE INDEX "provider_sources_provider_idx" ON "provider_sources" USING btree ("provider_id","status");--> statement-breakpoint
CREATE INDEX "opportunity_beneficiary_types_type_idx" ON "opportunity_beneficiary_types" USING btree ("applicant_type_slug");--> statement-breakpoint
CREATE INDEX "opportunity_evidence_opportunity_claim_idx" ON "opportunity_evidence" USING btree ("opportunity_id","claim");--> statement-breakpoint
CREATE INDEX "opportunity_evidence_source_idx" ON "opportunity_evidence" USING btree ("source_id");--> statement-breakpoint
ALTER TABLE "funding_providers" ADD CONSTRAINT "funding_providers_duplicate_of_fk" FOREIGN KEY ("duplicate_of_provider_id") REFERENCES "public"."funding_providers"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "funding_providers_normalised_name_idx" ON "funding_providers" USING btree ("normalised_name");--> statement-breakpoint
CREATE INDEX "funding_providers_status_idx" ON "funding_providers" USING btree ("status","official_name");--> statement-breakpoint
CREATE UNIQUE INDEX "opportunity_sources_opportunity_canonical_unique_idx" ON "opportunity_sources" USING btree ("opportunity_id","canonical_url") WHERE "opportunity_sources"."canonical_url" is not null;--> statement-breakpoint
ALTER TABLE "funding_providers" ADD CONSTRAINT "funding_providers_normalised_name_matches" CHECK ("funding_providers"."normalised_name" = lower(regexp_replace(btrim("funding_providers"."official_name"), '[^a-zA-Z0-9]+', '', 'g')));--> statement-breakpoint
ALTER TABLE "funding_providers" ADD CONSTRAINT "funding_providers_not_own_duplicate" CHECK ("funding_providers"."duplicate_of_provider_id" is null or "funding_providers"."duplicate_of_provider_id" <> "funding_providers"."id");--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_fixed_award_non_negative" CHECK ("opportunities"."fixed_award_minor" is null or ("opportunities"."fixed_award_minor" >= 0 and "opportunities"."fixed_award_minor" <= 1000000000000000));--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_fixed_award_excludes_range" CHECK ("opportunities"."fixed_award_minor" is null or ("opportunities"."funding_min_minor" is null and "opportunities"."funding_max_minor" is null));--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_programme_dates_ordered" CHECK ("opportunities"."programme_start_at" is null or "opportunities"."programme_end_at" is null or "opportunities"."programme_end_at" > "opportunities"."programme_start_at");--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_rolling_has_no_deadline" CHECK (not "opportunities"."rolling_deadline" or "opportunities"."closes_at" is null);--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_funding_requires_currency" CHECK (("opportunities"."funding_min_minor" is null and "opportunities"."funding_max_minor" is null and "opportunities"."fixed_award_minor" is null) or "opportunities"."currency_code" is not null);--> statement-breakpoint
ALTER TABLE "opportunity_sources" ADD CONSTRAINT "opportunity_sources_canonical_scheme" CHECK ("opportunity_sources"."canonical_url" is null or "opportunity_sources"."canonical_url" ~ '^https?://[^[:space:]]+$');
-- Hand-maintained below this line: drizzle-kit does not model triggers.

-- Claim-level evidence must cite a source that belongs to the same
-- opportunity. Without this, a row could point at an unrelated citation.
CREATE OR REPLACE FUNCTION "caravan_assert_evidence_source_matches"() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "opportunity_sources" s
    WHERE s."id" = NEW."source_id" AND s."opportunity_id" = NEW."opportunity_id"
  ) THEN
    RAISE EXCEPTION 'evidence source % does not belong to opportunity %', NEW."source_id", NEW."opportunity_id" USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER "opportunity_evidence_source_matches" BEFORE INSERT OR UPDATE ON "opportunity_evidence" FOR EACH ROW EXECUTE FUNCTION "caravan_assert_evidence_source_matches"();--> statement-breakpoint

-- Evidence content is immutable. A corrected claim is a new row, so the
-- record of what CARAVAN previously relied on is never overwritten.
CREATE OR REPLACE FUNCTION "caravan_protect_evidence_content"() RETURNS trigger AS $$
BEGIN
  IF NEW."opportunity_id" <> OLD."opportunity_id"
     OR NEW."source_id" <> OLD."source_id"
     OR NEW."claim" <> OLD."claim"
     OR NEW."value_text" IS DISTINCT FROM OLD."value_text"
     OR NEW."excerpt" IS DISTINCT FROM OLD."excerpt"
     OR NEW."source_location" IS DISTINCT FROM OLD."source_location"
     OR NEW."captured_at" <> OLD."captured_at" THEN
    RAISE EXCEPTION 'evidence content is immutable; add a new evidence row' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;--> statement-breakpoint

CREATE TRIGGER "opportunity_evidence_content_immutable" BEFORE UPDATE ON "opportunity_evidence" FOR EACH ROW EXECUTE FUNCTION "caravan_protect_evidence_content"();
