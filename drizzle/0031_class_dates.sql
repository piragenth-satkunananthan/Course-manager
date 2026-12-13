ALTER TYPE "public"."entity_type" ADD VALUE 'class_session';--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "effective_from" date;--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "effective_until" date;--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "source" "item_source" DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "class_session" ADD COLUMN "field_set_at" jsonb DEFAULT '{}'::jsonb NOT NULL;