CREATE TABLE "catalog_yield_ratios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"ingredient_id" uuid NOT NULL,
	"ratio" numeric NOT NULL,
	"description_zh" text,
	"description_en" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_yield_ratios_tenant_ingredient" UNIQUE("tenant_id","ingredient_id"),
	CONSTRAINT "catalog_yield_ratios_ratio_valid" CHECK ("catalog_yield_ratios"."ratio" > 0 AND "catalog_yield_ratios"."ratio" <= 1)
);
--> statement-breakpoint
-- Hand-added: drizzle-kit can't emit this FK itself, since it references
-- core-schema.ts's `ingredients` table (same dodge as quotes.provenance_id
-- in 0003_raw_files_and_provenance.sql and catalog_unit_conversions in
-- 0007_catalog_unit_conversions.sql).
ALTER TABLE "catalog_yield_ratios" ADD CONSTRAINT "catalog_yield_ratios_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE cascade ON UPDATE no action;
