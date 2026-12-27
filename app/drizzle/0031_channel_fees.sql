CREATE TABLE "channel_fees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"store_id" uuid,
	"commission_percent" numeric NOT NULL,
	"flat_fee" numeric DEFAULT '0' NOT NULL,
	"effective_at" timestamp with time zone NOT NULL,
	"provenance_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "channel_fees_place_and_time" UNIQUE NULLS NOT DISTINCT("tenant_id","channel_id","store_id","effective_at"),
	CONSTRAINT "channel_fees_percent_range" CHECK ("channel_fees"."commission_percent" >= 0 and "channel_fees"."commission_percent" <= 100),
	CONSTRAINT "channel_fees_flat_not_negative" CHECK ("channel_fees"."flat_fee" >= 0)
);
--> statement-breakpoint
ALTER TABLE "channel_fees" ADD CONSTRAINT "channel_fees_channel_id_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."channels"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_fees" ADD CONSTRAINT "channel_fees_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "channel_fees" ADD CONSTRAINT "channel_fees_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;