import type { SqliteDatabase } from "./driver.js";

export const CURRENT_SCHEMA_VERSION = 6;

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decisions (
  id TEXT PRIMARY KEY,
  project_key TEXT,
  workstream_id TEXT,
  session_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  author_type TEXT NOT NULL CHECK (author_type IN ('agent', 'user')),
  decision_type TEXT NOT NULL CHECK (decision_type IN ('architecture', 'code_change', 'plan', 'note')),
  summary TEXT NOT NULL,
  diff TEXT,
  tags TEXT NOT NULL DEFAULT '[]',
  source TEXT,
  idempotency_key TEXT,
  metadata TEXT,
  timestamp TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS decisions_session_time
  ON decisions (session_id, archived, timestamp DESC);
CREATE INDEX IF NOT EXISTS decisions_project_time
  ON decisions (project_key, archived, timestamp DESC);
CREATE UNIQUE INDEX IF NOT EXISTS decisions_idempotency
  ON decisions (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE VIRTUAL TABLE IF NOT EXISTS decisions_fts USING fts5(
  summary,
  diff,
  tags,
  content='decisions',
  content_rowid='rowid',
  tokenize='porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS decisions_ai AFTER INSERT ON decisions BEGIN
  INSERT INTO decisions_fts(rowid, summary, diff, tags)
  VALUES (new.rowid, new.summary, new.diff, new.tags);
END;

CREATE TRIGGER IF NOT EXISTS decisions_ad AFTER DELETE ON decisions BEGIN
  INSERT INTO decisions_fts(decisions_fts, rowid, summary, diff, tags)
  VALUES ('delete', old.rowid, old.summary, old.diff, old.tags);
END;

CREATE TRIGGER IF NOT EXISTS decisions_au AFTER UPDATE ON decisions BEGIN
  INSERT INTO decisions_fts(decisions_fts, rowid, summary, diff, tags)
  VALUES ('delete', old.rowid, old.summary, old.diff, old.tags);
  INSERT INTO decisions_fts(rowid, summary, diff, tags)
  VALUES (new.rowid, new.summary, new.diff, new.tags);
END;

CREATE TABLE IF NOT EXISTS memory_entries (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('user', 'agent', 'project', 'workstream')),
  project_key TEXT,
  session_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('preference', 'fact', 'convention', 'lesson', 'constraint')),
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  char_count INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  source TEXT NOT NULL CHECK (source IN ('user', 'agent', 'review', 'import')),
  confidence REAL NOT NULL DEFAULT 0.5,
  trust TEXT NOT NULL CHECK (trust IN ('user', 'approved', 'agent')),
  supersedes_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_used_at TEXT
);

CREATE INDEX IF NOT EXISTS memory_scope_status
  ON memory_entries (scope, project_key, status, updated_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS memory_active_dedupe
  ON memory_entries (scope, ifnull(project_key, ''), content_hash)
  WHERE status = 'active';

CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
  content,
  content='memory_entries',
  content_rowid='rowid',
  tokenize='porter unicode61'
);

CREATE TRIGGER IF NOT EXISTS memory_ai AFTER INSERT ON memory_entries BEGIN
  INSERT INTO memory_fts(rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TRIGGER IF NOT EXISTS memory_ad AFTER DELETE ON memory_entries BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
END;

CREATE TRIGGER IF NOT EXISTS memory_au AFTER UPDATE ON memory_entries BEGIN
  INSERT INTO memory_fts(memory_fts, rowid, content) VALUES ('delete', old.rowid, old.content);
  INSERT INTO memory_fts(rowid, content) VALUES (new.rowid, new.content);
END;

CREATE TABLE IF NOT EXISTS memory_revisions (
  id TEXT PRIMARY KEY,
  memory_id TEXT NOT NULL REFERENCES memory_entries(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  source TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS memory_revisions_memory
  ON memory_revisions (memory_id, version DESC);

CREATE TABLE IF NOT EXISTS skills (
  id TEXT PRIMARY KEY,
  managed INTEGER NOT NULL DEFAULT 0,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'project')),
  project_key TEXT,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  source TEXT NOT NULL CHECK (source IN ('user', 'agent', 'review', 'import')),
  locked INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS skills_path_unique
  ON skills (scope, ifnull(project_key, ''), path);

CREATE TABLE IF NOT EXISTS skill_revisions (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  source TEXT NOT NULL,
  reason TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS skill_revisions_skill
  ON skill_revisions (skill_id, version DESC);

CREATE TABLE IF NOT EXISTS learning_proposals (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  scope TEXT NOT NULL,
  project_key TEXT,
  session_id TEXT,
  memory_kind TEXT,
  target_type TEXT NOT NULL,
  target_id TEXT,
  target_path TEXT,
  base_version INTEGER,
  base_hash TEXT,
  proposed_content TEXT NOT NULL,
  diff TEXT,
  evidence TEXT NOT NULL DEFAULT '[]',
  confidence REAL NOT NULL DEFAULT 0.5,
  status TEXT NOT NULL DEFAULT 'pending',
  source TEXT NOT NULL,
  review_run_id TEXT,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  applied_revision_id TEXT
);

CREATE INDEX IF NOT EXISTS proposals_status_time
  ON learning_proposals (status, created_at DESC);

CREATE TABLE IF NOT EXISTS review_runs (
  id TEXT PRIMARY KEY,
  host_session_id TEXT NOT NULL,
  workstream_session_id TEXT,
  agent TEXT NOT NULL,
  model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  signals TEXT NOT NULL DEFAULT '[]',
  result TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS context_snapshots (
  host_session_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  workstream_session_id TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('frozen', 'live')),
  rendered_text TEXT NOT NULL,
  rendered_hash TEXT NOT NULL,
  memory_version INTEGER NOT NULL,
  token_count INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  refreshed_at TEXT,
  PRIMARY KEY (host_session_id, agent)
);

CREATE TABLE IF NOT EXISTS host_sessions (
  host_session_id TEXT PRIMARY KEY,
  agent TEXT NOT NULL,
  project_key TEXT,
  workstream_id TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS locks (
  scope_key TEXT NOT NULL,
  path TEXT NOT NULL,
  owner_actor TEXT NOT NULL,
  host_session_id TEXT NOT NULL,
  acquired_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('advisory', 'strict')),
  PRIMARY KEY (scope_key, path)
);

CREATE INDEX IF NOT EXISTS locks_expiry ON locks (expires_at);

CREATE TABLE IF NOT EXISTS activity (
  id TEXT PRIMARY KEY,
  host_session_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  path TEXT,
  metadata TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS activity_session_time
  ON activity (host_session_id, created_at DESC);
`;

export interface MigrationResult {
  readonly from: number;
  readonly to: number;
}

export function readSchemaVersion(database: SqliteDatabase): number {
  const row = database.prepare("PRAGMA user_version").get<{ user_version: number }>();
  return row?.user_version ?? 0;
}

export function migrate(database: SqliteDatabase, now = new Date().toISOString()): MigrationResult {
  const initial = readSchemaVersion(database);
  if (initial > CURRENT_SCHEMA_VERSION) {
    throw new Error(
      `Database schema ${initial} is newer than this build (${CURRENT_SCHEMA_VERSION}).`,
    );
  }
  if (initial === CURRENT_SCHEMA_VERSION) {
    return { from: initial, to: initial };
  }

  let from = initial;
  database.exec("BEGIN IMMEDIATE");
  try {
    // Another process may have migrated the database while we waited for the lock.
    from = readSchemaVersion(database);
    if (from > CURRENT_SCHEMA_VERSION) {
      throw new Error(
        `Database schema ${from} is newer than this build (${CURRENT_SCHEMA_VERSION}).`,
      );
    }
    if (from === CURRENT_SCHEMA_VERSION) {
      database.exec("COMMIT");
      return { from, to: from };
    }

    if (from < 1) {
      database.exec(SCHEMA_V1);
      database
        .prepare("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)")
        .run(1, now);
      database.exec("PRAGMA user_version = 1");
    }
    if (from < 2) {
      database.exec("ALTER TABLE learning_proposals ADD COLUMN metadata TEXT");
      database
        .prepare("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)")
        .run(2, now);
      database.exec("PRAGMA user_version = 2");
    }
    if (from < 3) {
      database.exec(`
        CREATE TABLE IF NOT EXISTS skill_overlays (
          id TEXT PRIMARY KEY,
          skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
          version INTEGER NOT NULL,
          content TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('active', 'ready', 'merged', 'rejected', 'expired')),
          source TEXT NOT NULL CHECK (source IN ('user', 'agent', 'review', 'import')),
          confidence REAL NOT NULL DEFAULT 0.5,
          evidence TEXT NOT NULL DEFAULT '[]',
          base_version INTEGER NOT NULL,
          base_hash TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          merged_at TEXT,
          merged_revision_id TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS skill_overlays_active
          ON skill_overlays (skill_id)
          WHERE status IN ('active', 'ready');
        CREATE INDEX IF NOT EXISTS skill_overlays_skill
          ON skill_overlays (skill_id, created_at DESC);
      `);
      database
        .prepare("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)")
        .run(3, now);
      database.exec("PRAGMA user_version = 3");
    }
    if (from < 4) {
      database.exec("ALTER TABLE skills ADD COLUMN archived_path TEXT");
      database
        .prepare("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)")
        .run(4, now);
      database.exec("PRAGMA user_version = 4");
    }
    if (from < 5) {
      database.exec(`
        DROP INDEX IF EXISTS memory_active_dedupe;
        CREATE UNIQUE INDEX IF NOT EXISTS memory_active_dedupe_session
          ON memory_entries (
            scope,
            ifnull(project_key, ''),
            ifnull(session_id, ''),
            content_hash
          )
          WHERE status = 'active';
        ALTER TABLE context_snapshots ADD COLUMN project_key TEXT;
        DROP INDEX IF EXISTS decisions_idempotency;
        CREATE UNIQUE INDEX IF NOT EXISTS decisions_idempotency_session
          ON decisions (session_id, idempotency_key)
          WHERE idempotency_key IS NOT NULL;
      `);
      database
        .prepare("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)")
        .run(5, now);
      database.exec("PRAGMA user_version = 5");
    }

    if (from < 6) {
      database.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS skills_active_path_unique
          ON skills (scope, ifnull(project_key, ''), path)
          WHERE status = 'active';
      `);
      database
        .prepare("INSERT OR IGNORE INTO schema_migrations(version, applied_at) VALUES (?, ?)")
        .run(6, now);
      database.exec("PRAGMA user_version = 6");
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  return { from, to: CURRENT_SCHEMA_VERSION };
}

export function configureDatabase(database: SqliteDatabase): void {
  database.exec("PRAGMA busy_timeout = 5000");
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("PRAGMA synchronous = NORMAL");
}
