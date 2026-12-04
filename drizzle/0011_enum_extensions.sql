CREATE TYPE "public"."eligibility_criterion_result" AS ENUM('satisfied', 'not_satisfied', 'unknown', 'not_applicable');--> statement-breakpoint
CREATE TYPE "public"."eligibility_outcome" AS ENUM('eligible', 'potentially_eligible', 'ineligible', 'insufficient_information');--> statement-breakpoint
CREATE TYPE "public"."financial_instrument" AS ENUM('grant', 'loan', 'equity_investment', 'prize', 'procurement_contract', 'fellowship_award', 'scholarship_award', 'in_kind', 'technical_assistance', 'other');--> statement-breakpoint
CREATE TYPE "public"."profile_field_state" AS ENUM('unknown', 'not_provided', 'not_applicable', 'confirmed');--> statement-breakpoint
CREATE TYPE "public"."profile_owner_type" AS ENUM('individual', 'organisation');--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'government_grant' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'private_grant' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'tender' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'procurement_contract' BEFORE 'other';--> statement-breakpoint
ALTER TYPE "public"."opportunity_type" ADD VALUE 'development_programme' BEFORE 'other';--> statement-breakpoint
