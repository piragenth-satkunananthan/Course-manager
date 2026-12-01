CREATE TABLE "session_group" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"course_id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "session_group_id" uuid;--> statement-breakpoint
ALTER TABLE "course" ADD COLUMN "session_group_id" uuid;--> statement-breakpoint
ALTER TABLE "session_group" ADD CONSTRAINT "session_group_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_group" ADD CONSTRAINT "session_group_course_id_course_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."course"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "session_group_name_unique" ON "session_group" USING btree ("course_id",lower("name"));--> statement-breakpoint
ALTER TABLE "class_session" ADD CONSTRAINT "class_session_session_group_id_session_group_id_fk" FOREIGN KEY ("session_group_id") REFERENCES "public"."session_group"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course" ADD CONSTRAINT "course_session_group_id_session_group_id_fk" FOREIGN KEY ("session_group_id") REFERENCES "public"."session_group"("id") ON DELETE set null ON UPDATE no action;