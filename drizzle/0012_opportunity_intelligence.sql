CREATE TABLE "eligibility_profile_field_states" (
	"profile_id" uuid NOT NULL,
	"field_name" varchar(60) NOT NULL,
	"state" "profile_field_state" NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eligibility_profile_field_states_profile_id_field_name_pk" PRIMARY KEY("profile_id","field_name"),
	CONSTRAINT "eligibility_profile_field_states_name_format" CHECK ("eligibility_profile_field_states"."field_name" ~ '^[a-z][a-z0-9_]*$')
);
--> statement-breakpoint
CREATE TABLE "eligibility_profile_sectors" (
	"profile_id" uuid NOT NULL,
	"sector_slug" varchar(40) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eligibility_profile_sectors_profile_id_sector_slug_pk" PRIMARY KEY("profile_id","sector_slug")
);
--> statement-breakpoint
CREATE TABLE "eligibility_profile_versions" (
	"profile_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eligibility_profile_versions_profile_id_version_pk" PRIMARY KEY("profile_id","version"),
	CONSTRAINT "eligibility_profile_versions_version_positive" CHECK ("eligibility_profile_versions"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "eligibility_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_type" "profile_owner_type" NOT NULL,
	"user_id" uuid,
	"organisation_id" uuid,
	"applicant_type_slug" varchar(40) NOT NULL,
	"country_code" char(2),
	"region_id" uuid,
	"city_id" uuid,
	"industry_sector_slug" varchar(40),
	"business_stage_slug" varchar(40),
	"organisation_size" "organisation_size",
	"education_level" varchar(60),
	"professional_category" varchar(80),
	"year_established" integer,
	"registration_status" "registration_status",
	"funding_objectives" text[] DEFAULT '{}'::text[] NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"completeness" "applicant_profile_status" DEFAULT 'incomplete' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eligibility_profiles_owner_identity" CHECK (("eligibility_profiles"."owner_type" = 'individual' and "eligibility_profiles"."user_id" is not null and "eligibility_profiles"."organisation_id" is null)
        or ("eligibility_profiles"."owner_type" = 'organisation' and "eligibility_profiles"."organisation_id" is not null and "eligibility_profiles"."user_id" is null)),
	CONSTRAINT "eligibility_profiles_version_positive" CHECK ("eligibility_profiles"."version" > 0),
	CONSTRAINT "eligibility_profiles_year_established_range" CHECK ("eligibility_profiles"."year_established" is null or ("eligibility_profiles"."year_established" between 1900 and 2100)),
	CONSTRAINT "eligibility_profiles_objectives_bounded" CHECK (cardinality("eligibility_profiles"."funding_objectives") <= 10)
);
--> statement-breakpoint
CREATE TABLE "eligibility_assessment_criteria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assessment_id" uuid NOT NULL,
	"criterion_id" uuid,
	"criterion_type" "eligibility_criterion_type" NOT NULL,
	"requirement" "eligibility_requirement" NOT NULL,
	"result" "eligibility_criterion_result" NOT NULL,
	"explanation" text NOT NULL,
	"evidence" jsonb,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "eligibility_assessment_criteria_explanation_not_blank" CHECK (length(btrim("eligibility_assessment_criteria"."explanation")) > 0)
);
--> statement-breakpoint
CREATE TABLE "eligibility_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"profile_id" uuid NOT NULL,
	"profile_version" integer NOT NULL,
	"owner_type" "profile_owner_type" NOT NULL,
	"user_id" uuid,
	"organisation_id" uuid,
	"outcome" "eligibility_outcome" NOT NULL,
	"engine_version" varchar(20) NOT NULL,
	"input_hash" char(64) NOT NULL,
	"criteria_total" integer NOT NULL,
	"criteria_satisfied" integer NOT NULL,
	"criteria_failed" integer NOT NULL,
	"criteria_unknown" integer NOT NULL,
	"opportunity_status_at_assessment" "opportunity_status" NOT NULL,
	"closes_at_at_assessment" timestamp with time zone,
	"evaluated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "eligibility_assessments_hash_format" CHECK ("eligibility_assessments"."input_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "eligibility_assessments_profile_version_positive" CHECK ("eligibility_assessments"."profile_version" > 0),
	CONSTRAINT "eligibility_assessments_counts_non_negative" CHECK ("eligibility_assessments"."criteria_total" >= 0 and "eligibility_assessments"."criteria_satisfied" >= 0 and "eligibility_assessments"."criteria_failed" >= 0 and "eligibility_assessments"."criteria_unknown" >= 0),
	CONSTRAINT "eligibility_assessments_owner_identity" CHECK (("eligibility_assessments"."owner_type" = 'individual' and "eligibility_assessments"."organisation_id" is null)
        or ("eligibility_assessments"."owner_type" = 'organisation' and "eligibility_assessments"."organisation_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "opportunities" DROP CONSTRAINT "opportunities_published_at_matches_status";--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "financial_instrument" "financial_instrument";--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "search_vector" "tsvector" DEFAULT ''::tsvector NOT NULL;--> statement-breakpoint
ALTER TABLE "eligibility_profile_field_states" ADD CONSTRAINT "eligibility_profile_field_states_profile_id_eligibility_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."eligibility_profiles"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profile_sectors" ADD CONSTRAINT "eligibility_profile_sectors_profile_id_eligibility_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."eligibility_profiles"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profile_sectors" ADD CONSTRAINT "eligibility_profile_sectors_sector_slug_sectors_slug_fk" FOREIGN KEY ("sector_slug") REFERENCES "public"."sectors"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profile_versions" ADD CONSTRAINT "eligibility_profile_versions_profile_id_eligibility_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."eligibility_profiles"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profile_versions" ADD CONSTRAINT "eligibility_profile_versions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profiles" ADD CONSTRAINT "eligibility_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profiles" ADD CONSTRAINT "eligibility_profiles_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profiles" ADD CONSTRAINT "eligibility_profiles_applicant_type_slug_applicant_types_slug_fk" FOREIGN KEY ("applicant_type_slug") REFERENCES "public"."applicant_types"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profiles" ADD CONSTRAINT "eligibility_profiles_country_code_countries_code_fk" FOREIGN KEY ("country_code") REFERENCES "public"."countries"("code") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profiles" ADD CONSTRAINT "eligibility_profiles_region_id_administrative_regions_id_fk" FOREIGN KEY ("region_id") REFERENCES "public"."administrative_regions"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profiles" ADD CONSTRAINT "eligibility_profiles_city_id_cities_id_fk" FOREIGN KEY ("city_id") REFERENCES "public"."cities"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profiles" ADD CONSTRAINT "eligibility_profiles_industry_sector_slug_sectors_slug_fk" FOREIGN KEY ("industry_sector_slug") REFERENCES "public"."sectors"("slug") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_profiles" ADD CONSTRAINT "eligibility_profiles_business_stage_slug_business_stages_slug_fk" FOREIGN KEY ("business_stage_slug") REFERENCES "public"."business_stages"("slug") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_assessment_criteria" ADD CONSTRAINT "eligibility_assessment_criteria_assessment_id_eligibility_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."eligibility_assessments"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_assessment_criteria" ADD CONSTRAINT "eligibility_assessment_criteria_criterion_id_eligibility_criteria_id_fk" FOREIGN KEY ("criterion_id") REFERENCES "public"."eligibility_criteria"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_assessments" ADD CONSTRAINT "eligibility_assessments_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_assessments" ADD CONSTRAINT "eligibility_assessments_profile_id_eligibility_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."eligibility_profiles"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_assessments" ADD CONSTRAINT "eligibility_assessments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "eligibility_assessments" ADD CONSTRAINT "eligibility_assessments_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "eligibility_profile_sectors_sector_idx" ON "eligibility_profile_sectors" USING btree ("sector_slug");--> statement-breakpoint
CREATE UNIQUE INDEX "eligibility_profiles_user_unique_idx" ON "eligibility_profiles" USING btree ("user_id") WHERE "eligibility_profiles"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "eligibility_profiles_organisation_unique_idx" ON "eligibility_profiles" USING btree ("organisation_id") WHERE "eligibility_profiles"."organisation_id" is not null;--> statement-breakpoint
CREATE INDEX "eligibility_profiles_owner_idx" ON "eligibility_profiles" USING btree ("owner_type","country_code");--> statement-breakpoint
CREATE INDEX "eligibility_assessment_criteria_assessment_idx" ON "eligibility_assessment_criteria" USING btree ("assessment_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "eligibility_assessments_input_unique_idx" ON "eligibility_assessments" USING btree ("opportunity_id","profile_id","profile_version","engine_version","input_hash");--> statement-breakpoint
CREATE INDEX "eligibility_assessments_profile_idx" ON "eligibility_assessments" USING btree ("profile_id","evaluated_at");--> statement-breakpoint
CREATE INDEX "eligibility_assessments_opportunity_idx" ON "eligibility_assessments" USING btree ("opportunity_id");--> statement-breakpoint
CREATE INDEX "opportunities_instrument_idx" ON "opportunities" USING btree ("financial_instrument","status");--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_instrument_matches_category" CHECK (("opportunities"."opportunity_type"::text <> 'tender' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'procurement_contract')
        and ("opportunities"."opportunity_type"::text <> 'procurement_contract' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'procurement_contract')
        and ("opportunities"."opportunity_type"::text <> 'scholarship' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'scholarship_award')
        and ("opportunities"."opportunity_type"::text <> 'fellowship' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'fellowship_award')
        and ("opportunities"."opportunity_type"::text <> 'loan' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'loan')
        and ("opportunities"."opportunity_type"::text <> 'equity_investment' or "opportunities"."financial_instrument" is null or "opportunities"."financial_instrument" = 'equity_investment'));--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_published_at_matches_status" CHECK (("opportunities"."status" not in ('published', 'expired', 'suspended', 'withdrawn') or "opportunities"."published_at" is not null) and ("opportunities"."status" not in ('draft', 'pending_review', 'verified', 'rejected') or "opportunities"."published_at" is null));

--> statement-breakpoint
-- Fuzzy title matching for search; pg_trgm is a trusted extension.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint

-- Backfill the instrument only where the stored category or funding structure
-- determines it unambiguously. Anything else stays NULL and is reported by the
-- data-quality report rather than guessed.
UPDATE "opportunities" SET "financial_instrument" = CASE
  WHEN "opportunity_type"::text IN ('tender', 'procurement_contract') THEN 'procurement_contract'::"financial_instrument"
  WHEN "opportunity_type" = 'scholarship' THEN 'scholarship_award'::"financial_instrument"
  WHEN "opportunity_type" = 'fellowship' THEN 'fellowship_award'::"financial_instrument"
  WHEN "opportunity_type" = 'loan' THEN 'loan'::"financial_instrument"
  WHEN "opportunity_type" = 'equity_investment' THEN 'equity_investment'::"financial_instrument"
  WHEN "opportunity_type"::text IN ('prize', 'award', 'competition') THEN 'prize'::"financial_instrument"
  WHEN "funding_structure" = 'grant' THEN 'grant'::"financial_instrument"
  WHEN "funding_structure" = 'loan' THEN 'loan'::"financial_instrument"
  WHEN "funding_structure" = 'equity' THEN 'equity_investment'::"financial_instrument"
  WHEN "funding_structure" = 'prize' THEN 'prize'::"financial_instrument"
  WHEN "funding_structure" = 'in_kind' THEN 'in_kind'::"financial_instrument"
  WHEN "funding_structure" = 'reimbursement' THEN 'grant'::"financial_instrument"
  ELSE NULL
END
WHERE "financial_instrument" IS NULL;--> statement-breakpoint

-- Weighted search vector: title and provider are the strongest signals, then
-- summary, description and application instructions.
CREATE OR REPLACE FUNCTION "opportunities_search_vector_refresh"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  provider_name text;
BEGIN
  SELECT display_name INTO provider_name FROM "funding_providers" WHERE id = NEW.provider_id;
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.title, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(provider_name, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.summary, '')), 'B') ||
    setweight(to_tsvector('english', coalesce(NEW.description, '')), 'C') ||
    setweight(to_tsvector('english', coalesce(NEW.application_instructions, '')), 'D');
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "opportunities_search_vector_refresh"
BEFORE INSERT OR UPDATE ON "opportunities"
FOR EACH ROW EXECUTE FUNCTION "opportunities_search_vector_refresh"();--> statement-breakpoint

