CREATE TABLE "provenance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"source" text NOT NULL,
	"raw_file_id" uuid,
	"locator" text,
	"entered_by" text,
	"entered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provenance_source_valid" CHECK ("provenance"."source" IN ('raw_file', 'manual')),
	CONSTRAINT "provenance_raw_file_requires_raw_file_id" CHECK ("provenance"."source" <> 'raw_file' OR "provenance"."raw_file_id" IS NOT NULL),
	CONSTRAINT "provenance_manual_requires_entered_by" CHECK ("provenance"."source" <> 'manual' OR "provenance"."entered_by" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "raw_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"original_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"content" "bytea" NOT NULL,
	"supersedes_id" uuid,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "quotes" ADD COLUMN "provenance_id" uuid;--> statement-breakpoint
ALTER TABLE "provenance" ADD CONSTRAINT "provenance_raw_file_id_raw_files_id_fk" FOREIGN KEY ("raw_file_id") REFERENCES "public"."raw_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Hand-added: drizzle-kit can't emit these two FKs itself, since both
-- reference provenance.ts/core-schema.ts tables whose `.references()`
-- was dropped to dodge drizzle-kit's CJS loader not following cross-file
-- imports between two files it's loading directly (see core-schema.ts's
-- comment on quotes.provenance_id).
ALTER TABLE "quotes" ADD CONSTRAINT "quotes_provenance_id_fkey" FOREIGN KEY ("provenance_id") REFERENCES "public"."provenance"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "raw_files" ADD CONSTRAINT "raw_files_supersedes_id_fkey" FOREIGN KEY ("supersedes_id") REFERENCES "public"."raw_files"("id") ON DELETE no action ON UPDATE no action;