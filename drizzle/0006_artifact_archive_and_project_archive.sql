ALTER TABLE artifacts ADD COLUMN archived integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE artifacts ADD COLUMN archived_at integer;
--> statement-breakpoint
CREATE TABLE archived_projects (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  project_name text NOT NULL,
  archived_at integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX archived_projects_project_name_unique ON archived_projects (project_name);
