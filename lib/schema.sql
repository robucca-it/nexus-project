PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  agency TEXT NOT NULL CHECK (agency IN ('NRT','WPB','ALL')),
  role TEXT NOT NULL CHECK (role IN ('admin','staff')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  contact_name TEXT,
  phone TEXT,
  city TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY,
  agency TEXT CHECK (agency IN ('NRT','WPB')),
  client_name TEXT NOT NULL,
  contact_name TEXT,
  phone TEXT,
  city TEXT,
  summary TEXT,
  services TEXT,
  budget_text TEXT,
  deadline_text TEXT,
  missing_info TEXT,
  raw_text TEXT,
  status TEXT NOT NULL DEFAULT 'baru',
  owner_id INTEGER REFERENCES users(id),
  ai_extracted INTEGER NOT NULL DEFAULT 0,
  project_id INTEGER REFERENCES projects(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS leads_status_idx ON leads(status);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  agency TEXT NOT NULL CHECK (agency IN ('NRT','WPB')),
  client_id INTEGER NOT NULL REFERENCES clients(id),
  title TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('proyek','retainer')),
  status TEXT NOT NULL DEFAULT 'draf',
  scope TEXT,
  dp_received INTEGER NOT NULL DEFAULT 0 CHECK (dp_received IN (0,1)),
  revision_limit INTEGER,
  start_date TEXT,
  due_date TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS projects_client_idx ON projects(client_id);
CREATE INDEX IF NOT EXISTS projects_status_idx ON projects(status);

CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'todo',
  ai_generated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS tasks_project_idx ON tasks(project_id);
CREATE INDEX IF NOT EXISTS tasks_assignee_idx ON tasks(assignee_id, status);

CREATE TABLE IF NOT EXISTS content_items (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  publish_date TEXT NOT NULL,
  platform TEXT NOT NULL,
  pillar TEXT,
  idea TEXT NOT NULL,
  caption TEXT,
  status TEXT NOT NULL DEFAULT 'ide',
  ai_generated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS content_project_date_idx ON content_items(project_id, publish_date);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  period TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, period)
);

-- Jejak pemakaian AI: untuk audit dan memantau biaya.
CREATE TABLE IF NOT EXISTS ai_logs (
  id INTEGER PRIMARY KEY,
  feature TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  model TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  ok INTEGER NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
