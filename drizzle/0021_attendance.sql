CREATE TYPE "public"."attendance_status" AS ENUM('present', 'absent', 'excused');--> statement-breakpoint
CREATE TABLE "attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"class_session_id" uuid,
	"occurrence_date" date,
	"session_change_id" uuid,
	"status" "attendance_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attendance_key_chk" CHECK (("attendance"."class_session_id" is not null and "attendance"."occurrence_date" is not null and "attendance"."session_change_id" is null) or ("attendance"."class_session_id" is null and "attendance"."occurrence_date" is null and "attendance"."session_change_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_class_session_id_class_session_id_fk" FOREIGN KEY ("class_session_id") REFERENCES "public"."class_session"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_session_change_id_session_change_id_fk" FOREIGN KEY ("session_change_id") REFERENCES "public"."session_change"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_occurrence_unique" ON "attendance" USING btree ("class_session_id","occurrence_date") WHERE "attendance"."class_session_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_extra_unique" ON "attendance" USING btree ("session_change_id") WHERE "attendance"."session_change_id" is not null;--> statement-breakpoint
CREATE INDEX "attendance_student_idx" ON "attendance" USING btree ("student_id");