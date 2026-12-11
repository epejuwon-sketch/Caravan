CREATE TYPE "public"."sales_enquiry_event_kind" AS ENUM('created', 'assigned', 'unassigned', 'status_changed', 'note_added');--> statement-breakpoint
ALTER TYPE "public"."sales_enquiry_status" ADD VALUE 'reviewing' BEFORE 'contacted';--> statement-breakpoint
ALTER TYPE "public"."sales_enquiry_status" ADD VALUE 'converted' BEFORE 'closed';--> statement-breakpoint
ALTER TYPE "public"."sales_enquiry_status" ADD VALUE 'declined' BEFORE 'closed';--> statement-breakpoint
CREATE TABLE "sales_enquiry_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"kind" "sales_enquiry_event_kind" NOT NULL,
	"actor_user_id" uuid,
	"from_status" "sales_enquiry_status",
	"to_status" "sales_enquiry_status",
	"note_id" uuid,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_enquiry_events_status_pair" CHECK (("sales_enquiry_events"."kind" <> 'status_changed') or ("sales_enquiry_events"."from_status" is not null and "sales_enquiry_events"."to_status" is not null))
);
--> statement-breakpoint
CREATE TABLE "sales_enquiry_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"enquiry_id" uuid NOT NULL,
	"author_user_id" uuid,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_enquiry_notes_body_present" CHECK (length("sales_enquiry_notes"."body") between 1 and 4000)
);
--> statement-breakpoint
CREATE TABLE "usage_period_archives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subject_type" "usage_subject" NOT NULL,
	"subject_id" uuid NOT NULL,
	"metric" "usage_metric" NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"used_final" integer NOT NULL,
	"events_total" integer NOT NULL,
	"event_quantity" integer NOT NULL,
	"reconciled" boolean NOT NULL,
	"closed_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_period_archives_used_non_negative" CHECK ("usage_period_archives"."used_final" >= 0),
	CONSTRAINT "usage_period_archives_period_order" CHECK ("usage_period_archives"."period_end" > "usage_period_archives"."period_start")
);
--> statement-breakpoint
ALTER TABLE "sales_enquiries" ADD COLUMN "assigned_to_user_id" uuid;--> statement-breakpoint
ALTER TABLE "sales_enquiry_events" ADD CONSTRAINT "sales_enquiry_events_enquiry_id_sales_enquiries_id_fk" FOREIGN KEY ("enquiry_id") REFERENCES "public"."sales_enquiries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_enquiry_events" ADD CONSTRAINT "sales_enquiry_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_enquiry_events" ADD CONSTRAINT "sales_enquiry_events_note_id_sales_enquiry_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."sales_enquiry_notes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_enquiry_notes" ADD CONSTRAINT "sales_enquiry_notes_enquiry_id_sales_enquiries_id_fk" FOREIGN KEY ("enquiry_id") REFERENCES "public"."sales_enquiries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_enquiry_notes" ADD CONSTRAINT "sales_enquiry_notes_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_enquiry_events_enquiry_idx" ON "sales_enquiry_events" USING btree ("enquiry_id","created_at");--> statement-breakpoint
CREATE INDEX "sales_enquiry_notes_enquiry_idx" ON "sales_enquiry_notes" USING btree ("enquiry_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_period_archives_key" ON "usage_period_archives" USING btree ("subject_type","subject_id","metric","period_start");--> statement-breakpoint
CREATE INDEX "usage_period_archives_subject_idx" ON "usage_period_archives" USING btree ("subject_type","subject_id","period_start");--> statement-breakpoint
ALTER TABLE "sales_enquiries" ADD CONSTRAINT "sales_enquiries_assigned_to_user_id_users_id_fk" FOREIGN KEY ("assigned_to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_sales_enquiry_key" ON "notifications" USING btree ("user_id","entity_id") WHERE "notifications"."type" = 'sales.enquiry_received';--> statement-breakpoint
CREATE INDEX "sales_enquiries_assignee_idx" ON "sales_enquiries" USING btree ("assigned_to_user_id","status");