ALTER TABLE "import_run_rows" ADD COLUMN "change_record_id" uuid;--> statement-breakpoint
ALTER TABLE "import_runs" ADD COLUMN "operation" text DEFAULT 'create' NOT NULL;