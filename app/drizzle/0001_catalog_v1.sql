CREATE TABLE "catalog_entity_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name_zh" text NOT NULL,
	"name_en" text NOT NULL,
	"description_zh" text,
	"description_en" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_entity_types_tenant_key" UNIQUE("tenant_id","key")
);
--> statement-breakpoint
CREATE TABLE "catalog_fields" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"entity_type_id" uuid NOT NULL,
	"key" text NOT NULL,
	"type" text NOT NULL,
	"unit_id" uuid,
	"ref_entity_type_key" text,
	"required" boolean DEFAULT false NOT NULL,
	"name_zh" text NOT NULL,
	"name_en" text NOT NULL,
	"description_zh" text,
	"description_en" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_fields_tenant_entity_key" UNIQUE("tenant_id","entity_type_id","key")
);
--> statement-breakpoint
CREATE TABLE "catalog_relations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"from_entity_type_id" uuid NOT NULL,
	"to_entity_type_id" uuid NOT NULL,
	"name_zh" text NOT NULL,
	"name_en" text NOT NULL,
	"description_zh" text,
	"description_en" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_relations_tenant_key" UNIQUE("tenant_id","key")
);
--> statement-breakpoint
CREATE TABLE "catalog_units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name_zh" text NOT NULL,
	"name_en" text NOT NULL,
	"description_zh" text,
	"description_en" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "catalog_units_tenant_key" UNIQUE("tenant_id","key")
);
--> statement-breakpoint
ALTER TABLE "catalog_fields" ADD CONSTRAINT "catalog_fields_entity_type_id_fkey" FOREIGN KEY ("entity_type_id") REFERENCES "public"."catalog_entity_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_fields" ADD CONSTRAINT "catalog_fields_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "public"."catalog_units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_relations" ADD CONSTRAINT "catalog_relations_from_entity_type_id_fkey" FOREIGN KEY ("from_entity_type_id") REFERENCES "public"."catalog_entity_types"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalog_relations" ADD CONSTRAINT "catalog_relations_to_entity_type_id_fkey" FOREIGN KEY ("to_entity_type_id") REFERENCES "public"."catalog_entity_types"("id") ON DELETE cascade ON UPDATE no action;