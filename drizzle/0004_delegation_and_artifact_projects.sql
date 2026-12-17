ALTER TABLE company ADD COLUMN delegation_mode TEXT NOT NULL DEFAULT 'manual';
--> statement-breakpoint
ALTER TABLE company ADD COLUMN delegation_task_limit REAL;
--> statement-breakpoint
ALTER TABLE company ADD COLUMN delegation_daily_limit REAL;
--> statement-breakpoint
ALTER TABLE company ADD COLUMN delegation_expires_at INTEGER;
--> statement-breakpoint
ALTER TABLE company ADD COLUMN roster_slimmed INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE approvals ADD COLUMN decided_by TEXT NOT NULL DEFAULT 'boss';
--> statement-breakpoint
ALTER TABLE approvals ADD COLUMN decision_basis TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE approvals ADD COLUMN estimate_amount REAL;
--> statement-breakpoint
ALTER TABLE artifacts ADD COLUMN project_name TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE artifacts ADD COLUMN role TEXT NOT NULL DEFAULT 'process';
--> statement-breakpoint
ALTER TABLE artifacts ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE artifacts ADD COLUMN duration TEXT NOT NULL DEFAULT '';
