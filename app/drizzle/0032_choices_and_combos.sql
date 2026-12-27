CREATE TABLE "dish_components" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"dish_id" uuid NOT NULL,
	"component_dish_id" uuid NOT NULL,
	"quantity" numeric DEFAULT '1' NOT NULL,
	"provenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dish_components_quantity_positive" CHECK ("dish_components"."quantity" > 0),
	CONSTRAINT "dish_components_not_itself" CHECK ("dish_components"."component_dish_id" <> "dish_components"."dish_id")
);
--> statement-breakpoint
CREATE TABLE "dish_option_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"dish_id" uuid NOT NULL,
	"option_group_id" uuid NOT NULL,
	"provenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dish_option_groups_once" UNIQUE("dish_id","option_group_id")
);
--> statement-breakpoint
CREATE TABLE "option_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"remove_ingredient_id" uuid,
	"remove_recipe_id" uuid,
	"add_ingredient_id" uuid,
	"add_recipe_id" uuid,
	"add_dish_id" uuid,
	"quantity" numeric,
	"unit" text,
	"provenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "option_changes_one_removed" CHECK (num_nonnulls("option_changes"."remove_ingredient_id", "option_changes"."remove_recipe_id") <= 1),
	CONSTRAINT "option_changes_one_added" CHECK (num_nonnulls("option_changes"."add_ingredient_id", "option_changes"."add_recipe_id", "option_changes"."add_dish_id") <= 1),
	CONSTRAINT "option_changes_something" CHECK (num_nonnulls("option_changes"."remove_ingredient_id", "option_changes"."remove_recipe_id", "option_changes"."add_ingredient_id", "option_changes"."add_recipe_id", "option_changes"."add_dish_id") >= 1),
	CONSTRAINT "option_changes_quantity" CHECK ("option_changes"."quantity" is null or ("option_changes"."quantity" > 0 and ("option_changes"."add_dish_id" is not null or ("option_changes"."unit" is not null and num_nonnulls("option_changes"."add_ingredient_id", "option_changes"."add_recipe_id") = 1))))
);
--> statement-breakpoint
CREATE TABLE "option_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name_zh" text,
	"name_en" text,
	"min_choices" numeric DEFAULT '0' NOT NULL,
	"max_choices" numeric,
	"allow_repeat" boolean DEFAULT false NOT NULL,
	"provenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "option_groups_choices_range" CHECK ("option_groups"."min_choices" >= 0 and ("option_groups"."max_choices" is null or "option_groups"."max_choices" >= greatest("option_groups"."min_choices", 1))),
	CONSTRAINT "option_groups_choices_whole" CHECK ("option_groups"."min_choices" = trunc("option_groups"."min_choices") and "option_groups"."max_choices" is not distinct from trunc("option_groups"."max_choices"))
);
--> statement-breakpoint
CREATE TABLE "option_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"channel_id" uuid,
	"store_id" uuid,
	"price" numeric NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"provenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "option_prices_not_negative" CHECK ("option_prices"."price" >= 0)
);
--> statement-breakpoint
CREATE TABLE "options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"option_group_id" uuid NOT NULL,
	"name_zh" text,
	"name_en" text,
	"is_default" boolean DEFAULT false NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"provenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_line_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_line_id" uuid NOT NULL,
	"option_id" uuid,
	"raw_text" text,
	"dish_id" uuid,
	"quantity" numeric DEFAULT '1' NOT NULL,
	"unit_price" numeric,
	"provenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_line_options_option_or_text" CHECK ("order_line_options"."option_id" is not null or "order_line_options"."raw_text" is not null),
	CONSTRAINT "order_line_options_quantity_positive" CHECK ("order_line_options"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "dish_components" ADD CONSTRAINT "dish_components_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dish_components" ADD CONSTRAINT "dish_components_component_dish_id_dishes_id_fk" FOREIGN KEY ("component_dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dish_option_groups" ADD CONSTRAINT "dish_option_groups_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dish_option_groups" ADD CONSTRAINT "dish_option_groups_option_group_id_option_groups_id_fk" FOREIGN KEY ("option_group_id") REFERENCES "public"."option_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_changes" ADD CONSTRAINT "option_changes_option_id_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_changes" ADD CONSTRAINT "option_changes_remove_ingredient_id_ingredients_id_fk" FOREIGN KEY ("remove_ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_changes" ADD CONSTRAINT "option_changes_remove_recipe_id_recipes_id_fk" FOREIGN KEY ("remove_recipe_id") REFERENCES "public"."recipes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_changes" ADD CONSTRAINT "option_changes_add_ingredient_id_ingredients_id_fk" FOREIGN KEY ("add_ingredient_id") REFERENCES "public"."ingredients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_changes" ADD CONSTRAINT "option_changes_add_recipe_id_recipes_id_fk" FOREIGN KEY ("add_recipe_id") REFERENCES "public"."recipes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_changes" ADD CONSTRAINT "option_changes_add_dish_id_dishes_id_fk" FOREIGN KEY ("add_dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_prices" ADD CONSTRAINT "option_prices_option_id_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_prices" ADD CONSTRAINT "option_prices_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "options" ADD CONSTRAINT "options_option_group_id_option_groups_id_fk" FOREIGN KEY ("option_group_id") REFERENCES "public"."option_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_line_options" ADD CONSTRAINT "order_line_options_order_line_id_order_lines_id_fk" FOREIGN KEY ("order_line_id") REFERENCES "public"."order_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_line_options" ADD CONSTRAINT "order_line_options_option_id_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."options"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_line_options" ADD CONSTRAINT "order_line_options_dish_id_dishes_id_fk" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_groups" ADD CONSTRAINT "option_groups_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "options" ADD CONSTRAINT "options_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_changes" ADD CONSTRAINT "option_changes_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_prices" ADD CONSTRAINT "option_prices_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dish_option_groups" ADD CONSTRAINT "dish_option_groups_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dish_components" ADD CONSTRAINT "dish_components_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_line_options" ADD CONSTRAINT "order_line_options_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_prices" ADD CONSTRAINT "option_prices_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;
