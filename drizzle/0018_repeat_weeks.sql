ALTER TABLE "class_session" ADD COLUMN "repeat_every_weeks" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "starts_week" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "class_session" ADD CONSTRAINT "class_session_repeat_chk" CHECK ("class_session"."repeat_every_weeks" in (1, 2) and "class_session"."starts_week" between 1 and 30);