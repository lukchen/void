CREATE TABLE "trigger_firings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"trigger_id" uuid NOT NULL,
	"fired_at" timestamp with time zone DEFAULT now() NOT NULL,
	"details" jsonb
);
--> statement-breakpoint
CREATE TABLE "triggers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"key" text NOT NULL,
	"name_zh" text,
	"name_en" text,
	"description_zh" text,
	"description_en" text,
	"kind" text NOT NULL,
	"schedule" text NOT NULL,
	"condition" jsonb,
	"last_evaluated_true" boolean DEFAULT false NOT NULL,
	"last_fired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "triggers_tenant_key" UNIQUE("tenant_id","key"),
	CONSTRAINT "triggers_kind_valid" CHECK ("triggers"."kind" IN ('schedule', 'condition')),
	CONSTRAINT "triggers_schedule_kind_has_no_condition" CHECK ("triggers"."kind" <> 'schedule' OR "triggers"."condition" IS NULL),
	CONSTRAINT "triggers_condition_kind_requires_condition" CHECK ("triggers"."kind" <> 'condition' OR "triggers"."condition" IS NOT NULL)
);
