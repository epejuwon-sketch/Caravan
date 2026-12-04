ALTER TYPE "public"."evidence_claim" ADD VALUE 'financial_instrument' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."evidence_claim" ADD VALUE 'geographic_scope' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."evidence_claim" ADD VALUE 'application_method' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."evidence_claim" ADD VALUE 'programme_status' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."verification_item" ADD VALUE 'official_evidence' BEFORE 'funding';--> statement-breakpoint
ALTER TYPE "public"."verification_item" ADD VALUE 'instrument' BEFORE 'funding';--> statement-breakpoint
ALTER TYPE "public"."verification_item" ADD VALUE 'geography' BEFORE 'dates';--> statement-breakpoint
ALTER TYPE "public"."verification_item" ADD VALUE 'application_method' BEFORE 'availability';--> statement-breakpoint
ALTER TYPE "public"."verification_item" ADD VALUE 'freshness';