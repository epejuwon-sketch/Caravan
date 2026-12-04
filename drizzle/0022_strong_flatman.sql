CREATE TYPE "public"."audit_result" AS ENUM('success', 'failure');--> statement-breakpoint
CREATE TYPE "public"."integration_category" AS ENUM('identity', 'funding_source', 'payments', 'communications', 'infrastructure', 'productivity');--> statement-breakpoint
CREATE TYPE "public"."integration_status" AS ENUM('NOT_CONFIGURED', 'CONFIGURED', 'PENDING_VERIFICATION', 'CONNECTED', 'DEGRADED', 'DISCONNECTED', 'DISABLED', 'BLOCKED');--> statement-breakpoint
CREATE TYPE "public"."readiness_claim_decision" AS ENUM('approved', 'rejected', 'clarification_requested');--> statement-breakpoint
CREATE TABLE "integration_records" (
	"provider" varchar(60) PRIMARY KEY NOT NULL,
	"category" "integration_category" NOT NULL,
	"status" "integration_status" DEFAULT 'NOT_CONFIGURED' NOT NULL,
	"configuration" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"configured_at" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"last_error_category" varchar(60),
	"verified_by_user_id" uuid,
	"production_approved_at" timestamp with time zone,
	"production_approved_by_user_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_records_configuration_size" CHECK (pg_column_size("integration_records"."configuration") <= 4096),
	CONSTRAINT "integration_records_configuration_is_object" CHECK (jsonb_typeof("integration_records"."configuration") = 'object'),
	CONSTRAINT "integration_records_connected_requires_success" CHECK ("integration_records"."status" not in ('CONNECTED', 'DEGRADED') or "integration_records"."last_success_at" is not null),
	CONSTRAINT "integration_records_error_not_blank" CHECK ("integration_records"."last_error_category" is null or length(btrim("integration_records"."last_error_category")) > 0),
	CONSTRAINT "integration_records_production_approval_complete" CHECK (("integration_records"."production_approved_at" is null) = ("integration_records"."production_approved_by_user_id" is null))
);
--> statement-breakpoint
CREATE TABLE "organisation_invitations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"email" varchar(320) NOT NULL,
	"role" "membership_role" NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"invited_by_user_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organisation_invitations_token_hash_hex" CHECK ("organisation_invitations"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "organisation_invitations_email_shape" CHECK ("organisation_invitations"."email" ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
	CONSTRAINT "organisation_invitations_role_not_owner" CHECK ("organisation_invitations"."role" <> 'owner'),
	CONSTRAINT "organisation_invitations_expiry_after_creation" CHECK ("organisation_invitations"."expires_at" > "organisation_invitations"."created_at"),
	CONSTRAINT "organisation_invitations_settled_once" CHECK (not ("organisation_invitations"."accepted_at" is not null and "organisation_invitations"."revoked_at" is not null)),
	CONSTRAINT "organisation_invitations_acceptance_complete" CHECK (("organisation_invitations"."accepted_at" is null) = ("organisation_invitations"."accepted_by_user_id" is null))
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "organisation_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "result" "audit_result" DEFAULT 'success' NOT NULL;--> statement-breakpoint
ALTER TABLE "readiness_requirement_claims" ADD COLUMN "decision" "readiness_claim_decision";--> statement-breakpoint
ALTER TABLE "readiness_requirement_claims" ADD COLUMN "decided_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "readiness_requirement_claims" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "readiness_requirement_claims" ADD COLUMN "decision_note" text;--> statement-breakpoint
ALTER TABLE "integration_records" ADD CONSTRAINT "integration_records_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "integration_records" ADD CONSTRAINT "integration_records_production_approved_by_user_id_users_id_fk" FOREIGN KEY ("production_approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisation_invitations" ADD CONSTRAINT "organisation_invitations_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisation_invitations" ADD CONSTRAINT "organisation_invitations_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "organisation_invitations" ADD CONSTRAINT "organisation_invitations_accepted_by_user_id_users_id_fk" FOREIGN KEY ("accepted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "integration_records_status_idx" ON "integration_records" USING btree ("status","category");--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_invitations_token_hash_unique_idx" ON "organisation_invitations" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "organisation_invitations_pending_email_unique_idx" ON "organisation_invitations" USING btree ("organisation_id",lower("email")) WHERE "organisation_invitations"."accepted_at" is null and "organisation_invitations"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "organisation_invitations_email_idx" ON "organisation_invitations" USING btree (lower("email"));--> statement-breakpoint
CREATE INDEX "organisation_invitations_org_idx" ON "organisation_invitations" USING btree ("organisation_id","created_at");--> statement-breakpoint
ALTER TABLE "readiness_requirement_claims" ADD CONSTRAINT "readiness_requirement_claims_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "audit_events_organisation_idx" ON "audit_events" USING btree ("organisation_id","created_at");--> statement-breakpoint
CREATE INDEX "readiness_requirement_claims_decision_idx" ON "readiness_requirement_claims" USING btree ("decision","decided_at");--> statement-breakpoint
ALTER TABLE "readiness_requirement_claims" ADD CONSTRAINT "readiness_requirement_claims_decision_complete" CHECK (("readiness_requirement_claims"."decision" is null) = ("readiness_requirement_claims"."decided_at" is null) and ("readiness_requirement_claims"."decision" is null) = ("readiness_requirement_claims"."decided_by_user_id" is null));--> statement-breakpoint
ALTER TABLE "readiness_requirement_claims" ADD CONSTRAINT "readiness_requirement_claims_decision_note" CHECK ("readiness_requirement_claims"."decision_note" is null or length(btrim("readiness_requirement_claims"."decision_note")) > 0);