CREATE TYPE "public"."assistant_proposal_status" AS ENUM('open', 'applied', 'cancelled', 'expired');--> statement-breakpoint
CREATE TABLE "assistant_action" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"semester_id" uuid,
	"message_id" uuid NOT NULL,
	"summary" text NOT NULL,
	"undo" jsonb NOT NULL,
	"undone_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assistant_proposal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"semester_id" uuid,
	"message_id" uuid NOT NULL,
	"changes_enc" "bytea" NOT NULL,
	"status" "assistant_proposal_status" DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assistant_message" ADD COLUMN "choices_enc" "bytea";--> statement-breakpoint
ALTER TABLE "assistant_action" ADD CONSTRAINT "assistant_action_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_action" ADD CONSTRAINT "assistant_action_semester_id_semester_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semester"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_proposal" ADD CONSTRAINT "assistant_proposal_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_proposal" ADD CONSTRAINT "assistant_proposal_semester_id_semester_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semester"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assistant_action_message_idx" ON "assistant_action" USING btree ("student_id","message_id");--> statement-breakpoint
CREATE INDEX "assistant_action_created_idx" ON "assistant_action" USING btree ("student_id","created_at");--> statement-breakpoint
CREATE INDEX "assistant_proposal_message_idx" ON "assistant_proposal" USING btree ("student_id","message_id");