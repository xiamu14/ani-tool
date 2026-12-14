import { Database } from "bun:sqlite";
import type { RuntimePaths } from "../shared/paths.ts";
import { ensureRuntimeDirs } from "../shared/paths.ts";

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS kv_entries (
  namespace TEXT NOT NULL,
  key TEXT NOT NULL,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (namespace, key)
);

CREATE TABLE IF NOT EXISTS auth_meta (
  service TEXT NOT NULL,
  profile TEXT NOT NULL,
  injection_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (service, profile)
);

CREATE TABLE IF NOT EXISTS response_cache (
  cache_key TEXT PRIMARY KEY,
  service TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  tier TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  status_code INTEGER,
  immutable INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_response_cache_service
  ON response_cache(service);

CREATE TABLE IF NOT EXISTS skill_feedback (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_name TEXT NOT NULL,
  outcome TEXT NOT NULL,
  note TEXT NOT NULL,
  agent TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_skill_feedback_name
  ON skill_feedback(skill_name);
`;

export function openStateDatabase(paths: RuntimePaths): Database {
  ensureRuntimeDirs(paths);
  const db = new Database(paths.databaseFile, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA busy_timeout = 3000;");
  db.exec(SCHEMA_SQL);
  return db;
}
