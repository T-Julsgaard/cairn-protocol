// SQLite storage for the Cairn reference registry (node:sqlite, FTS5).
// Migrations are append-only: never edit an applied migration, add a new one.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const MIGRATIONS = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
      CREATE TABLE sources (
        id TEXT PRIMARY KEY,
        adapter TEXT NOT NULL,
        name TEXT NOT NULL,
        homepage TEXT,
        config_json TEXT NOT NULL DEFAULT '{}',
        default_visibility TEXT NOT NULL DEFAULT 'public',
        last_sync_at TEXT,
        last_success_at TEXT,
        last_status TEXT,
        last_error TEXT,
        last_cursor TEXT,
        source_version TEXT
      );
      CREATE TABLE records (
        id TEXT PRIMARY KEY,
        type TEXT NOT NULL CHECK (type IN ('statement','process','evidence')),
        title TEXT NOT NULL,
        origin TEXT NOT NULL,
        source_id TEXT REFERENCES sources(id),
        visibility TEXT NOT NULL,
        public_stub INTEGER NOT NULL DEFAULT 0,
        content_hash TEXT NOT NULL,
        record_json TEXT NOT NULL,
        subkind TEXT,
        status TEXT,
        first_seen_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        removed_at TEXT
      );
      CREATE INDEX records_type ON records(type);
      CREATE INDEX records_source ON records(source_id);
      CREATE TABLE record_versions (
        id TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        record_json TEXT NOT NULL,
        seen_at TEXT NOT NULL,
        sync_run_id INTEGER,
        PRIMARY KEY (id, content_hash)
      );
      CREATE TABLE about (
        record_id TEXT NOT NULL,
        statement_id TEXT NOT NULL,
        PRIMARY KEY (record_id, statement_id)
      );
      CREATE INDEX about_statement ON about(statement_id);
      CREATE TABLE links (
        src TEXT NOT NULL,
        rel TEXT NOT NULL,
        dst TEXT,
        url TEXT,
        confidence REAL,
        note TEXT
      );
      CREATE INDEX links_src ON links(src);
      CREATE INDEX links_dst ON links(dst);
      CREATE TABLE identifiers (
        record_id TEXT NOT NULL,
        scheme TEXT NOT NULL,
        value_norm TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY (record_id, scheme, value_norm)
      );
      CREATE INDEX identifiers_lookup ON identifiers(scheme, value_norm);
      CREATE TABLE matches (
        a TEXT NOT NULL,
        b TEXT NOT NULL,
        score REAL NOT NULL,
        method TEXT NOT NULL,
        reasons_json TEXT NOT NULL,
        decision TEXT NOT NULL DEFAULT 'candidate' CHECK (decision IN ('candidate','confirmed','rejected')),
        decided_by TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (a, b)
      );
      CREATE TABLE sync_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        source_id TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL,
        added INTEGER NOT NULL DEFAULT 0,
        updated INTEGER NOT NULL DEFAULT 0,
        unchanged INTEGER NOT NULL DEFAULT 0,
        removed INTEGER NOT NULL DEFAULT 0,
        rejected INTEGER NOT NULL DEFAULT 0,
        source_version TEXT,
        messages_json TEXT NOT NULL DEFAULT '[]'
      );
      CREATE VIRTUAL TABLE records_fts USING fts5(id UNINDEXED, title, body, tokenize = 'porter unicode61');
    `,
  },
  {
    version: 2,
    name: 'local contributions and audit log',
    sql: `
      CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at TEXT NOT NULL,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT,
        detail_json TEXT NOT NULL DEFAULT '{}'
      );
    `,
  },
  {
    version: 3,
    name: 'change log for incremental feeds',
    // A monotonic sequence (not timestamps, which collide within a millisecond) so a
    // change feed cursor never skips a change. Maintained by triggers on records.
    sql: `
      CREATE TABLE change_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        record_id TEXT NOT NULL,
        at TEXT NOT NULL
      );
      CREATE INDEX change_log_record ON change_log(record_id, seq);
      INSERT INTO change_log (record_id, at) SELECT id, MAX(updated_at, COALESCE(removed_at, '')) FROM records ORDER BY MAX(updated_at, COALESCE(removed_at, '')), id;
      CREATE TRIGGER records_change_insert AFTER INSERT ON records BEGIN
        INSERT INTO change_log (record_id, at) VALUES (NEW.id, NEW.updated_at);
      END;
      CREATE TRIGGER records_change_update AFTER UPDATE OF content_hash, removed_at ON records
        WHEN OLD.content_hash IS NOT NEW.content_hash OR OLD.removed_at IS NOT NEW.removed_at BEGIN
        INSERT INTO change_log (record_id, at) VALUES (NEW.id, COALESCE(NEW.removed_at, NEW.updated_at));
      END;
    `,
  },
  {
    version: 4,
    name: 'full-text rowid map',
    // records_fts.id is UNINDEXED, so deleting by id scanned the whole index on every
    // re-index (quadratic ingest). This map lets re-indexing delete by FTS rowid instead.
    sql: `
      CREATE TABLE fts_map (record_id TEXT PRIMARY KEY, fts_rowid INTEGER NOT NULL);
      INSERT OR REPLACE INTO fts_map (record_id, fts_rowid) SELECT id, rowid FROM records_fts ORDER BY rowid;
      DELETE FROM records_fts WHERE rowid NOT IN (SELECT fts_rowid FROM fts_map);
    `,
  },
  {
    version: 5,
    name: 'live records per source index',
    // Per-source counts of live records (source lists, problem views, the MCP overview) read every
    // row of a large source without it: about 2.6 ms per count for 1,800 records, 0.07 ms with it.
    sql: `
      CREATE INDEX records_source_live ON records(source_id) WHERE removed_at IS NULL;
    `,
  },
];

export function openDatabase(path = ':memory:') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    // busy_timeout first: switching to WAL and migrating can meet another process doing the same.
    db.exec('PRAGMA busy_timeout = 10000; PRAGMA foreign_keys = ON;');
    // Changing the journal mode can report "locked" without consulting the busy handler while another
    // process is creating the file, so retry it briefly.
    retryLocked(() => db.exec('PRAGMA journal_mode = WAL;'));
    migrate(db);
  } catch (e) {
    db.close(); // release the file (Windows cannot rename an open file)
    throw e;
  }
  return db;
}

/** True for SQLite errors that mean the file itself is damaged or is not a database. */
export function isCorruptionError(e) {
  return /file is not a database|database disk image is malformed|malformed database schema|SQLITE_(CORRUPT|NOTADB)/i.test(String(e?.message || e));
}

/** Run fn, retrying for up to about 5 s while SQLite reports the database as locked or busy. */
export function retryLocked(fn, { attempts = 100 } = {}) {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) {
      if (i >= attempts || !/locked|busy/i.test(String(e.message))) throw e;
      Atomics.wait(pause, 0, 0, 20 + Math.floor(Math.random() * 40)); // synchronous sleep; node:sqlite is synchronous too
    }
  }
}

export function migrate(db) {
  retryLocked(() => db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)'));
  const isApplied = db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?');
  const done = [];
  for (const m of MIGRATIONS) {
    if (isApplied.get(m.version)) continue;
    // IMMEDIATE takes the write lock (waiting via busy_timeout); then re-check, because another
    // process may have applied this migration while we waited.
    db.exec('BEGIN IMMEDIATE');
    if (isApplied.get(m.version)) { db.exec('COMMIT'); continue; }
    try {
      db.exec(m.sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, new Date().toISOString());
      db.exec('COMMIT');
      done.push(m.version);
    } catch (e) {
      db.exec('ROLLBACK');
      throw new Error(`Migration ${m.version} (${m.name}) failed: ${e.message}`);
    }
  }
  return done;
}

export function schemaVersion(db) {
  return db.prepare('SELECT MAX(version) v FROM schema_migrations').get().v || 0;
}

/**
 * Write transaction. IMMEDIATE takes the write lock up front, so a concurrent writer makes us
 * wait (busy_timeout) instead of failing with SQLITE_BUSY_SNAPSHOT halfway through.
 */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
