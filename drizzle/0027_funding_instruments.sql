ALTER TYPE "public"."opportunity_type" ADD VALUE 'debt_financing' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'convertible_financing' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'research_funding' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'guarantee' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'subsidy' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'unknown' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."financial_instrument" ADD VALUE 'debt' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."financial_instrument" ADD VALUE 'convertible' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."financial_instrument" ADD VALUE 'guarantee' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."financial_instrument" ADD VALUE 'subsidy' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."financial_instrument" ADD VALUE 'research' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."financial_instrument" ADD VALUE 'unknown' BEFORE 'other';
