-- Split by hand (design M2, Setup wizard): adding the column first keeps every existing account null (setup done);
-- only accounts made after this get the default 1 and see the wizard.
ALTER TABLE "user" ADD COLUMN "setup_step" smallint;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "setup_step" SET DEFAULT 1;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_setup_step_chk" CHECK ("user"."setup_step" between 1 and 5);
