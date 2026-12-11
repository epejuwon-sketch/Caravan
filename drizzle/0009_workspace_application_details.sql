CREATE TABLE "application_checklist_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"source" "checklist_source" NOT NULL,
	"requirement_id" uuid,
	"kind" "eligibility_kind",
	"source_fingerprint" text,
	"title" text NOT NULL,
	"detail" text,
	"is_mandatory" boolean DEFAULT false NOT NULL,
	"is_done" boolean DEFAULT false NOT NULL,
	"done_at" timestamp with time zone,
	"response" text,
	"response_updated_at" timestamp with time zone,
	"ai_draft" text,
	"ai_draft_created_at" timestamp with time zone,
	"ai_draft_conversation_id" uuid,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "application_checklist_requirement_source" CHECK ("application_checklist_items"."source" <> 'opportunity_requirement' or "application_checklist_items"."requirement_id" is not null),
	CONSTRAINT "application_checklist_title_length" CHECK (length("application_checklist_items"."title") between 1 and 400)
);--> statement-breakpoint
ALTER TABLE "applications" DROP CONSTRAINT "applications_submitted_requires_timestamp";--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "status_changed_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "category" "document_category" DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "supersedes_id" uuid;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "application_checklist_items" ADD CONSTRAINT "application_checklist_items_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_checklist_items" ADD CONSTRAINT "application_checklist_items_requirement_id_eligibility_requirements_id_fk" FOREIGN KEY ("requirement_id") REFERENCES "public"."eligibility_requirements"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "application_checklist_items" ADD CONSTRAINT "application_checklist_items_ai_draft_conversation_id_auriela_conversations_id_fk" FOREIGN KEY ("ai_draft_conversation_id") REFERENCES "public"."auriela_conversations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_checklist_application_idx" ON "application_checklist_items" USING btree ("application_id","sort_order");--> statement-breakpoint
CREATE INDEX "application_checklist_requirement_idx" ON "application_checklist_items" USING btree ("requirement_id");--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_supersedes_id_documents_id_fk" FOREIGN KEY ("supersedes_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "applications_personal_active_key" ON "applications" USING btree ("opportunity_id","applicant_user_id") WHERE "applications"."organisation_id" is null and "applications"."deleted_at" is null and "applications"."archived_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "applications_organisation_active_key" ON "applications" USING btree ("opportunity_id","organisation_id") WHERE "applications"."organisation_id" is not null and "applications"."deleted_at" is null and "applications"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "documents_organisation_idx" ON "documents" USING btree ("organisation_id");--> statement-breakpoint
CREATE INDEX "documents_supersedes_idx" ON "documents" USING btree ("supersedes_id");--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_archived_requires_timestamp" CHECK ("applications"."status"::text <> 'archived' or "applications"."archived_at" is not null);--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_submitted_requires_timestamp" CHECK ("applications"."status"::text in ('draft', 'preparing', 'ready_for_review', 'withdrawn', 'archived') or "applications"."submitted_at" is not null);--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_version_positive" CHECK ("documents"."version" > 0);--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_description_length" CHECK ("documents"."description" is null or length("documents"."description") <= 600);
