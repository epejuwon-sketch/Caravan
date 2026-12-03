CREATE TABLE "schema_metadata" (
	"key" varchar(64) PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schema_metadata_key_format" CHECK ("schema_metadata"."key" ~ '^[a-z0-9_.]+$'),
	CONSTRAINT "schema_metadata_value_not_blank" CHECK (length(btrim("schema_metadata"."value")) > 0)
);
--> statement-breakpoint
CREATE TABLE "schema_metadata_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" varchar(64) NOT NULL,
	"previous_value" text,
	"new_value" text NOT NULL,
	"changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"changed_by" varchar(128) DEFAULT 'system' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "schema_metadata_history" ADD CONSTRAINT "schema_metadata_history_key_schema_metadata_key_fk" FOREIGN KEY ("key") REFERENCES "public"."schema_metadata"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "schema_metadata_history_key_changed_at_idx" ON "schema_metadata_history" USING btree ("key","changed_at");