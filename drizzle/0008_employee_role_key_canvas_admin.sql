ALTER TABLE employees ADD COLUMN role_key text NOT NULL DEFAULT '';
--> statement-breakpoint
UPDATE employees SET role_key = 'canvas_admin', channel = 'muse', api_config_id = NULL WHERE title = '画布管理员' AND fixed = 0;
