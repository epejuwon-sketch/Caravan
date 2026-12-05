
ALTER TABLE "ai_invocations" ADD COLUMN "prompt_version" varchar(48);--> statement-breakpoint
ALTER TABLE "ai_invocations" ADD COLUMN "prompt_tokens" integer;--> statement-breakpoint
ALTER TABLE "ai_invocations" ADD COLUMN "output_tokens" integer;--> statement-breakpoint
ALTER TABLE "ai_invocations" ADD COLUMN "thought_tokens" integer;--> statement-breakpoint
ALTER TABLE "ai_invocations" ADD COLUMN "total_tokens" integer;--> statement-breakpoint
ALTER TABLE "ai_invocations" ADD COLUMN "attempts" integer;--> statement-breakpoint
ALTER TABLE "ai_invocations" ADD COLUMN "model_reported" varchar(120);--> statement-breakpoint
ALTER TABLE "ai_invocations" ADD COLUMN "estimated_cost_micros" integer;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD COLUMN "basis" varchar(16) DEFAULT 'explicit' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD COLUMN "confidence_basis_points" integer;--> statement-breakpoint
ALTER TABLE "ai_suggestions" ADD CONSTRAINT "ai_suggestions_basis_allowed" CHECK ("ai_suggestions"."basis" in ('explicit', 'ambiguous', 'inferred'));