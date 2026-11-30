// SQLite via sql.js (WASM) — better-sqlite3-compatible shim.
// Persists the whole DB to data/app.db.bin on change/exit.
const path = require('path');
const fs = require('fs');
const initSqlJs = require('sql.js');

const DATA_DIR = path.join(__dirname, '..', 'data');
for (const d of ['uploads', 'datasets']) fs.mkdirSync(path.join(DATA_DIR, d), { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'app.db.bin');

let SQL = null, raw = null, dirty = false;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','student')),
  display_name TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS topics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  parent_id INTEGER REFERENCES topics(id) ON DELETE CASCADE,
  UNIQUE(name, parent_id)
);
CREATE TABLE IF NOT EXISTS datasets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  filename TEXT NOT NULL,
  original_name TEXT,
  row_count INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  instructions TEXT NOT NULL,
  question_type TEXT NOT NULL DEFAULT 'mixed',
  topic_id INTEGER REFERENCES topics(id) ON DELETE SET NULL,
  subtopic TEXT,
  difficulty TEXT DEFAULT 'beginner' CHECK(difficulty IN ('beginner','intermediate','advanced')),
  dataset_id INTEGER REFERENCES datasets(id) ON DELETE SET NULL,
  marks REAL DEFAULT 10,
  time_limit_min INTEGER,
  hints TEXT,
  explanation TEXT,
  validation_config TEXT NOT NULL DEFAULT '{}',
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS tests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  duration_min INTEGER DEFAULT 60,
  passing_pct REAL DEFAULT 60,
  max_violations INTEGER DEFAULT 5,
  status TEXT DEFAULT 'draft' CHECK(status IN ('draft','published','archived')),
  token TEXT UNIQUE NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS test_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL,
  marks REAL,
  UNIQUE(test_id, question_id)
);
CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL REFERENCES tests(id) ON DELETE CASCADE,
  token TEXT UNIQUE NOT NULL,
  pair_key TEXT NOT NULL,
  student_name TEXT,
  status TEXT DEFAULT 'active' CHECK(status IN ('active','submitted','abandoned','expired','terminated')),
  score REAL,
  max_score REAL,
  violations INTEGER DEFAULT 0,
  phone_last_seen TEXT,
  started_at TEXT DEFAULT (datetime('now')),
  ended_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS attempt_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL REFERENCES questions(id),
  file_path TEXT,
  original_name TEXT,
  validation_result TEXT,
  score REAL,
  submitted_at TEXT,
  UNIQUE(attempt_id, question_id)
);
CREATE TABLE IF NOT EXISTS attempt_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  detail TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attempts_token ON attempts(token);
CREATE INDEX IF NOT EXISTS idx_aq_attempt ON attempt_questions(attempt_id);
`;

function scalar(sql, params = []) {
  const stmt = raw.prepare(sql);
  stmt.bind(params);
  const v = stmt.step() ? stmt.get()[0] : null;
  stmt.free();
  return v;
}

function prepare(sql) {
  const isSelect = /^\s*select/i.test(sql);
  return {
    run(...params) {
      const flat = params.flat();
      const stmt = raw.prepare(sql);
      stmt.bind(flat);
      while (stmt.step()) {} // drain (for INSERT..RETURNING etc.)
      stmt.free();
      dirty = true;
      return {
        changes: scalar('SELECT changes()'),
        lastInsertRowid: scalar('SELECT last_insert_rowid()'),
      };
    },
    get(...params) {
      const stmt = raw.prepare(sql);
      stmt.bind(params.flat());
      let row = null;
      if (stmt.step()) row = stmt.getAsObject();
      stmt.free();
      return row === null ? undefined : row;
    },
    all(...params) {
      const stmt = raw.prepare(sql);
      stmt.bind(params.flat());
      const out = [];
      while (stmt.step()) out.push(stmt.getAsObject());
      stmt.free();
      return out;
    },
    iterate(...params) {
      const stmt = raw.prepare(sql);
      stmt.bind(params.flat());
      return {
        [Symbol.iterator]() {
          return {
            next() {
              if (stmt.step()) return { value: stmt.getAsObject(), done: false };
              stmt.free();
              return { value: undefined, done: true };
            },
          };
        },
      };
    },
  };
}

function save() {
  if (!dirty || !raw) return;
  try {
    fs.writeFileSync(DB_FILE, Buffer.from(raw.export()));
    dirty = false;
  } catch (e) { console.error('[db] save failed:', e.message); }
}

async function init() {
  SQL = await initSqlJs();
  raw = fs.existsSync(DB_FILE) ? new SQL.Database(fs.readFileSync(DB_FILE)) : new SQL.Database();
  raw.run('PRAGMA foreign_keys = ON');
  raw.exec(SCHEMA);
  setInterval(save, 3000).unref();
  process.on('exit', save);
  process.on('SIGINT', () => { save(); process.exit(0); });
  process.on('SIGTERM', () => { save(); process.exit(0); });
}

const db = {
  prepare,
  exec: sql => { raw.exec(sql); dirty = true; },
  pragma: () => {},
  transaction(fn) {
    return (...args) => {
      raw.run('BEGIN');
      try {
        const r = fn(...args);
        raw.run('COMMIT');
        dirty = true;
        return r;
      } catch (e) {
        try { raw.run('ROLLBACK'); } catch {}
        throw e;
      }
    };
  },
  _save: save,
  _init: init,
};

module.exports = { db, DATA_DIR, initDb: init };
