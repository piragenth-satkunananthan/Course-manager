CREATE TYPE "public"."attachment_source" AS ENUM('upload', 'whatsapp');--> statement-breakpoint
CREATE TYPE "public"."note_kind" AS ENUM('manual', 'from_whatsapp');--> statement-breakpoint
CREATE TYPE "public"."wa_file_status" AS ENUM('pending', 'saved', 'skipped', 'failed');--> statement-breakpoint
ALTER TYPE "public"."activity_kind" ADD VALUE 'file_saved';--> statement-breakpoint
CREATE TABLE "wa_file" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"inbox_message_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"media_enc" "bytea",
	"status" "wa_file_status" DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wa_file_inbox_message_id_unique" UNIQUE("inbox_message_id")
);
--> statement-breakpoint
ALTER TABLE "attachment" ADD COLUMN "source" "attachment_source" DEFAULT 'upload' NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment" ADD COLUMN "content_sha256" text;--> statement-breakpoint
ALTER TABLE "attachment" ADD COLUMN "inbox_message_id" uuid;--> statement-breakpoint
ALTER TABLE "note" ADD COLUMN "kind" "note_kind" DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "wa_file" ADD CONSTRAINT "wa_file_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wa_file" ADD CONSTRAINT "wa_file_inbox_message_id_inbox_message_id_fk" FOREIGN KEY ("inbox_message_id") REFERENCES "public"."inbox_message"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wa_file" ADD CONSTRAINT "wa_file_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wa_file_pending_idx" ON "wa_file" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_inbox_message_id_inbox_message_id_fk" FOREIGN KEY ("inbox_message_id") REFERENCES "public"."inbox_message"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attachment_whatsapp_unique" ON "attachment" USING btree ("note_id","content_sha256") WHERE "attachment"."source" = 'whatsapp';--> statement-breakpoint
CREATE UNIQUE INDEX "note_from_whatsapp_unique" ON "note" USING btree ("course_id") WHERE "note"."kind" = 'from_whatsapp';