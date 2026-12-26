ALTER TABLE "user" ADD COLUMN "record_fps" integer DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "record_quality" text DEFAULT 'standard' NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_recording_chk" CHECK ("user"."record_fps" in (15, 25) and "user"."record_quality" in ('small', 'standard', 'high'));