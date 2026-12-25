CREATE TABLE "dish_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"dish_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"store_id" uuid,
	"price" numeric NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"dish_id" uuid,
	"raw_text" text,
	"modifier_text" text,
	"quantity" numeric NOT NULL,
	"unit_price" numeric NOT NULL,
	"line_total" numeric NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "platform_order_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "subtotal" numeric;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tax" numeric;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "tip" numeric;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "discount" numeric;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "platform_fees" numeric;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "net_payout" numeric;--> statement-breakpoint
ALTER TABLE "dish_prices" ADD CONSTRAINT "dish_prices_dish_id_fkey" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dish_prices" ADD CONSTRAINT "dish_prices_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_lines" ADD CONSTRAINT "order_lines_dish_id_fkey" FOREIGN KEY ("dish_id") REFERENCES "public"."dishes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_store_channel_platform_order_id_unique" UNIQUE("store_id","channel_id","platform_order_id");--> statement-breakpoint
-- Hand-added: drizzle-kit can't emit this FK itself, since it references
-- stores (business-schema.ts) from a core-schema.ts table whose
-- `.references()` was dropped to dodge drizzle-kit's CJS loader not
-- following cross-file imports between two files it's loading directly
-- (same precedent as quotes.provenance_id and orders.store_id).
ALTER TABLE "dish_prices" ADD CONSTRAINT "dish_prices_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;