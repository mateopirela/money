import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ledger (
  id INTEGER PRIMARY KEY, customer TEXT NOT NULL, feature TEXT, endpoint TEXT NOT NULL, call_id TEXT,
  idempotency_key TEXT, reserved_micro INTEGER NOT NULL, cost_micro INTEGER, status TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS businesses (
  id INTEGER PRIMARY KEY, place_id TEXT UNIQUE, name TEXT NOT NULL, domain TEXT, website TEXT, phone TEXT,
  address TEXT, city TEXT, state TEXT, vertical TEXT, rating REAL, reviews INTEGER, raw_json TEXT,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS studies (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL, vertical TEXT NOT NULL, city TEXT NOT NULL, state TEXT NOT NULL,
  business_id INTEGER REFERENCES businesses(id), customer TEXT NOT NULL, params_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, completed_at TEXT);
CREATE TABLE IF NOT EXISTS probes (
  id INTEGER PRIMARY KEY, study_id INTEGER NOT NULL REFERENCES studies(id), engine TEXT NOT NULL,
  question_idx INTEGER NOT NULL, question TEXT NOT NULL, rep INTEGER NOT NULL, status TEXT NOT NULL,
  answer TEXT, sources_json TEXT, call_id TEXT, cost_micro INTEGER, created_at TEXT NOT NULL,
  UNIQUE(study_id, engine, question_idx, rep));
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, email TEXT NOT NULL, name TEXT, business_id INTEGER REFERENCES businesses(id),
  stripe_customer_id TEXT UNIQUE, stripe_subscription_id TEXT, plan TEXT NOT NULL, status TEXT NOT NULL,
  brand_json TEXT, access_token TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY, token TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, business_id INTEGER REFERENCES businesses(id),
  study_id INTEGER REFERENCES studies(id), customer_id INTEGER REFERENCES customers(id), data_json TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, stripe_session_id TEXT UNIQUE NOT NULL, stripe_payment_intent TEXT, kind TEXT NOT NULL,
  amount_cents INTEGER, status TEXT NOT NULL, customer_id INTEGER REFERENCES customers(id), report_id INTEGER REFERENCES reports(id),
  source TEXT, details_json TEXT, created_at TEXT NOT NULL, fulfilled_at TEXT);
CREATE TABLE IF NOT EXISTS fixes (
  id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), report_id INTEGER NOT NULL REFERENCES reports(id),
  kind TEXT NOT NULL, title TEXT NOT NULL, content_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'proposed',
  result_json TEXT, created_at TEXT NOT NULL, applied_at TEXT);
CREATE TABLE IF NOT EXISTS prospects (
  id INTEGER PRIMARY KEY, business_id INTEGER UNIQUE NOT NULL REFERENCES businesses(id), channel TEXT NOT NULL,
  state TEXT NOT NULL, score REAL, signal_json TEXT, contact_name TEXT, contact_title TEXT, contact_email TEXT,
  email_status TEXT, email_verified_at TEXT, report_id INTEGER REFERENCES reports(id), touches INTEGER NOT NULL DEFAULT 0,
  last_touch_at TEXT, next_touch_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS suppressions (
  value TEXT PRIMARY KEY, reason TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, prospect_id INTEGER REFERENCES prospects(id), customer_id INTEGER REFERENCES customers(id),
  direction TEXT NOT NULL, kind TEXT NOT NULL, from_addr TEXT, to_addr TEXT, subject TEXT, body_text TEXT, body_html TEXT,
  message_id TEXT UNIQUE, in_reply_to TEXT, status TEXT NOT NULL, meta_json TEXT, created_at TEXT NOT NULL, sent_at TEXT);
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY, type TEXT NOT NULL, payload_json TEXT NOT NULL, dedupe_key TEXT UNIQUE, status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0, run_at TEXT NOT NULL, last_error TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS webhook_events (id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, type TEXT NOT NULL, entity TEXT, data_json TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(status, run_at);
CREATE INDEX IF NOT EXISTS prospects_state ON prospects(state, next_touch_at);
CREATE INDEX IF NOT EXISTS events_type ON events(type, created_at);
`;

/** Abre la base. Usa ':memory:' en pruebas. */
export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  return db;
}

/** Ejecuta fn dentro de una transacción. fn debe ser síncrona. */
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** insert(db, 'events', {type:'x'}) devuelve el id. */
export function insert(db, table, row) {
  const keys = Object.keys(row);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`;
  return Number(db.prepare(sql).run(...keys.map((k) => row[k] ?? null)).lastInsertRowid);
}

export function update(db, table, id, row) {
  const keys = Object.keys(row);
  db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`).run(...keys.map((k) => row[k] ?? null), id);
}

export const get = (db, sql, ...args) => db.prepare(sql).get(...args);
export const all = (db, sql, ...args) => db.prepare(sql).all(...args);
export const newToken = () => randomBytes(18).toString('base64url');

export function logEvent(ctx, type, entity, data = {}) {
  insert(ctx.db, 'events', { type, entity, data_json: JSON.stringify(data), created_at: ctx.now().toISOString() });
}
