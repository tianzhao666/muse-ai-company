CREATE TABLE message_attachments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  meeting_id INTEGER,
  message_id INTEGER,
  kind TEXT NOT NULL,
  file_name TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT '',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  blob_key TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  extracted_text TEXT NOT NULL DEFAULT '',
  analysis TEXT NOT NULL DEFAULT '',
  analysis_status TEXT NOT NULL DEFAULT 'partial',
  analysis_note TEXT NOT NULL DEFAULT '',
  meta_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX idx_message_attachments_meeting ON message_attachments (meeting_id, id);
--> statement-breakpoint
CREATE INDEX idx_message_attachments_message ON message_attachments (message_id);
