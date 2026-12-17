DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE company (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL DEFAULT 'AI公司',
  type_key TEXT NOT NULL DEFAULT '',
  type_label TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  boss_title TEXT NOT NULL DEFAULT '主人',
  secretary_name TEXT NOT NULL DEFAULT '桃',
  sop TEXT NOT NULL DEFAULT '',
  founded INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE departments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#8fa3bf',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE api_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'text',
  base_url TEXT NOT NULL DEFAULT '',
  api_key TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  models_json TEXT NOT NULL DEFAULT '[]',
  health TEXT NOT NULL DEFAULT 'unknown',
  health_note TEXT NOT NULL DEFAULT '',
  checked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  department_id INTEGER,
  title TEXT NOT NULL DEFAULT '',
  persona TEXT NOT NULL DEFAULT '',
  duties TEXT NOT NULL DEFAULT '',
  skills TEXT NOT NULL DEFAULT '',
  permissions TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL DEFAULT 'muse',
  category TEXT NOT NULL DEFAULT 'general',
  api_config_id INTEGER,
  platform TEXT NOT NULL DEFAULT '',
  color TEXT NOT NULL DEFAULT '#f28ba8',
  fixed INTEGER NOT NULL DEFAULT 0,
  suspended INTEGER NOT NULL DEFAULT 0,
  memory_note TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  employee_id INTEGER,
  status TEXT NOT NULL DEFAULT 'preparing',
  depends_on TEXT NOT NULL DEFAULT '',
  estimate TEXT NOT NULL DEFAULT '',
  actual_cost TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL DEFAULT '',
  reject_reason TEXT NOT NULL DEFAULT '',
  block_reason TEXT NOT NULL DEFAULT '',
  canvas_project TEXT NOT NULL DEFAULT '',
  source_message_id INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_kind TEXT NOT NULL,
  employee_id INTEGER,
  sender_name TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  task_id INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE dispatches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT NOT NULL UNIQUE,
  message_id INTEGER,
  stage TEXT NOT NULL DEFAULT '已收到指令',
  status TEXT NOT NULL DEFAULT 'running',
  note TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);
--> statement-breakpoint
CREATE TABLE approvals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  estimate TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  task_id INTEGER,
  employee_id INTEGER,
  created_at INTEGER NOT NULL,
  decided_at INTEGER
);
--> statement-breakpoint
CREATE TABLE ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL DEFAULT 'muse',
  label TEXT NOT NULL,
  amount REAL,
  note TEXT NOT NULL DEFAULT '',
  task_id INTEGER,
  employee_id INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE artifacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL DEFAULT 'text',
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  blob_key TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  task_id INTEGER,
  employee_id INTEGER,
  created_at INTEGER NOT NULL
);
