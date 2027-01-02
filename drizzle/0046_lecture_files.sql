CREATE TYPE "public"."attachment_text" AS ENUM('ready', 'partly', 'no');--> statement-breakpoint
CREATE TABLE "attachment_page" (
	"attachment_id" uuid NOT NULL,
	"page" integer NOT NULL,
	"student_id" text NOT NULL,
	"text" text NOT NULL,
	"words" "tsvector" GENERATED ALWAYS AS (to_tsvector('english'::regconfig, "text")) STORED NOT NULL,
	CONSTRAINT "attachment_page_attachment_id_page_pk" PRIMARY KEY("attachment_id","page")
);
--> statement-breakpoint
ALTER TABLE "attachment" ADD COLUMN "text_status" "attachment_text";--> statement-breakpoint
ALTER TABLE "attachment" ADD COLUMN "text_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "ask_lecture_files" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment_page" ADD CONSTRAINT "attachment_page_attachment_id_attachment_id_fk" FOREIGN KEY ("attachment_id") REFERENCES "public"."attachment"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachment_page" ADD CONSTRAINT "attachment_page_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachment_page_student_idx" ON "attachment_page" USING btree ("student_id");