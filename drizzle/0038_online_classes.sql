CREATE TYPE "public"."online_class_status" AS ENUM('scheduled', 'starting', 'waiting_room', 'recording', 'uploading', 'done', 'failed', 'skipped', 'cancelled');--> statement-breakpoint
CREATE TABLE "online_class" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"course_id" uuid NOT NULL,
	"class_session_id" uuid,
	"date" date NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time,
	"link_enc" "bytea" NOT NULL,
	"source_message_id" uuid,
	"status" "online_class_status" DEFAULT 'scheduled' NOT NULL,
	"failure_reason" text,
	"drive_file_id" text,
	"drive_link" text,
	"size_bytes" bigint,
	"duration_seconds" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "recorder_token" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "online_link_enc" "bytea";--> statement-breakpoint
ALTER TABLE "online_class" ADD CONSTRAINT "online_class_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_class" ADD CONSTRAINT "online_class_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_class" ADD CONSTRAINT "online_class_class_session_id_class_session_id_fk" FOREIGN KEY ("class_session_id") REFERENCES "public"."class_session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_class" ADD CONSTRAINT "online_class_source_message_id_inbox_message_id_fk" FOREIGN KEY ("source_message_id") REFERENCES "public"."inbox_message"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "online_class_occurrence_unique" ON "online_class" USING btree ("course_id","date","start_time");--> statement-breakpoint
CREATE INDEX "online_class_date_idx" ON "online_class" USING btree ("date");