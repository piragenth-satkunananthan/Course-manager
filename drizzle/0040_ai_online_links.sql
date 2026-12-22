ALTER TYPE "public"."entity_type" ADD VALUE 'online_link';--> statement-breakpoint
CREATE TABLE "online_link_change" (
	"auto_change_id" uuid PRIMARY KEY NOT NULL,
	"online_class_id" uuid,
	"class_session_id" uuid,
	"message_id" uuid NOT NULL,
	"before_enc" "bytea",
	"before_status" "online_class_status",
	"before_message_id" uuid,
	"before_set_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "online_link_message_id" uuid;--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "online_link_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "online_class" ADD COLUMN "link_set_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "online_link_change" ADD CONSTRAINT "online_link_change_auto_change_id_auto_change_id_fk" FOREIGN KEY ("auto_change_id") REFERENCES "public"."auto_change"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_link_change" ADD CONSTRAINT "online_link_change_online_class_id_online_class_id_fk" FOREIGN KEY ("online_class_id") REFERENCES "public"."online_class"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "online_link_change" ADD CONSTRAINT "online_link_change_class_session_id_class_session_id_fk" FOREIGN KEY ("class_session_id") REFERENCES "public"."class_session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "class_session" ADD CONSTRAINT "class_session_online_link_message_id_inbox_message_id_fk" FOREIGN KEY ("online_link_message_id") REFERENCES "public"."inbox_message"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Links set by hand before this counted when they were set: now, so a message sent earlier does not replace them.
UPDATE "class_session" SET "online_link_set_at" = now() WHERE "online_link_enc" IS NOT NULL;
