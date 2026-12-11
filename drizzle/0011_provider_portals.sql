CREATE TYPE "public"."partner_grant_scope" AS ENUM('opportunity', 'application');--> statement-breakpoint
CREATE TYPE "public"."provider_decision" AS ENUM('received', 'under_review', 'information_requested', 'shortlisted', 'awarded', 'rejected', 'withdrawn');--> statement-breakpoint
CREATE TYPE "public"."provider_message_kind" AS ENUM('message', 'info_request', 'response');--> statement-breakpoint
CREATE TYPE "public"."provider_message_visibility" AS ENUM('internal', 'shared');--> statement-breakpoint
CREATE TYPE "public"."provider_verification_action" AS ENUM('submitted', 'approved', 'rejected', 'suspended', 'reinstated', 'revoked', 'expired');--> statement-breakpoint
CREATE TYPE "public"."provider_verification_status" AS ENUM('unverified', 'pending_review', 'verified', 'rejected', 'suspended', 'expired');--> statement-breakpoint
CREATE TABLE "partner_access_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"grantor_organisation_id" uuid NOT NULL,
	"grantee_organisation_id" uuid NOT NULL,
	"scope" "partner_grant_scope" NOT NULL,
	"opportunity_id" uuid,
	"application_id" uuid,
	"granted_by_user_id" uuid,
	"note" text,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partner_access_grants_target_matches_scope" CHECK (("partner_access_grants"."scope"::text = 'opportunity' and "partner_access_grants"."opportunity_id" is not null and "partner_access_grants"."application_id" is null)
          or ("partner_access_grants"."scope"::text = 'application' and "partner_access_grants"."application_id" is not null and "partner_access_grants"."opportunity_id" is null)),
	CONSTRAINT "partner_access_grants_distinct_parties" CHECK ("partner_access_grants"."grantor_organisation_id" <> "partner_access_grants"."grantee_organisation_id"),
	CONSTRAINT "partner_access_grants_note_length" CHECK ("partner_access_grants"."note" is null or length("partner_access_grants"."note") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "provider_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organisation_id" uuid NOT NULL,
	"provider_id" uuid NOT NULL,
	"status" "provider_verification_status" DEFAULT 'unverified' NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_at" timestamp with time zone,
	"verified_at" timestamp with time zone,
	"verified_by_user_id" uuid,
	"last_verified_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"evidence_reference" text,
	"review_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_accounts_evidence_length" CHECK ("provider_accounts"."evidence_reference" is null or length("provider_accounts"."evidence_reference") <= 2000),
	CONSTRAINT "provider_accounts_review_note_length" CHECK ("provider_accounts"."review_note" is null or length("provider_accounts"."review_note") <= 2000),
	CONSTRAINT "provider_accounts_verified_has_actor" CHECK ("provider_accounts"."status"::text <> 'verified' or ("provider_accounts"."verified_at" is not null and "provider_accounts"."verified_by_user_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "provider_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"provider_account_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"decided_by_user_id" uuid,
	"decision" "provider_decision" NOT NULL,
	"explanation" text,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_decisions_explanation_length" CHECK ("provider_decisions"."explanation" is null or length("provider_decisions"."explanation") <= 4000)
);
--> statement-breakpoint
CREATE TABLE "provider_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"provider_account_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"author_user_id" uuid,
	"kind" "provider_message_kind" DEFAULT 'message' NOT NULL,
	"visibility" "provider_message_visibility" DEFAULT 'shared' NOT NULL,
	"body" text NOT NULL,
	"parent_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_messages_body_length" CHECK (length("provider_messages"."body") between 1 and 4000),
	CONSTRAINT "provider_messages_request_is_shared" CHECK ("provider_messages"."kind"::text <> 'info_request' or "provider_messages"."visibility"::text = 'shared'),
	CONSTRAINT "provider_messages_response_has_parent" CHECK ("provider_messages"."kind"::text <> 'response' or "provider_messages"."parent_id" is not null)
);
--> statement-breakpoint
CREATE TABLE "provider_reviewers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"provider_account_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"assigned_by_user_id" uuid,
	"note" text,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed_at" timestamp with time zone,
	CONSTRAINT "provider_reviewers_note_length" CHECK ("provider_reviewers"."note" is null or length("provider_reviewers"."note") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "provider_verification_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_account_id" uuid NOT NULL,
	"organisation_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"action" "provider_verification_action" NOT NULL,
	"status_from" "provider_verification_status",
	"status_to" "provider_verification_status" NOT NULL,
	"note" text,
	"evidence_reference" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_verification_events_note_length" CHECK ("provider_verification_events"."note" is null or length("provider_verification_events"."note") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "opportunities" ADD COLUMN "owner_organisation_id" uuid;--> statement-breakpoint
ALTER TABLE "partner_access_grants" ADD CONSTRAINT "partner_access_grants_grantor_organisation_id_organisations_id_fk" FOREIGN KEY ("grantor_organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_access_grants" ADD CONSTRAINT "partner_access_grants_grantee_organisation_id_organisations_id_fk" FOREIGN KEY ("grantee_organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_access_grants" ADD CONSTRAINT "partner_access_grants_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_access_grants" ADD CONSTRAINT "partner_access_grants_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partner_access_grants" ADD CONSTRAINT "partner_access_grants_granted_by_user_id_users_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_accounts" ADD CONSTRAINT "provider_accounts_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_accounts" ADD CONSTRAINT "provider_accounts_provider_id_funding_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."funding_providers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_accounts" ADD CONSTRAINT "provider_accounts_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_decisions" ADD CONSTRAINT "provider_decisions_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_decisions" ADD CONSTRAINT "provider_decisions_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_decisions" ADD CONSTRAINT "provider_decisions_provider_account_id_provider_accounts_id_fk" FOREIGN KEY ("provider_account_id") REFERENCES "public"."provider_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_decisions" ADD CONSTRAINT "provider_decisions_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_decisions" ADD CONSTRAINT "provider_decisions_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_messages" ADD CONSTRAINT "provider_messages_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_messages" ADD CONSTRAINT "provider_messages_provider_account_id_provider_accounts_id_fk" FOREIGN KEY ("provider_account_id") REFERENCES "public"."provider_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_messages" ADD CONSTRAINT "provider_messages_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_messages" ADD CONSTRAINT "provider_messages_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_messages" ADD CONSTRAINT "provider_messages_parent_id_provider_messages_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."provider_messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_reviewers" ADD CONSTRAINT "provider_reviewers_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_reviewers" ADD CONSTRAINT "provider_reviewers_provider_account_id_provider_accounts_id_fk" FOREIGN KEY ("provider_account_id") REFERENCES "public"."provider_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_reviewers" ADD CONSTRAINT "provider_reviewers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_reviewers" ADD CONSTRAINT "provider_reviewers_assigned_by_user_id_users_id_fk" FOREIGN KEY ("assigned_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_verification_events" ADD CONSTRAINT "provider_verification_events_provider_account_id_provider_accounts_id_fk" FOREIGN KEY ("provider_account_id") REFERENCES "public"."provider_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_verification_events" ADD CONSTRAINT "provider_verification_events_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_verification_events" ADD CONSTRAINT "provider_verification_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "partner_access_grants_grantee_idx" ON "partner_access_grants" USING btree ("grantee_organisation_id","scope");--> statement-breakpoint
CREATE INDEX "partner_access_grants_grantor_idx" ON "partner_access_grants" USING btree ("grantor_organisation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_accounts_organisation_key" ON "provider_accounts" USING btree ("organisation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_accounts_provider_key" ON "provider_accounts" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "provider_accounts_status_idx" ON "provider_accounts" USING btree ("status");--> statement-breakpoint
CREATE INDEX "provider_decisions_application_idx" ON "provider_decisions" USING btree ("application_id","created_at");--> statement-breakpoint
CREATE INDEX "provider_messages_application_idx" ON "provider_messages" USING btree ("application_id","created_at");--> statement-breakpoint
CREATE INDEX "provider_reviewers_application_idx" ON "provider_reviewers" USING btree ("application_id","removed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_reviewers_active_key" ON "provider_reviewers" USING btree ("application_id","user_id") WHERE "provider_reviewers"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "provider_verification_events_account_idx" ON "provider_verification_events" USING btree ("provider_account_id","created_at");--> statement-breakpoint
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_owner_organisation_id_organisations_id_fk" FOREIGN KEY ("owner_organisation_id") REFERENCES "public"."organisations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "opportunities_owner_idx" ON "opportunities" USING btree ("owner_organisation_id","publication_status");