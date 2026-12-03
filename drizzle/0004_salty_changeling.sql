CREATE TABLE "opportunity_required_documents" (
	"opportunity_id" uuid NOT NULL,
	"document_category_slug" varchar(40) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "opportunity_required_documents_opportunity_id_document_category_slug_pk" PRIMARY KEY("opportunity_id","document_category_slug")
);
--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD CONSTRAINT "opportunity_required_documents_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "opportunity_required_documents" ADD CONSTRAINT "opportunity_required_documents_document_category_slug_document_categories_slug_fk" FOREIGN KEY ("document_category_slug") REFERENCES "public"."document_categories"("slug") ON DELETE restrict ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "opportunity_required_documents_category_idx" ON "opportunity_required_documents" USING btree ("document_category_slug");