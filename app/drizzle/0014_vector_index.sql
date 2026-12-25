CREATE TABLE "entity_aliases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"entity_type_key" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"alias_text" text NOT NULL,
	"details" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_aliases_tenant_entity_alias" UNIQUE("tenant_id","entity_type_key","entity_id","alias_text")
);
--> statement-breakpoint
CREATE TABLE "entity_embeddings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"entity_type_key" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"field_key" text NOT NULL,
	"text" text NOT NULL,
	"embedding" vector(1536) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "entity_embeddings_tenant_entity_field" UNIQUE("tenant_id","entity_type_key","entity_id","field_key")
);
