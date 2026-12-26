CREATE TABLE "import_run_rows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"import_run_id" uuid NOT NULL,
	"row_index" integer NOT NULL,
	"status" text NOT NULL,
	"row_id" uuid,
	"row_data" jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_run_rows_status_valid" CHECK ("import_run_rows"."status" IN ('approved', 'pending', 'error'))
);
--> statement-breakpoint
CREATE TABLE "import_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"raw_file_id" uuid NOT NULL,
	"entity_type_key" text NOT NULL,
	"proposed_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "raw_files" ADD COLUMN "content_hash" text;--> statement-breakpoint
ALTER TABLE "import_run_rows" ADD CONSTRAINT "import_run_rows_import_run_id_import_runs_id_fk" FOREIGN KEY ("import_run_id") REFERENCES "public"."import_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_runs" ADD CONSTRAINT "import_runs_raw_file_id_fkey" FOREIGN KEY ("raw_file_id") REFERENCES "public"."raw_files"("id") ON DELETE no action ON UPDATE no action;