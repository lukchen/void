ALTER TABLE "raw_files" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "raw_files" ADD COLUMN "url" text;--> statement-breakpoint
ALTER TABLE "raw_files" ADD CONSTRAINT "raw_files_content_or_url" CHECK ("raw_files"."content" IS NOT NULL OR "raw_files"."url" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "raw_files" ADD CONSTRAINT "raw_files_url_http" CHECK ("raw_files"."url" IS NULL OR "raw_files"."url" ~* '^https?://');