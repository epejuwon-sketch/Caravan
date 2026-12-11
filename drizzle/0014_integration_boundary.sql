CREATE TYPE "public"."integration_client_status" AS ENUM('active', 'suspended', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."proposed_action_status" AS ENUM('pending', 'approved', 'rejected', 'expired', 'executed', 'failed');--> statement-breakpoint
CREATE TABLE "integration_clients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"status" "integration_client_status" DEFAULT 'active' NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"organisation_id" uuid,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"last_seen_at" timestamp with time zone,
	"last_successful_request_at" timestamp with time zone,
	"suspended_at" timestamp with time zone,
	"suspended_by_user_id" uuid,
	"suspended_reason" text,
	"revoked_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"revocation_reason" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_clients_revoked_has_time" CHECK ("integration_clients"."status" <> 'revoked' or "integration_clients"."revoked_at" is not null),
	CONSTRAINT "integration_clients_suspended_has_time" CHECK ("integration_clients"."status" <> 'suspended' or "integration_clients"."suspended_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "integration_controls" (
	"id" text PRIMARY KEY DEFAULT 'platform' NOT NULL,
	"kill_switch_engaged" boolean DEFAULT false NOT NULL,
	"engaged_at" timestamp with time zone,
	"engaged_by_user_id" uuid,
	"reason" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_controls_singleton" CHECK ("integration_controls"."id" = 'platform'),
	CONSTRAINT "integration_controls_engaged_has_time" CHECK (not "integration_controls"."kill_switch_engaged" or "integration_controls"."engaged_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "integration_idempotency" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"key" text NOT NULL,
	"capability" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integration_nonces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"nonce" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "integration_proposed_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"capability" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid,
	"organisation_id" uuid,
	"payload" jsonb NOT NULL,
	"payload_hash" text NOT NULL,
	"justification" text NOT NULL,
	"status" "proposed_action_status" DEFAULT 'pending' NOT NULL,
	"request_id" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_by_user_id" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"executed_at" timestamp with time zone,
	"execution_summary" text,
	"failure_reason" text,
	CONSTRAINT "integration_proposed_actions_hash_length" CHECK (length("integration_proposed_actions"."payload_hash") = 64),
	CONSTRAINT "integration_proposed_actions_target_matches_capability" CHECK (("integration_proposed_actions"."capability" = 'opportunity.draft.create' and "integration_proposed_actions"."target_id" is null and "integration_proposed_actions"."target_type" = 'none')
        or ("integration_proposed_actions"."capability" <> 'opportunity.draft.create' and "integration_proposed_actions"."target_id" is not null)),
	CONSTRAINT "integration_proposed_actions_decided_has_actor" CHECK ("integration_proposed_actions"."status" in ('pending', 'expired') or "integration_proposed_actions"."decided_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "integration_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" uuid NOT NULL,
	"name" text NOT NULL,
	"token_prefix" text NOT NULL,
	"token_hash" text NOT NULL,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_reason" text,
	"rotated_from_token_id" uuid,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_tokens_expiry_after_creation" CHECK ("integration_tokens"."expires_at" > "integration_tokens"."created_at")
);
--> statement-breakpoint
ALTER TABLE "audit_events" ADD COLUMN "actor_integration_id" uuid;--> statement-breakpoint
ALTER TABLE "integration_clients" ADD CONSTRAINT "integration_clients_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_clients" ADD CONSTRAINT "integration_clients_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_clients" ADD CONSTRAINT "integration_clients_suspended_by_user_id_users_id_fk" FOREIGN KEY ("suspended_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_clients" ADD CONSTRAINT "integration_clients_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_clients" ADD CONSTRAINT "integration_clients_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_controls" ADD CONSTRAINT "integration_controls_engaged_by_user_id_users_id_fk" FOREIGN KEY ("engaged_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_idempotency" ADD CONSTRAINT "integration_idempotency_client_id_integration_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."integration_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_nonces" ADD CONSTRAINT "integration_nonces_client_id_integration_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."integration_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_proposed_actions" ADD CONSTRAINT "integration_proposed_actions_client_id_integration_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."integration_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_proposed_actions" ADD CONSTRAINT "integration_proposed_actions_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_proposed_actions" ADD CONSTRAINT "integration_proposed_actions_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_tokens" ADD CONSTRAINT "integration_tokens_client_id_integration_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."integration_clients"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_tokens" ADD CONSTRAINT "integration_tokens_rotated_from_token_id_integration_tokens_id_fk" FOREIGN KEY ("rotated_from_token_id") REFERENCES "public"."integration_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_tokens" ADD CONSTRAINT "integration_tokens_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "integration_clients_slug_key" ON "integration_clients" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "integration_clients_status_idx" ON "integration_clients" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_idempotency_client_key_key" ON "integration_idempotency" USING btree ("client_id","key");--> statement-breakpoint
CREATE INDEX "integration_idempotency_expiry_idx" ON "integration_idempotency" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_nonces_client_nonce_key" ON "integration_nonces" USING btree ("client_id","nonce");--> statement-breakpoint
CREATE INDEX "integration_nonces_expiry_idx" ON "integration_nonces" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_proposed_actions_idempotency_key" ON "integration_proposed_actions" USING btree ("client_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "integration_proposed_actions_status_idx" ON "integration_proposed_actions" USING btree ("status","requested_at");--> statement-breakpoint
CREATE INDEX "integration_proposed_actions_target_idx" ON "integration_proposed_actions" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_tokens_prefix_key" ON "integration_tokens" USING btree ("token_prefix");--> statement-breakpoint
CREATE UNIQUE INDEX "integration_tokens_hash_key" ON "integration_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "integration_tokens_client_idx" ON "integration_tokens" USING btree ("client_id","created_at");--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_integration_id_integration_clients_id_fk" FOREIGN KEY ("actor_integration_id") REFERENCES "public"."integration_clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_events_integration_idx" ON "audit_events" USING btree ("actor_integration_id","created_at");--> statement-breakpoint
INSERT INTO "integration_controls" ("id") VALUES ('platform') ON CONFLICT ("id") DO NOTHING;
