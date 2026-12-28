import { db, now, kvGet, kvSet } from '../core/db.mjs';

const ready = new WeakSet();
/** Tablas propias de captación; el esquema común no se toca. Importes en centavos. */
export function gdb() {
  const d = db();
  if (!ready.has(d)) {
    d.exec(`CREATE TABLE IF NOT EXISTS growth_partners(
      id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, website TEXT NOT NULL,
      status TEXT NOT NULL, terms_at TEXT NOT NULL, confirm_sent_at TEXT, created_at TEXT NOT NULL); -- pending|active|blocked
    CREATE TABLE IF NOT EXISTS growth_ledger(
      id TEXT PRIMARY KEY, partner_id TEXT NOT NULL REFERENCES growth_partners(id), kind TEXT NOT NULL, -- earn|reversal|payout
      ref TEXT NOT NULL, customer_id TEXT, cents INTEGER NOT NULL, available_at TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(kind, ref));`);
    ready.add(d);
  }
  return d;
}
/** Contador diario sin IP ni identificadores. */
export function bump(name) {
  const key = `growth:n:${name}:${now().slice(0, 10)}`;
  db().prepare("INSERT INTO kv VALUES(?,'1',?) ON CONFLICT(key) DO UPDATE SET value=CAST(value AS INTEGER)+1, updated_at=excluded.updated_at").run(key, now());
}
export const counter = (name, sinceDay = '0000') => Number(db().prepare(
  "SELECT COALESCE(SUM(CAST(value AS INTEGER)),0) n FROM kv WHERE key LIKE ? AND substr(key,-10)>=?").get(`growth:n:${name}:%`, sinceDay).n);
export const daysAgo = (d, at = Date.now()) => new Date(at - d * 86400e3).toISOString();
export { kvGet, kvSet };
