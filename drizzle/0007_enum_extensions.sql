ALTER TYPE "public"."evidence_status" ADD VALUE 'inconclusive' BEFORE 'stale';--> statement-breakpoint
ALTER TYPE "public"."evidence_status" ADD VALUE 'requires_recheck' BEFORE 'stale';--> statement-breakpoint
ALTER TYPE "public"."evidence_status" ADD VALUE 'superseded' BEFORE 'stale';--> statement-breakpoint
ALTER TYPE "public"."opportunity_status" ADD VALUE 'suspended' BEFORE 'rejected';--> statement-breakpoint
ALTER TYPE "public"."opportunity_status" ADD VALUE 'withdrawn' BEFORE 'rejected';--> statement-breakpoint
