ALTER TYPE "public"."activity_kind" ADD VALUE 'recording_failed';--> statement-breakpoint
CREATE TABLE "recorder_vm_trying" (
	"action" text PRIMARY KEY NOT NULL,
	"since" timestamp with time zone NOT NULL,
	"told_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "recording_due" (
	"course_id" uuid NOT NULL,
	"date" date NOT NULL,
	"start_time" time NOT NULL,
	CONSTRAINT "recording_due_course_id_date_start_time_pk" PRIMARY KEY("course_id","date","start_time")
);
--> statement-breakpoint
ALTER TABLE "google_drive_link" ADD COLUMN "almost_full_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "online_class" ADD COLUMN "reported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "online_class" ADD COLUMN "restart_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "online_class" ADD COLUMN "restarted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recording_due" ADD CONSTRAINT "recording_due_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;