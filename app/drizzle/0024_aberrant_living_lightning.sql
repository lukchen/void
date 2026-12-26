ALTER TABLE "businesses" ADD COLUMN "local_ai_last_connected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "local_ai_tenant_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_local_ai_tenant_id_fkey" FOREIGN KEY ("local_ai_tenant_id") REFERENCES "public"."businesses"("id") ON DELETE set null ON UPDATE no action;