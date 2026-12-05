CREATE TYPE "public"."email_delivery_status" AS ENUM('sent', 'failed', 'skipped');--> statement-breakpoint

CREATE TABLE "email_deliveries" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
        "purpose" varchar(40) NOT NULL,
        "recipient_hash" char(64) NOT NULL,
        "provider" varchar(32) NOT NULL,
        "status" "email_delivery_status" NOT NULL,
        "error_code" varchar(64),
        "attempts" integer DEFAULT 0 NOT NULL,
        "provider_message_id" varchar(128),
        "created_at" timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "email_deliveries_attempts_non_negative" CHECK ("email_deliveries"."attempts" >= 0),
        CONSTRAINT "email_deliveries_failure_has_code" CHECK (("email_deliveries"."status" = 'failed' and "email_deliveries"."error_code" is not null) or "email_deliveries"."status" <> 'failed')
);
--> statement-breakpoint
CREATE INDEX "email_deliveries_created_idx" ON "email_deliveries" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "email_deliveries_purpose_status_idx" ON "email_deliveries" USING btree ("purpose","status");--> statement-breakpoint

-- A TOTP code stays valid for its window, so without a record of the last
-- accepted step the same six digits can be replayed until the window closes.
ALTER TABLE "user_mfa" ADD COLUMN "last_totp_step" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_mfa" ADD CONSTRAINT "user_mfa_last_totp_step_non_negative" CHECK ("user_mfa"."last_totp_step" >= 0);
