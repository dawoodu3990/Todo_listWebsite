import fs from 'node:fs';
import path from 'node:path';
import { DATABASE_URL, DATA_DIR } from './config.js';

// Production uses a Postgres server. Without DATABASE_URL the app runs PGlite,
// which is Postgres embedded in the process, so both use exactly the same SQL.
let run, runScript, close;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  full_name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  date_of_birth DATE NOT NULL,
  occupation TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  email_verified BOOLEAN NOT NULL DEFAULT FALSE,
  email_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  push_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  remind_before_min INTEGER NOT NULL DEFAULT 30,
  overdue_every_min INTEGER NOT NULL DEFAULT 180,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS email_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN ('homework','personal','work','physical','family')),
  due_at TIMESTAMPTZ NOT NULL,
  time_limit_min INTEGER,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  remind_before_min INTEGER,
  due_soon_sent_at TIMESTAMPTZ,
  time_up_sent_at TIMESTAMPTZ,
  last_overdue_at TIMESTAMPTZ,
  overdue_count INTEGER NOT NULL DEFAULT 0,
  google_event_id TEXT,
  google_dirty BOOLEAN NOT NULL DEFAULT TRUE,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tasks_user_due ON tasks (user_id, due_at);
CREATE INDEX IF NOT EXISTS tasks_open_due ON tasks (due_at) WHERE completed_at IS NULL;
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS google_accounts (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  refresh_token TEXT NOT NULL,
  needs_reconnect BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS google_deletes (
  event_id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export async function initDb({ memory = false } = {}) {
  if (DATABASE_URL && !memory) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: DATABASE_URL, max: 10 });
    pool.on('error', (e) => console.error('Database connection lost:', e.message));
    run = (sql, params) => pool.query(sql, params);
    runScript = (sql) => pool.query(sql);
    close = () => pool.end();
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    if (!memory) fs.mkdirSync(DATA_DIR, { recursive: true });
    const lite = memory ? new PGlite() : new PGlite(path.join(DATA_DIR, 'pg'));
    run = (sql, params) => lite.query(sql, params);
    runScript = (sql) => lite.exec(sql);
    close = () => lite.close();
  }
  await runScript(SCHEMA);
}

export const query = async (sql, params = []) => (await run(sql, params)).rows;
export const one = async (sql, params = []) => (await query(sql, params))[0];
export const closeDb = () => close();
