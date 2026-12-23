CREATE TYPE "public"."phone_message_kind" AS ENUM('final_reminder', 'second_reminder', 'alert');--> statement-breakpoint
CREATE TABLE "phone" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"session_id" text,
	"address" text NOT NULL,
	"key_enc" "bytea" NOT NULL,
	"address_gone_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "phone_session_id_unique" UNIQUE("session_id"),
	CONSTRAINT "phone_address_unique" UNIQUE("address")
);
--> statement-breakpoint
CREATE TABLE "phone_message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"student_id" text NOT NULL,
	"phone_id" uuid NOT NULL,
	"kind" "phone_message_kind" NOT NULL,
	"entity_type" "entity_type",
	"entity_id" uuid,
	"due_at" timestamp with time zone,
	"activity_event_id" uuid,
	"status" "email_status" NOT NULL,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"attempted_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "phone" ADD CONSTRAINT "phone_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone" ADD CONSTRAINT "phone_session_id_session_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."session"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_message" ADD CONSTRAINT "phone_message_student_id_user_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_message" ADD CONSTRAINT "phone_message_phone_id_phone_id_fk" FOREIGN KEY ("phone_id") REFERENCES "public"."phone"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "phone_message" ADD CONSTRAINT "phone_message_activity_event_id_activity_event_id_fk" FOREIGN KEY ("activity_event_id") REFERENCES "public"."activity_event"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "phone_message_one_reminder" ON "phone_message" USING btree ("phone_id","kind","entity_type","entity_id","due_at") WHERE "phone_message"."due_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "phone_message_one_alert" ON "phone_message" USING btree ("phone_id","activity_event_id") WHERE "phone_message"."activity_event_id" is not null;