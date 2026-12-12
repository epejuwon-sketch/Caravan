CREATE TYPE "public"."auriela_message_role" AS ENUM('user', 'assistant');--> statement-breakpoint
CREATE TABLE "auriela_conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"organisation_id" uuid,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auriela_conversations_title_length" CHECK (length("auriela_conversations"."title") between 1 and 160)
);
--> statement-breakpoint
CREATE TABLE "auriela_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"role" "auriela_message_role" NOT NULL,
	"content" text NOT NULL,
	"answer" jsonb,
	"provider" text,
	"model" text,
	"latency_ms" integer,
	"usage" jsonb,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auriela_messages_content_length" CHECK (length("auriela_messages"."content") between 1 and 8000),
	CONSTRAINT "auriela_messages_assistant_requires_answer" CHECK ("auriela_messages"."role"::text <> 'assistant' or "auriela_messages"."answer" is not null)
);
--> statement-breakpoint
ALTER TABLE "auriela_conversations" ADD CONSTRAINT "auriela_conversations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auriela_conversations" ADD CONSTRAINT "auriela_conversations_organisation_id_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auriela_messages" ADD CONSTRAINT "auriela_messages_conversation_id_auriela_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."auriela_conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auriela_conversations_user_idx" ON "auriela_conversations" USING btree ("user_id","last_message_at");--> statement-breakpoint
CREATE INDEX "auriela_conversations_organisation_idx" ON "auriela_conversations" USING btree ("organisation_id","last_message_at");--> statement-breakpoint
CREATE INDEX "auriela_messages_conversation_idx" ON "auriela_messages" USING btree ("conversation_id","created_at");