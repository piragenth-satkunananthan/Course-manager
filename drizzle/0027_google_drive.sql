CREATE TABLE "google_drive_link" (
	"student_id" text PRIMARY KEY NOT NULL,
	"refresh_token_enc" "bytea" NOT NULL,
	"email" text NOT NULL,
	"root_folder_id" text,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disconnected_at" timestamp with time zone,
	"checked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "course" ADD COLUMN "record_online" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "course" ADD COLUMN "drive_folder_id" text;--> statement-breakpoint
ALTER TABLE "google_drive_link" ADD CONSTRAINT "google_drive_link_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;