-- A provider rename must re-index its opportunities, otherwise the provider
-- weight in the vector goes stale.
CREATE OR REPLACE FUNCTION "funding_providers_search_vector_refresh"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "opportunities" SET "title" = "title" WHERE "provider_id" = NEW.id;
  RETURN NEW;
END;
$$;--> statement-breakpoint

CREATE TRIGGER "funding_providers_search_vector_refresh"
AFTER UPDATE OF "display_name" ON "funding_providers"
FOR EACH ROW EXECUTE FUNCTION "funding_providers_search_vector_refresh"();--> statement-breakpoint

UPDATE "opportunities" SET "title" = "title";--> statement-breakpoint

CREATE INDEX "opportunities_search_vector_idx" ON "opportunities" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "opportunities_title_trgm_idx" ON "opportunities" USING gin ("title" gin_trgm_ops);--> statement-breakpoint

-- Assessments and profile snapshots are immutable once written. Updates are
-- refused; rows disappear only when their owning profile is deleted.
CREATE TRIGGER "eligibility_assessments_no_update"
BEFORE UPDATE ON "eligibility_assessments"
FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint

CREATE TRIGGER "eligibility_assessment_criteria_no_update"
BEFORE UPDATE ON "eligibility_assessment_criteria"
FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint

CREATE TRIGGER "eligibility_profile_versions_no_update"
BEFORE UPDATE ON "eligibility_profile_versions"
FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();
