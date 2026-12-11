-- Commercial launch milestone 1: usage metering, sales enquiries, and the
-- approved seven-plan catalogue.
--
-- The catalogue rows are written here as well as in `PLAN_CATALOGUE` so a
-- deployed database is correct without waiting for a seed run. `db:seed` remains
-- authoritative for later price changes; both read the same numbers.
CREATE TYPE "public"."sales_enquiry_status" AS ENUM('new', 'contacted', 'qualified', 'closed', 'spam');--> statement-breakpoint
CREATE TYPE "public"."usage_metric" AS ENUM('saved_opportunities', 'active_applications', 'auriela_turns', 'organisation_seats');--> statement-breakpoint
CREATE TYPE "public"."usage_subject" AS ENUM('user', 'organisation');--> statement-breakpoint
CREATE TABLE "sales_enquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"organisation_name" text,
	"country_code" char(2),
	"organisation_type" text,
	"plan_interest" text DEFAULT 'custom' NOT NULL,
	"seats" integer,
	"message" text,
	"status" "sales_enquiry_status" DEFAULT 'new' NOT NULL,
	"source" text DEFAULT 'pricing' NOT NULL,
	"created_by_user_id" uuid,
	"ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_enquiries_email_present" CHECK (length("sales_enquiries"."email") between 5 and 320),
	CONSTRAINT "sales_enquiries_seats_positive" CHECK ("sales_enquiries"."seats" is null or "sales_enquiries"."seats" > 0)
);
--> statement-breakpoint
CREATE TABLE "usage_counters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_type" "usage_subject" NOT NULL,
	"subject_id" uuid NOT NULL,
	"metric" "usage_metric" NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"limit_snapshot" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_counters_used_non_negative" CHECK ("usage_counters"."used" >= 0),
	CONSTRAINT "usage_counters_limit_non_negative" CHECK ("usage_counters"."limit_snapshot" is null or "usage_counters"."limit_snapshot" >= 0),
	CONSTRAINT "usage_counters_period_order" CHECK ("usage_counters"."period_end" > "usage_counters"."period_start")
);
--> statement-breakpoint
CREATE TABLE "usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_type" "usage_subject" NOT NULL,
	"subject_id" uuid NOT NULL,
	"metric" "usage_metric" NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"idempotency_key" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_events_quantity_positive" CHECK ("usage_events"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "sales_enquiries" ADD CONSTRAINT "sales_enquiries_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_enquiries_status_idx" ON "sales_enquiries" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "sales_enquiries_email_idx" ON "sales_enquiries" USING btree ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_counters_period_key" ON "usage_counters" USING btree ("subject_type","subject_id","metric","period_start");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_events_idempotency_key" ON "usage_events" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "usage_events_subject_idx" ON "usage_events" USING btree ("subject_type","subject_id","metric","occurred_at");
--> statement-breakpoint
UPDATE "subscription_plans" SET
  "name" = 'Free',
  "description" = 'Start exploring.',
  "features" = '["Search every verified opportunity","Save a shortlist","Track a few applications","AURIELA starter questions"]'::jsonb,
  "entitlements" = '["opportunity.discovery","opportunity.search.basic","workspace.personal","auriela.assistant"]'::jsonb,
  "limits" = '{"savedOpportunities":10,"activeApplications":3,"aurielaTurnsPerMonth":20,"organisationSeats":1}'::jsonb,
  "monthly_price_minor" = 0,
  "yearly_price_minor" = 0,
  "currency_code" = 'NGN',
  "requires_organisation" = false,
  "is_public" = true,
  "is_active" = true,
  "sort_order" = 1
WHERE "code" = 'free';
--> statement-breakpoint
UPDATE "subscription_plans" SET
  "name" = 'Starter',
  "description" = 'For individuals.',
  "features" = '["Everything in Free","More saved opportunities and applications","Deadline reminders","Document library"]'::jsonb,
  "entitlements" = '["opportunity.discovery","opportunity.search.basic","workspace.personal","auriela.assistant","reminders.basic"]'::jsonb,
  "limits" = '{"savedOpportunities":25,"activeApplications":10,"aurielaTurnsPerMonth":50,"organisationSeats":1}'::jsonb,
  "monthly_price_minor" = 350000,
  "yearly_price_minor" = 3500000,
  "currency_code" = 'NGN',
  "requires_organisation" = false,
  "is_public" = true,
  "is_active" = true,
  "sort_order" = 2
