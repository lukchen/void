CREATE TABLE "catalog_unit_conversions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"from_unit" text NOT NULL,
	"to_unit" text NOT NULL,
	"factor" numeric NOT NULL,
	"ingredient_id" uuid,
	"description_zh" text,
	"description_en" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_unit_conversions_tenant_pair" UNIQUE("tenant_id","from_unit","to_unit","ingredient_id"),
	CONSTRAINT "catalog_unit_conversions_factor_positive" CHECK ("catalog_unit_conversions"."factor" > 0),
	CONSTRAINT "catalog_unit_conversions_distinct_units" CHECK ("catalog_unit_conversions"."from_unit" <> "catalog_unit_conversions"."to_unit")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "catalog_unit_conversions_tenant_pair_global" ON "catalog_unit_conversions" USING btree ("tenant_id","from_unit","to_unit") WHERE "catalog_unit_conversions"."ingredient_id" is null;
--> statement-breakpoint
-- Hand-added: drizzle-kit can't emit this FK itself, since it references
-- core-schema.ts's `ingredients` table (same dodge as quotes.provenance_id
-- in 0003_raw_files_and_provenance.sql).
ALTER TABLE "catalog_unit_conversions" ADD CONSTRAINT "catalog_unit_conversions_ingredient_id_fkey" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE cascade ON UPDATE no action;