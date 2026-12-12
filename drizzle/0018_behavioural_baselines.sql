CREATE TYPE "public"."risk_review_outcome" AS ENUM('confirmed_violation', 'benign', 'insufficient_evidence', 'duplicate', 'needs_investigation');--> statement-breakpoint
CREATE TABLE "security_rule_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"reason" text NOT NULL,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_rule_settings_key_format" CHECK ("security_rule_settings"."key" ~ '^[a-z][a-z0-9]*([.][a-z0-9_]+)+$' and length("security_rule_settings"."key") <= 100),
	CONSTRAINT "security_rule_settings_reason_length" CHECK (length("security_rule_settings"."reason") between 10 and 500)
);
--> statement-breakpoint
ALTER TABLE "risk_findings" ADD COLUMN "review_outcome" "risk_review_outcome";--> statement-breakpoint
ALTER TABLE "security_rule_settings" ADD CONSTRAINT "security_rule_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "security_rule_settings_key_key" ON "security_rule_settings" USING btree ("key");--> statement-breakpoint
CREATE INDEX "risk_findings_outcome_idx" ON "risk_findings" USING btree ("review_outcome","created_at");--> statement-breakpoint
ALTER TABLE "risk_findings" ADD CONSTRAINT "risk_findings_outcome_consistency" CHECK ("risk_findings"."review_outcome" is null
        or ("risk_findings"."review_outcome" = 'needs_investigation' and "risk_findings"."review_status" = 'in_review')
        or ("risk_findings"."review_outcome" = 'confirmed_violation' and "risk_findings"."review_status" = 'confirmed')
        or ("risk_findings"."review_outcome" in ('benign', 'duplicate', 'insufficient_evidence')
            and "risk_findings"."review_status" = 'dismissed'));