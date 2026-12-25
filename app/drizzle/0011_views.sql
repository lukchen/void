CREATE TABLE "views" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name_zh" text,
	"name_en" text,
	"description_zh" text,
	"description_en" text,
	"entity_type_key" text NOT NULL,
	"fields" jsonb NOT NULL,
	"calculations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"filter" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "views_tenant_key" UNIQUE("tenant_id","key")
);
