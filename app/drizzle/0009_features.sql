CREATE TABLE "features" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name_zh" text,
	"name_en" text,
	"description_zh" text,
	"description_en" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"block_type" text NOT NULL,
	"block_key" text NOT NULL,
	"params" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "features_tenant_key" UNIQUE("tenant_id","key")
);
