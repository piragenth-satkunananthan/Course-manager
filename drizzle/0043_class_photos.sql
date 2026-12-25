ALTER TABLE "wa_file" ADD COLUMN "ocr_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "wa_file" ADD COLUMN "ocr_pages" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "wa_file" ADD COLUMN "unsure_enc" "bytea";--> statement-breakpoint
ALTER TABLE "wa_file" ADD COLUMN "photo_enc" "bytea";--> statement-breakpoint
ALTER TABLE "wa_group" ADD COLUMN "read_photos" boolean DEFAULT false NOT NULL;