WHERE "code" = 'starter';
--> statement-breakpoint
UPDATE "subscription_plans" SET
  "name" = 'Pro',
  "description" = 'Most popular.',
  "features" = '["Everything in Starter","Advanced matching and filters","Eligibility explanations","Application organisation and insights"]'::jsonb,
  "entitlements" = '["opportunity.discovery","opportunity.search.basic","workspace.personal","auriela.assistant","reminders.advanced","eligibility.explanations","matching.advanced","applications.insights"]'::jsonb,
  "limits" = '{"savedOpportunities":100,"activeApplications":50,"aurielaTurnsPerMonth":200,"organisationSeats":1}'::jsonb,
  "monthly_price_minor" = 950000,
  "yearly_price_minor" = 9500000,
  "currency_code" = 'NGN',
  "requires_organisation" = false,
  "is_public" = true,
  "is_active" = true,
  "sort_order" = 3
WHERE "code" = 'pro';
--> statement-breakpoint
UPDATE "subscription_plans" SET
  "name" = 'Business',
  "description" = 'For growing teams.',
  "features" = '["Everything in Pro","Shared workspace and team seats","Team roles and organisation pipeline","Shared AURIELA allowance"]'::jsonb,
  "entitlements" = '["opportunity.discovery","opportunity.search.basic","workspace.personal","auriela.assistant","reminders.advanced","eligibility.explanations","matching.advanced","applications.insights","organisation.seats","organisation.shared_workspace","organisation.roles","organisation.pipeline","organisation.applications","organisation.reporting"]'::jsonb,
  "limits" = '{"savedOpportunities":250,"activeApplications":100,"aurielaTurnsPerMonth":500,"organisationSeats":5}'::jsonb,
  "monthly_price_minor" = 2500000,
  "yearly_price_minor" = 25000000,
  "currency_code" = 'NGN',
  "requires_organisation" = true,
  "is_public" = true,
  "is_active" = true,
  "sort_order" = 4
WHERE "code" = 'business';
--> statement-breakpoint
UPDATE "subscription_plans" SET
  "name" = 'Enterprise',
  "description" = 'For established organisations.',
  "features" = '["Everything in Business","Review workflow","Advanced administration and reporting","Audit export"]'::jsonb,
  "entitlements" = '["opportunity.discovery","opportunity.search.basic","workspace.personal","auriela.assistant","reminders.advanced","eligibility.explanations","matching.advanced","applications.insights","organisation.seats","organisation.shared_workspace","organisation.roles","organisation.pipeline","organisation.applications","organisation.reporting","organisation.review_workflow","organisation.administration.advanced","organisation.reporting.advanced","audit.export"]'::jsonb,
  "limits" = '{"savedOpportunities":1000,"activeApplications":500,"aurielaTurnsPerMonth":2000,"organisationSeats":20}'::jsonb,
  "monthly_price_minor" = 7500000,
  "yearly_price_minor" = 75000000,
  "currency_code" = 'NGN',
  "requires_organisation" = true,
  "is_public" = true,
  "is_active" = true,
  "sort_order" = 5
WHERE "code" = 'enterprise';
--> statement-breakpoint
UPDATE "subscription_plans" SET
  "name" = 'Institutional',
  "description" = 'For institutions.',
  "features" = '["Everything in Enterprise","Institutional configuration","API integration","Institutional support"]'::jsonb,
  "entitlements" = '["opportunity.discovery","opportunity.search.basic","workspace.personal","auriela.assistant","reminders.advanced","eligibility.explanations","matching.advanced","applications.insights","organisation.seats","organisation.shared_workspace","organisation.roles","organisation.pipeline","organisation.applications","organisation.reporting","organisation.review_workflow","organisation.administration.advanced","organisation.reporting.advanced","audit.export","institution.configuration","integration.api"]'::jsonb,
  "limits" = '{"savedOpportunities":1000,"activeApplications":1000,"aurielaTurnsPerMonth":5000,"organisationSeats":25}'::jsonb,
  "monthly_price_minor" = 15000000,
  "yearly_price_minor" = 150000000,
  "currency_code" = 'NGN',
  "requires_organisation" = true,
  "is_public" = true,
  "is_active" = true,
  "sort_order" = 6
WHERE "code" = 'institutional';
--> statement-breakpoint
UPDATE "subscription_plans" SET
  "name" = 'Custom',
  "description" = 'Tailored agreement.',
  "features" = '["Provider portal","Bespoke integration","Dedicated support","Negotiated allowances"]'::jsonb,
  "entitlements" = '["opportunity.discovery","opportunity.search.basic","workspace.personal","auriela.assistant","provider.portal","integration.api","support.dedicated"]'::jsonb,
  "limits" = '{"savedOpportunities":null,"activeApplications":null,"aurielaTurnsPerMonth":null,"organisationSeats":null}'::jsonb,
  "monthly_price_minor" = NULL,
  "yearly_price_minor" = NULL,
  "currency_code" = 'NGN',
  "requires_organisation" = true,
  "is_public" = true,
  "is_active" = true,
  "sort_order" = 7
WHERE "code" = 'custom';
