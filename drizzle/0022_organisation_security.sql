CREATE TABLE "organisation_security_settings" (
	"organisation_id" uuid PRIMARY KEY NOT NULL,
	"contact_user_id" uuid,
	"notify_new_findings" boolean DEFAULT true NOT NULL,
	"member_detail" text DEFAULT 'summary' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_user_id" uuid,
	CONSTRAINT "organisation_security_settings_member_detail" CHECK ("organisation_security_settings"."member_detail" in ('summary', 'detailed'))
);
--> statement-breakpoint
ALTER TABLE "organisation_security_settings" ADD CONSTRAINT "organisation_security_settings_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_security_settings" ADD CONSTRAINT "organisation_security_settings_contact_user_id_users_id_fk" FOREIGN KEY ("contact_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organisation_security_settings" ADD CONSTRAINT "organisation_security_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "organisation_security_settings_contact_idx" ON "organisation_security_settings" USING btree ("contact_user_id");