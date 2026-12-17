ALTER TABLE tasks ADD COLUMN progress_stage text NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE dispatches ADD COLUMN updated_at integer;
--> statement-breakpoint
UPDATE dispatches SET updated_at = started_at WHERE updated_at IS NULL;
