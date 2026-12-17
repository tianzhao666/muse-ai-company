CREATE TABLE meetings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL DEFAULT '',
  title_locked INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER
);
--> statement-breakpoint
ALTER TABLE company ADD COLUMN current_meeting_id INTEGER;
--> statement-breakpoint
ALTER TABLE messages ADD COLUMN meeting_id INTEGER;
--> statement-breakpoint
ALTER TABLE tasks ADD COLUMN meeting_id INTEGER;
--> statement-breakpoint
ALTER TABLE dispatches ADD COLUMN meeting_id INTEGER;
--> statement-breakpoint
INSERT INTO meetings (title, title_locked, status, created_at, updated_at)
SELECT
  CASE
    WHEN EXISTS (SELECT 1 FROM messages WHERE content LIKE '%桌上的小江南%') THEN '《桌上的小江南》测试片'
    ELSE '历史会议 ' || strftime('%m-%d', (SELECT MIN(created_at) FROM messages) / 1000, 'unixepoch', 'localtime')
  END,
  1,
  'active',
  (SELECT MIN(created_at) FROM messages),
  (SELECT MAX(created_at) FROM messages)
WHERE EXISTS (SELECT 1 FROM messages);
--> statement-breakpoint
UPDATE messages SET meeting_id = (SELECT MIN(id) FROM meetings) WHERE meeting_id IS NULL AND EXISTS (SELECT 1 FROM meetings);
--> statement-breakpoint
UPDATE tasks SET meeting_id = (SELECT MIN(id) FROM meetings) WHERE meeting_id IS NULL AND EXISTS (SELECT 1 FROM meetings);
--> statement-breakpoint
UPDATE dispatches SET meeting_id = (SELECT MIN(id) FROM meetings) WHERE meeting_id IS NULL AND EXISTS (SELECT 1 FROM meetings);
--> statement-breakpoint
UPDATE company SET current_meeting_id = (SELECT MIN(id) FROM meetings) WHERE current_meeting_id IS NULL AND EXISTS (SELECT 1 FROM meetings);
