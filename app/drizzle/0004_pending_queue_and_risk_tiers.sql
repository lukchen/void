CREATE TABLE "change_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"entity_type_key" text NOT NULL,
	"row_id" uuid NOT NULL,
	"operation" text NOT NULL,
	"patch" jsonb NOT NULL,
	"previous_values" jsonb,
	"risk_tier" text NOT NULL,
	"status" text NOT NULL,
	"proposed_by" text NOT NULL,
	"proposed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"applied_at" timestamp with time zone,
	"undone_at" timestamp with time zone,
	"undoes" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "change_records_operation_valid" CHECK ("change_records"."operation" IN ('create', 'update', 'undo')),
	CONSTRAINT "change_records_risk_tier_valid" CHECK ("change_records"."risk_tier" IN ('auto', 'confirm')),
	CONSTRAINT "change_records_status_valid" CHECK ("change_records"."status" IN ('pending', 'approved', 'rejected', 'undone'))
);
--> statement-breakpoint
ALTER TABLE "catalog_entity_types" ADD COLUMN "create_risk_tier" text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog_fields" ADD COLUMN "risk_tier" text DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "dishes" ADD COLUMN "price" numeric;--> statement-breakpoint
ALTER TABLE "catalog_entity_types" ADD CONSTRAINT "catalog_entity_types_create_risk_tier_valid" CHECK ("catalog_entity_types"."create_risk_tier" IN ('auto', 'confirm'));--> statement-breakpoint
ALTER TABLE "catalog_fields" ADD CONSTRAINT "catalog_fields_risk_tier_valid" CHECK ("catalog_fields"."risk_tier" IN ('auto', 'confirm'));