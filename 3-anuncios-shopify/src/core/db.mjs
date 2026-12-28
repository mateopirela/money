import { DatabaseSync } from 'node:sqlite';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.mjs';

const SCHEMA = `
PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS customers(
  id TEXT PRIMARY KEY, email TEXT NOT NULL, store_domain TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'lead',
  email_confirmed_at TEXT, stripe_customer_id TEXT, referral_code TEXT, source TEXT, created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS customers_uniq ON customers(email, store_domain);
CREATE TABLE IF NOT EXISTS orders(
  id TEXT PRIMARY KEY, customer_id TEXT NOT NULL REFERENCES customers(id), plan TEXT NOT NULL,
  store_url TEXT NOT NULL, product_url TEXT, status TEXT NOT NULL, -- pending_confirm|paid|queued|running|delivered|needs_input|failed|refunded
  external_ref TEXT UNIQUE, revision_of TEXT, notes TEXT, amount_usd REAL NOT NULL DEFAULT 0,
  result_json TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL, dedupe_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0, run_after TEXT NOT NULL,
  locked_until TEXT, last_error TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS treg_calls(
  id TEXT PRIMARY KEY, call_id TEXT, endpoint TEXT NOT NULL, customer_id TEXT NOT NULL, cost_micro INTEGER NOT NULL,
  status INTEGER, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS prospects(
  id TEXT PRIMARY KEY, store_domain TEXT NOT NULL UNIQUE, niche TEXT, stage TEXT NOT NULL, -- found|qualified|rejected|sampled|ready|contacted|replied|won|lost|suppressed
  score REAL, signal_json TEXT, reject_reason TEXT, contact_email TEXT, contact_source TEXT, email_status TEXT,
  sample_order_id TEXT, touches INTEGER NOT NULL DEFAULT 0, last_touch_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages(
  id TEXT PRIMARY KEY, channel TEXT NOT NULL, kind TEXT NOT NULL, to_addr TEXT NOT NULL, subject TEXT, body TEXT,
  status TEXT NOT NULL, provider_id TEXT, prospect_id TEXT, order_id TEXT, error TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS suppressions(value TEXT PRIMARY KEY, reason TEXT NOT NULL, created_at TEXT NOT NULL); -- email o dominio en minúsculas
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, kind TEXT NOT NULL, ref TEXT, data TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT NOT NULL);
`;

const open = new Map();
export function db() {
  const file = resolve(config().dataDir, 'app.db');
  if (!open.has(file)) {
    const d = new DatabaseSync(file);
    d.exec(SCHEMA);
    open.set(file, d);
  }
  return open.get(file);
}
export const now = () => new Date().toISOString();
export const newId = (prefix) => `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 20)}`;

export function tx(fn) {
  const d = db();
  d.exec('BEGIN IMMEDIATE');
  try { const r = fn(d); d.exec('COMMIT'); return r; } catch (e) { d.exec('ROLLBACK'); throw e; }
}
/** Registro de lo que hizo el sistema. `data` nunca lleva claves. */
export function logEvent(kind, ref = null, data = {}) {
  db().prepare('INSERT INTO events(kind,ref,data,created_at) VALUES(?,?,?,?)').run(kind, ref, JSON.stringify(data), now());
}
export const kvGet = (key) => { const r = db().prepare('SELECT value FROM kv WHERE key=?').get(key); return r ? JSON.parse(r.value) : null; };
export const kvSet = (key, value) => db().prepare(
  'INSERT INTO kv VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at',
).run(key, JSON.stringify(value), now());

export function isSuppressed(emailOrDomain) {
  const v = String(emailOrDomain).toLowerCase().trim();
  const domain = v.includes('@') ? v.split('@')[1] : v;
  return !!db().prepare('SELECT 1 FROM suppressions WHERE value IN (?,?)').get(v, domain);
}
export const suppress = (value, reason) => db().prepare('INSERT OR IGNORE INTO suppressions VALUES(?,?,?)')
  .run(String(value).toLowerCase().trim(), reason, now());
