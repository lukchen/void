CREATE TABLE "ingredient_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name_zh" text,
	"name_en" text,
	"provenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "quotes" ALTER COLUMN "quoted_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ingredients" ADD COLUMN "category_id" uuid;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "brand" text;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "specification" text;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "item_number" text;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "pack_quantity" numeric;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "pack_price" numeric;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "minimum_order" text;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "is_estimate" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "ingredients" ADD CONSTRAINT "ingredients_category_id_ingredient_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."ingredient_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_pack_quantity_positive" CHECK ("quotes"."pack_quantity" > 0);--> statement-breakpoint
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_pack_price_has_quantity" CHECK ("quotes"."pack_price" is null or "quotes"."pack_quantity" is not null);--> statement-breakpoint
ALTER TABLE "ingredient_categories" ADD CONSTRAINT "ingredient_categories_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;