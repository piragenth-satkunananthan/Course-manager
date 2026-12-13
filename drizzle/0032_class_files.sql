CREATE TYPE "public"."wa_file_read" AS ENUM('waiting', 'read', 'no_text', 'failed');--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'file_read';--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'file_unread';--> statement-breakpoint
ALTER TABLE "wa_file" ALTER COLUMN "course_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "read_class_files" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "wa_file" ADD COLUMN "read_status" "wa_file_read";--> statement-breakpoint
ALTER TABLE "wa_file" ADD COLUMN "text_enc" "bytea";--> statement-breakpoint
ALTER TABLE "wa_file" ADD COLUMN "truncated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "wa_file" ADD COLUMN "batch_id" uuid;--> statement-breakpoint
ALTER TABLE "wa_file" ADD CONSTRAINT "wa_file_batch_id_ai_batch_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."ai_batch"("id") ON DELETE set null ON UPDATE no action;