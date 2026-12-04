CREATE TYPE "public"."billing_interval" AS ENUM('monthly', 'annual');--> statement-breakpoint
CREATE TYPE "public"."invoice_line_kind" AS ENUM('plan', 'seat', 'adjustment', 'credit');--> statement-breakpoint
CREATE TYPE "public"."invoice_status" AS ENUM('draft', 'issued', 'open', 'paid', 'partially_paid', 'overdue', 'void', 'refunded');--> statement-breakpoint
CREATE TYPE "public"."payment_event_status" AS ENUM('received', 'processed', 'ignored', 'failed');--> statement-breakpoint
CREATE TYPE "public"."payment_provider" AS ENUM('paystack', 'flutterwave');--> statement-breakpoint
CREATE TYPE "public"."plan_category" AS ENUM('individual', 'business', 'institution');--> statement-breakpoint
CREATE TYPE "public"."plan_status" AS ENUM('draft', 'active', 'retired');--> statement-breakpoint
CREATE TYPE "public"."price_status" AS ENUM('draft', 'pending_approval', 'approved', 'active', 'retired');--> statement-breakpoint
CREATE TYPE "public"."subscription_event_kind" AS ENUM('created', 'checkout_started', 'activated', 'renewed', 'past_due', 'suspended', 'reinstated', 'cancel_requested', 'cancel_reversed', 'cancelled', 'expired', 'plan_changed', 'complimentary_granted', 'complimentary_revoked');--> statement-breakpoint
CREATE TYPE "public"."subscription_source" AS ENUM('paid', 'complimentary', 'contract');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('pending', 'trial', 'active', 'past_due', 'suspended', 'cancelled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."usage_feature" AS ENUM('saved_opportunity', 'application', 'readiness_assessment', 'organisation_seat', 'report_export');--> statement-breakpoint
ALTER TYPE "public"."reviewer_permission" ADD VALUE 'commercial.manage';--> statement-breakpoint
CREATE TABLE "invoice_line_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"invoice_id" uuid NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"kind" "invoice_line_kind" DEFAULT 'plan' NOT NULL,
	"description" varchar(200) NOT NULL,
	"quantity" numeric(10, 3) DEFAULT '1' NOT NULL,
	"unit_amount_minor" bigint NOT NULL,
	"amount_minor" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_line_items_amount_non_negative" CHECK ("invoice_line_items"."unit_amount_minor" >= 0 and "invoice_line_items"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" varchar(40) NOT NULL,
	"owner_user_id" uuid,
	"owner_organisation_id" uuid,
	"subscription_id" uuid,
	"plan_version_id" uuid,
	"price_id" uuid,
	"currency_code" char(3) NOT NULL,
	"subtotal_minor" bigint DEFAULT 0 NOT NULL,
	"tax_minor" bigint DEFAULT 0 NOT NULL,
	"total_minor" bigint DEFAULT 0 NOT NULL,
	"status" "invoice_status" DEFAULT 'draft' NOT NULL,
	"is_tax_invoice" boolean DEFAULT false NOT NULL,
	"issued_at" timestamp with time zone,
	"due_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"provider" "payment_provider",
	"provider_reference" varchar(120),
	"notes" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_exactly_one_owner" CHECK (("invoices"."owner_user_id" is null) <> ("invoices"."owner_organisation_id" is null)),
	CONSTRAINT "invoices_total_matches_parts" CHECK ("invoices"."total_minor" = "invoices"."subtotal_minor" + "invoices"."tax_minor"),
	CONSTRAINT "invoices_amounts_non_negative" CHECK ("invoices"."subtotal_minor" >= 0 and "invoices"."tax_minor" >= 0 and "invoices"."total_minor" >= 0),
	CONSTRAINT "invoices_paid_has_timestamp" CHECK ("invoices"."status" <> 'paid' or "invoices"."paid_at" is not null),
	CONSTRAINT "invoices_never_claims_tax_invoice" CHECK ("invoices"."is_tax_invoice" = false)
);
--> statement-breakpoint
CREATE TABLE "payment_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"provider_event_id" varchar(200) NOT NULL,
	"event_type" varchar(120) NOT NULL,
	"status" "payment_event_status" DEFAULT 'received' NOT NULL,
	"signature_valid" boolean DEFAULT false NOT NULL,
	"payload_sha256" char(64) NOT NULL,
	"amount_minor" bigint,
	"currency_code" char(3),
	"subscription_id" uuid,
	"invoice_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone,
	"error" varchar(500),
	CONSTRAINT "payment_events_currency_upper" CHECK ("payment_events"."currency_code" is null or "payment_events"."currency_code" = upper("payment_events"."currency_code")),
	CONSTRAINT "payment_events_amount_non_negative" CHECK ("payment_events"."amount_minor" is null or "payment_events"."amount_minor" >= 0)
);
--> statement-breakpoint
CREATE TABLE "plan_entitlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_version_id" uuid NOT NULL,
	"feature_key" varchar(64) NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"limit_value" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_entitlements_limit_non_negative" CHECK ("plan_entitlements"."limit_value" is null or "plan_entitlements"."limit_value" >= 0),
	CONSTRAINT "plan_entitlements_disabled_has_no_limit" CHECK ("plan_entitlements"."enabled" or "plan_entitlements"."limit_value" is null)
);
--> statement-breakpoint
CREATE TABLE "plan_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_version_id" uuid NOT NULL,
	"currency_code" char(3) NOT NULL,
	"interval" "billing_interval" NOT NULL,
	"amount_minor" bigint NOT NULL,
	"status" "price_status" DEFAULT 'draft' NOT NULL,
	"market_code" varchar(16) DEFAULT 'NG' NOT NULL,
	"is_contract" boolean DEFAULT false NOT NULL,
	"effective_from" timestamp with time zone,
	"notes" text,
	"submitted_by_user_id" uuid,
	"submitted_at" timestamp with time zone,
	"approved_by_user_id" uuid,
	"approved_at" timestamp with time zone,
	"approval_note" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_prices_amount_non_negative" CHECK ("plan_prices"."amount_minor" >= 0),
	CONSTRAINT "plan_prices_currency_upper" CHECK ("plan_prices"."currency_code" = upper("plan_prices"."currency_code")),
	CONSTRAINT "plan_prices_approval_consistent" CHECK (("plan_prices"."status" in ('approved', 'active') and "plan_prices"."approved_by_user_id" is not null and "plan_prices"."approved_at" is not null)
          or ("plan_prices"."status" not in ('approved', 'active') and "plan_prices"."approved_at" is null))
);
--> statement-breakpoint
CREATE TABLE "plan_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"name" varchar(80) NOT NULL,
	"public_description" text NOT NULL,
	"internal_description" text NOT NULL,
	"status" "plan_status" DEFAULT 'draft' NOT NULL,
	"seats_included" integer DEFAULT 1 NOT NULL,
	"trial_days" integer,
	"effective_from" timestamp with time zone,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_versions_version_positive" CHECK ("plan_versions"."version" >= 1),
	CONSTRAINT "plan_versions_seats_positive" CHECK ("plan_versions"."seats_included" >= 1),
	CONSTRAINT "plan_versions_trial_days_valid" CHECK ("plan_versions"."trial_days" is null or "plan_versions"."trial_days" between 1 and 90)
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(60) NOT NULL,
	"category" "plan_category" NOT NULL,
	"status" "plan_status" DEFAULT 'draft' NOT NULL,
	"tier_rank" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_slug_format" CHECK ("plans"."slug" ~ '^[a-z0-9][a-z0-9-]*$'),
	CONSTRAINT "plans_tier_rank_positive" CHECK ("plans"."tier_rank" >= 0)
);
--> statement-breakpoint
CREATE TABLE "subscription_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subscription_id" uuid NOT NULL,
	"kind" "subscription_event_kind" NOT NULL,
	"from_status" "subscription_status",
	"to_status" "subscription_status",
	"actor_type" varchar(20) DEFAULT 'user' NOT NULL,
	"actor_user_id" uuid,
	"reason" text,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_events_actor_type_valid" CHECK ("subscription_events"."actor_type" in ('user', 'system'))
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid,
	"owner_organisation_id" uuid,
	"plan_id" uuid NOT NULL,
	"plan_version_id" uuid NOT NULL,
	"price_id" uuid,
	"status" "subscription_status" DEFAULT 'pending' NOT NULL,
	"source" "subscription_source" DEFAULT 'paid' NOT NULL,
	"interval" "billing_interval" NOT NULL,
	"currency_code" char(3) NOT NULL,
	"started_at" timestamp with time zone,
	"current_period_start" timestamp with time zone,
	"current_period_end" timestamp with time zone,
	"trial_ends_at" timestamp with time zone,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"cancelled_at" timestamp with time zone,
	"suspended_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"provider" "payment_provider",
	"provider_reference" varchar(120),
	"granted_by_user_id" uuid,
	"grant_reason" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_exactly_one_owner" CHECK (("subscriptions"."owner_user_id" is null) <> ("subscriptions"."owner_organisation_id" is null)),
	CONSTRAINT "subscriptions_complimentary_has_reason" CHECK ("subscriptions"."source" <> 'complimentary' or ("subscriptions"."granted_by_user_id" is not null and "subscriptions"."grant_reason" is not null)),
	CONSTRAINT "subscriptions_paid_has_provider_reference" CHECK ("subscriptions"."status" <> 'active' or "subscriptions"."source" <> 'paid' or "subscriptions"."provider_reference" is not null),
	CONSTRAINT "subscriptions_cancelled_has_timestamp" CHECK ("subscriptions"."status" <> 'cancelled' or "subscriptions"."cancelled_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "usage_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid,
	"owner_organisation_id" uuid,
	"actor_user_id" uuid,
	"feature" "usage_feature" NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"resource_type" varchar(60),
	"resource_id" uuid,
	"idempotency_key" varchar(200) NOT NULL,
	"subscription_id" uuid,
	"plan_version_id" uuid,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_events_exactly_one_owner" CHECK (("usage_events"."owner_user_id" is null) <> ("usage_events"."owner_organisation_id" is null)),
	CONSTRAINT "usage_events_quantity_positive" CHECK ("usage_events"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "invoice_line_items" ADD CONSTRAINT "invoice_line_items_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_owner_organisation_id_organisations_id_fk" FOREIGN KEY ("owner_organisation_id") REFERENCES "public"."organisations"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_plan_version_id_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."plan_versions"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_price_id_plan_prices_id_fk" FOREIGN KEY ("price_id") REFERENCES "public"."plan_prices"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "payment_events" ADD CONSTRAINT "payment_events_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "plan_entitlements" ADD CONSTRAINT "plan_entitlements_plan_version_id_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."plan_versions"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_plan_version_id_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."plan_versions"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "plan_versions" ADD CONSTRAINT "plan_versions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "plan_versions" ADD CONSTRAINT "plan_versions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_owner_organisation_id_organisations_id_fk" FOREIGN KEY ("owner_organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_plan_version_id_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."plan_versions"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_price_id_plan_prices_id_fk" FOREIGN KEY ("price_id") REFERENCES "public"."plan_prices"("id") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_currency_code_currencies_code_fk" FOREIGN KEY ("currency_code") REFERENCES "public"."currencies"("code") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_owner_organisation_id_organisations_id_fk" FOREIGN KEY ("owner_organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_subscription_id_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."subscriptions"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_plan_version_id_plan_versions_id_fk" FOREIGN KEY ("plan_version_id") REFERENCES "public"."plan_versions"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "invoice_line_items_invoice_idx" ON "invoice_line_items" USING btree ("invoice_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_reference_unique_idx" ON "invoices" USING btree ("reference");--> statement-breakpoint
CREATE UNIQUE INDEX "payment_events_provider_event_unique_idx" ON "payment_events" USING btree ("provider","provider_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_entitlements_version_feature_unique_idx" ON "plan_entitlements" USING btree ("plan_version_id","feature_key");--> statement-breakpoint
CREATE INDEX "plan_prices_version_idx" ON "plan_prices" USING btree ("plan_version_id","interval","market_code");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_prices_one_active_idx" ON "plan_prices" USING btree ("plan_version_id","currency_code","interval","market_code") WHERE "plan_prices"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "plan_versions_plan_version_unique_idx" ON "plan_versions" USING btree ("plan_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "plans_slug_unique_idx" ON "plans" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "subscription_events_subscription_idx" ON "subscription_events" USING btree ("subscription_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_one_live_per_user_idx" ON "subscriptions" USING btree ("owner_user_id") WHERE "subscriptions"."owner_user_id" is not null and "subscriptions"."status" not in ('cancelled', 'expired');--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_one_live_per_organisation_idx" ON "subscriptions" USING btree ("owner_organisation_id") WHERE "subscriptions"."owner_organisation_id" is not null and "subscriptions"."status" not in ('cancelled', 'expired');--> statement-breakpoint
CREATE UNIQUE INDEX "usage_events_idempotency_unique_idx" ON "usage_events" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "usage_events_owner_feature_idx" ON "usage_events" USING btree ("owner_user_id","owner_organisation_id","feature");--> statement-breakpoint
CREATE TRIGGER "plans_set_updated_at" BEFORE UPDATE ON "plans" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "plan_versions_set_updated_at" BEFORE UPDATE ON "plan_versions" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "plan_prices_set_updated_at" BEFORE UPDATE ON "plan_prices" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "subscriptions_set_updated_at" BEFORE UPDATE ON "subscriptions" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "invoices_set_updated_at" BEFORE UPDATE ON "invoices" FOR EACH ROW EXECUTE FUNCTION "caravan_set_updated_at"();--> statement-breakpoint
CREATE TRIGGER "subscription_events_append_only" BEFORE UPDATE OR DELETE ON "subscription_events" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();--> statement-breakpoint
CREATE TRIGGER "usage_events_append_only" BEFORE UPDATE OR DELETE ON "usage_events" FOR EACH ROW EXECUTE FUNCTION "caravan_reject_mutation"();
