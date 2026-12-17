CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('google_access_token',     NULL),
  ('google_refresh_token',    NULL),
  ('google_token_expires_at', NULL),
  ('drive_root_folder_id',    ''),
  ('upload_code',             ''),
  ('upload_enabled',          'false'),
  ('gallery_enabled',         'false'),
  ('gallery_allow_download',  'false'),
  ('max_file_size_mb',        '10240'),
  ('allowed_extensions',      'mp4,mov,mkv,webm,avi,m4v,jpg,jpeg,png,webp,gif');

CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  drive_folder_id TEXT UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY,
  session_identifier TEXT UNIQUE NOT NULL,
  collection_id TEXT REFERENCES collections(id) ON DELETE SET NULL,
  original_filename TEXT,
  file_size INTEGER,
  mime_type TEXT,
  uploader_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','uploading','processing','completed','failed','cancelled')),
  bytes_received INTEGER NOT NULL DEFAULT 0,
  drive_session_url TEXT,
  drive_file_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  collection_id TEXT REFERENCES collections(id) ON DELETE SET NULL,
  upload_session_id TEXT REFERENCES upload_sessions(id) ON DELETE SET NULL,
  original_filename TEXT,
  mime_type TEXT,
  file_size INTEGER,
  drive_file_id TEXT UNIQUE NOT NULL,
  drive_web_view_link TEXT,
  uploader_name TEXT,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_uploads_collection     ON uploads (collection_id);
CREATE INDEX IF NOT EXISTS idx_uploads_session        ON uploads (upload_session_id);
CREATE INDEX IF NOT EXISTS idx_upload_sessions_status ON upload_sessions (status);
CREATE INDEX IF NOT EXISTS idx_collections_active     ON collections (is_active);
