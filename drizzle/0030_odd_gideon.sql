ALTER TYPE "public"."funding_amount_kind" ADD VALUE 'maximum_project_cost' BEFORE 'stated';--> statement-breakpoint
ALTER TYPE "public"."funding_amount_kind" ADD VALUE 'eligible_cost_minimum' BEFORE 'stated';--> statement-breakpoint
ALTER TYPE "public"."funding_amount_kind" ADD VALUE 'eligible_cost_maximum' BEFORE 'stated';--> statement-breakpoint
ALTER TYPE "public"."funding_amount_kind" ADD VALUE 'match_requirement' BEFORE 'stated';--> statement-breakpoint
ALTER TYPE "public"."funding_amount_kind" ADD VALUE 'per_project' BEFORE 'stated';--> statement-breakpoint
ALTER TYPE "public"."funding_amount_kind" ADD VALUE 'per_applicant' BEFORE 'stated';--> statement-breakpoint
ALTER TYPE "public"."funding_amount_kind" ADD VALUE 'funding_percentage' BEFORE 'stated';--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" DROP CONSTRAINT "opportunity_funding_amounts_positive";--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" DROP CONSTRAINT "opportunity_funding_amounts_currency_upper";--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ALTER COLUMN "amount_minor" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ALTER COLUMN "currency_code" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD COLUMN "basis_points" integer;--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD COLUMN "period" varchar(40);--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD COLUMN "award_count" integer;--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD CONSTRAINT "opportunity_funding_amounts_one_value" CHECK (("opportunity_funding_amounts"."amount_minor" is null) <> ("opportunity_funding_amounts"."basis_points" is null));--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD CONSTRAINT "opportunity_funding_amounts_rate_range" CHECK ("opportunity_funding_amounts"."basis_points" is null or ("opportunity_funding_amounts"."basis_points" > 0 and "opportunity_funding_amounts"."basis_points" <= 10000));--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD CONSTRAINT "opportunity_funding_amounts_rate_kind" CHECK ("opportunity_funding_amounts"."basis_points" is null or "opportunity_funding_amounts"."kind"::text in ('funding_percentage', 'match_requirement'));--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD CONSTRAINT "opportunity_funding_amounts_money_has_currency" CHECK ("opportunity_funding_amounts"."amount_minor" is null or "opportunity_funding_amounts"."currency_code" is not null);--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD CONSTRAINT "opportunity_funding_amounts_award_count_positive" CHECK ("opportunity_funding_amounts"."award_count" is null or "opportunity_funding_amounts"."award_count" > 0);--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD CONSTRAINT "opportunity_funding_amounts_positive" CHECK ("opportunity_funding_amounts"."amount_minor" is null or "opportunity_funding_amounts"."amount_minor" > 0);--> statement-breakpoint
ALTER TABLE "opportunity_funding_amounts" ADD CONSTRAINT "opportunity_funding_amounts_currency_upper" CHECK ("opportunity_funding_amounts"."currency_code" is null or "opportunity_funding_amounts"."currency_code" = upper("opportunity_funding_amounts"."currency_code"));