ALTER TABLE "plan_prices" DROP CONSTRAINT "plan_prices_approval_consistent";--> statement-breakpoint
ALTER TABLE "plan_prices" ADD CONSTRAINT "plan_prices_approval_consistent" CHECK (("plan_prices"."status" in ('approved', 'active') and "plan_prices"."approved_by_user_id" is not null and "plan_prices"."approved_at" is not null)
          or ("plan_prices"."status" = 'retired')
          or ("plan_prices"."status" not in ('approved', 'active', 'retired') and "plan_prices"."approved_at" is null));