ALTER TABLE "stores" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "channels" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "dish_prices" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "ingredients" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "order_lines" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "recipes" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
-- Hand-added: drizzle-kit can't emit these FKs itself, since all eleven
-- reference provenance (provenance-schema.ts) from a different file whose
-- `.references()` was dropped for the same cross-file loader limitation
-- as quotes.provenance_id (item 1.4).
ALTER TABLE "stores" ADD CONSTRAINT "stores_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channels" ADD CONSTRAINT "channels_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dish_prices" ADD CONSTRAINT "dish_prices_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dishes" ADD CONSTRAINT "dishes_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingredients" ADD CONSTRAINT "ingredients_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipes" ADD CONSTRAINT "recipes_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;