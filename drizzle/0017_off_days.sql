CREATE TYPE "public"."off_day_kind" AS ENUM('break_week', 'holiday');--> statement-breakpoint
CREATE TABLE "semester_off_day" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"semester_id" uuid NOT NULL,
	"kind" "off_day_kind" NOT NULL,
	"date" date NOT NULL,
	"name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "semester_off_day_monday_chk" CHECK ("semester_off_day"."kind" <> 'break_week' or extract(isodow from "semester_off_day"."date") = 1)
);
--> statement-breakpoint
ALTER TABLE "semester_off_day" ADD CONSTRAINT "semester_off_day_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semester_off_day" ADD CONSTRAINT "semester_off_day_semester_id_semester_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semester"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "semester_off_day_unique" ON "semester_off_day" USING btree ("semester_id","kind","date");