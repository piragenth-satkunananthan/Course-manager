CREATE TYPE "public"."attachment_status" AS ENUM('uploading', 'ready');--> statement-breakpoint
CREATE TABLE "attachment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"note_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"blob_name" text NOT NULL,
	"status" "attachment_status" DEFAULT 'uploading' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachment_blob_name_unique" UNIQUE("blob_name"),
	CONSTRAINT "attachment_size_chk" CHECK ("attachment"."size_bytes" between 1 and 20971520)
);
--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachment" ADD CONSTRAINT "attachment_note_id_note_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."note"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachment_note_idx" ON "attachment" USING btree ("note_id");