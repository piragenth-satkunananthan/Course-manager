CREATE TABLE "assignment_step" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"assignment_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"text" text NOT NULL,
	"date" date,
	"done_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assignment_step" ADD CONSTRAINT "assignment_step_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignment_step" ADD CONSTRAINT "assignment_step_assignment_id_assignment_id_fk" FOREIGN KEY ("assignment_id") REFERENCES "public"."assignment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assignment_step_assignment_idx" ON "assignment_step" USING btree ("assignment_id","position");--> statement-breakpoint
CREATE INDEX "assignment_step_student_idx" ON "assignment_step" USING btree ("student_id");