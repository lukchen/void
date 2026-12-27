CREATE TABLE "menu_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name_zh" text,
	"name_en" text,
	"provenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dishes" ALTER COLUMN "recipe_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "description_zh" text;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "description_en" text;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "menu_category_id" uuid;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "paused" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "stated_allergens" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "ingredient_id" uuid;--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_menu_category_id_menu_categories_id_fk" FOREIGN KEY ("menu_category_id") REFERENCES "public"."menu_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_ingredient_id_ingredients_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_recipe_or_ingredient" CHECK ("dishes"."recipe_id" is null or "dishes"."ingredient_id" is null);--> statement-breakpoint
ALTER TABLE "menu_categories" ADD CONSTRAINT "menu_categories_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;