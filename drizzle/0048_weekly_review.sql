ALTER TYPE "public"."email_kind" ADD VALUE 'weekly_review';--> statement-breakpoint
CREATE TABLE "weekly_review" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"semester_id" uuid NOT NULL,
	"day" date NOT NULL,
	"body_enc" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "weekly_on" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "weekly_day" smallint DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "weekly_time" text DEFAULT '18:00' NOT NULL;--> statement-breakpoint
ALTER TABLE "weekly_review" ADD CONSTRAINT "weekly_review_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_review" ADD CONSTRAINT "weekly_review_semester_id_semester_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semester"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_review_one_per_day" ON "weekly_review" USING btree ("student_id","day");--> statement-breakpoint
CREATE UNIQUE INDEX "email_log_one_per_kind_and_day" ON "email_log" USING btree ("kind","student_id","digest_date") WHERE "email_log"."digest_date" is not null;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_weekly_day_chk" CHECK ("user"."weekly_day" between 1 and 7);