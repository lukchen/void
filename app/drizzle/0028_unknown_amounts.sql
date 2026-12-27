ALTER TABLE "recipe_lines" ALTER COLUMN "quantity" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "recipe_lines" ALTER COLUMN "unit" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ingredients" ADD COLUMN "costs_nothing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD COLUMN "quantity_note" text;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_quantity_or_note" CHECK ("recipe_lines"."quantity" is not null or "recipe_lines"."quantity_note" is not null);--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_quantity_has_unit" CHECK ("recipe_lines"."quantity" is null or "recipe_lines"."unit" is not null);