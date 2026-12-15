ALTER TYPE "public"."activity_kind" ADD VALUE 'message_reread';--> statement-breakpoint
ALTER TABLE "assistant_message" ADD COLUMN "heard_group" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "inbox_message" ADD COLUMN "reread_requested_at" timestamp with time zone;