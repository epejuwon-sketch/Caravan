CREATE TYPE "public"."security_delivery_state" AS ENUM('queued', 'claimed', 'submitted', 'accepted', 'delivered', 'failed', 'dead', 'skipped', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."security_notification_channel" AS ENUM('in_app', 'email', 'sms', 'push', 'pager');--> statement-breakpoint
CREATE TYPE "public"."security_receipt_outcome" AS ENUM('delivered', 'bounced', 'failed', 'unknown');--> statement-breakpoint
CREATE TABLE "security_channels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" "security_notification_channel" NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"provider" text,
	"sender_identity" text,
	"reason" text NOT NULL,
	"last_verified_at" timestamp with time zone,
	"last_verification_error" text,
	"last_delivery_at" timestamp with time zone,
	"last_delivery_error" text,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_channels_provider_format" CHECK ("security_channels"."provider" is null or "security_channels"."provider" ~ '^[a-z][a-z0-9_]{1,40}$'),
	CONSTRAINT "security_channels_sender_length" CHECK ("security_channels"."sender_identity" is null or length("security_channels"."sender_identity") <= 200),
	CONSTRAINT "security_channels_reason_length" CHECK (length("security_channels"."reason") between 10 and 500)
);
--> statement-breakpoint
CREATE TABLE "security_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"alert_id" uuid,
	"channel" "security_notification_channel" NOT NULL,
	"generation" smallint DEFAULT 1 NOT NULL,
	"recipient_user_id" uuid,
	"destination" text NOT NULL,
	"state" "security_delivery_state" DEFAULT 'queued' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"idempotency_key" text NOT NULL,
	"provider" text,
	"provider_message_id" text,
	"last_error" text,
	"outcome_note" text,
	"submitted_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"dead_at" timestamp with time zone,
	"test_destination" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_deliveries_alert_required" CHECK ("security_deliveries"."alert_id" is not null or "security_deliveries"."test_destination" = true),
	CONSTRAINT "security_deliveries_generation_bounds" CHECK ("security_deliveries"."generation" between 1 and 10),
	CONSTRAINT "security_deliveries_attempt_bounds" CHECK ("security_deliveries"."attempts" between 0 and 20),
	CONSTRAINT "security_deliveries_destination_length" CHECK (length("security_deliveries"."destination") between 3 and 320),
	CONSTRAINT "security_deliveries_idempotency_length" CHECK (length("security_deliveries"."idempotency_key") between 8 and 200)
);
--> statement-breakpoint
CREATE TABLE "security_delivery_receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" "security_notification_channel" NOT NULL,
	"provider" text NOT NULL,
	"provider_event_id" text NOT NULL,
	"delivery_id" uuid,
	"outcome" "security_receipt_outcome" NOT NULL,
	"raw_status" text NOT NULL,
	"payload_digest" text NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_delivery_receipts_status_length" CHECK (length("security_delivery_receipts"."raw_status") between 1 and 200),
	CONSTRAINT "security_delivery_receipts_digest_length" CHECK (length("security_delivery_receipts"."payload_digest") = 64)
);
--> statement-breakpoint
CREATE TABLE "security_destinations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"channel" "security_notification_channel" NOT NULL,
	"destination" text NOT NULL,
	"verified_at" timestamp with time zone,
	"code_hash" text,
	"code_expires_at" timestamp with time zone,
	"code_attempts" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_destinations_channel_supported" CHECK ("security_destinations"."channel" in ('email', 'sms', 'pager')),
	CONSTRAINT "security_destinations_value_length" CHECK (length("security_destinations"."destination") between 3 and 320),
	CONSTRAINT "security_destinations_code_attempts_bounds" CHECK ("security_destinations"."code_attempts" between 0 and 10)
);
--> statement-breakpoint
CREATE TABLE "security_on_call_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"channel" "security_notification_channel" NOT NULL,
	"position" smallint NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_on_call_entries_position_bounds" CHECK ("security_on_call_entries"."position" between 1 and 20),
	CONSTRAINT "security_on_call_entries_channel_supported" CHECK ("security_on_call_entries"."channel" in ('in_app', 'email', 'sms', 'pager'))
);
--> statement-breakpoint
ALTER TABLE "security_channels" ADD CONSTRAINT "security_channels_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_deliveries" ADD CONSTRAINT "security_deliveries_alert_id_security_alerts_id_fk" FOREIGN KEY ("alert_id") REFERENCES "public"."security_alerts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_deliveries" ADD CONSTRAINT "security_deliveries_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_delivery_receipts" ADD CONSTRAINT "security_delivery_receipts_delivery_id_security_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "public"."security_deliveries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_destinations" ADD CONSTRAINT "security_destinations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_on_call_entries" ADD CONSTRAINT "security_on_call_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "security_on_call_entries" ADD CONSTRAINT "security_on_call_entries_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "security_channels_channel_key" ON "security_channels" USING btree ("channel");--> statement-breakpoint
CREATE UNIQUE INDEX "security_deliveries_idempotency_key" ON "security_deliveries" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "security_deliveries_state_idx" ON "security_deliveries" USING btree ("state","next_attempt_at");--> statement-breakpoint
CREATE INDEX "security_deliveries_alert_idx" ON "security_deliveries" USING btree ("alert_id","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "security_delivery_receipts_event_key" ON "security_delivery_receipts" USING btree ("channel","provider_event_id");--> statement-breakpoint
CREATE INDEX "security_delivery_receipts_delivery_idx" ON "security_delivery_receipts" USING btree ("delivery_id");--> statement-breakpoint
CREATE UNIQUE INDEX "security_destinations_user_channel_key" ON "security_destinations" USING btree ("user_id","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "security_on_call_entries_user_channel_key" ON "security_on_call_entries" USING btree ("user_id","channel");--> statement-breakpoint
CREATE INDEX "security_on_call_entries_order_idx" ON "security_on_call_entries" USING btree ("position","channel");