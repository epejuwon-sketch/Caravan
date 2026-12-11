CREATE TYPE "public"."checklist_source" AS ENUM('opportunity_requirement', 'applicant_task', 'caravan_suggestion');--> statement-breakpoint
CREATE TYPE "public"."document_category" AS ENUM('business_registration', 'financial', 'tax', 'legal', 'identification', 'technical_proposal', 'certificate', 'reference', 'other');--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'ready_for_review' BEFORE 'submitted';--> statement-breakpoint
ALTER TYPE "public"."application_status" ADD VALUE 'archived';
