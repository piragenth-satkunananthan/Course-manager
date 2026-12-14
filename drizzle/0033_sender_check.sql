ALTER TABLE "inbox_message" ADD COLUMN "sender_hash" text[];--> statement-breakpoint
-- WhatsApp ids that were stored as names (#156, D5). A real name can hold an @, so only the exact form of an id is cleared.
UPDATE "inbox_message" SET "sender_name" = NULL WHERE "sender_name" ~ '^[0-9][0-9:._-]*@(lid|s\.whatsapp\.net|g\.us|c\.us|hosted|hosted\.lid)$';
