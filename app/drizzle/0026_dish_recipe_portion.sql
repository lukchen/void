ALTER TABLE "dishes" ADD COLUMN "recipe_quantity" numeric DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "recipe_unit" text;--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_recipe_quantity_positive" CHECK ("dishes"."recipe_quantity" > 0);