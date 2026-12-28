// Almacén de documentos con dos motores y la misma interfaz:
// SQLite para local y pruebas, Supabase (PostgREST) para producción.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export async function openStore(config) {
  const { supabaseUrl, supabaseKey, sqlitePath } = config.store;
  return supabaseUrl && supabaseKey ? supabaseStore(supabaseUrl, supabaseKey) : sqliteStore(sqlitePath);
}

const FIELD = /^[A-Za-z][A-Za-z0-9_]*$/;
const checkField = (f) => {
  if (!FIELD.test(f)) throw new Error(`campo no válido: ${f}`);
  return f;
};

/** Lectura, cambio y escritura sin pisar a otro proceso. fn recibe el doc (o null) y devuelve el nuevo. */
async function casUpdate(read, write, insert, fn) {
  for (let i = 0; i < 8; i++) {
    const cur = await read();
    const next = await fn(cur ? structuredClone(cur.doc) : null);
    if (next === undefined || next === null) return cur ? cur.doc : null;
    if (cur ? await write(next, cur.rev) : await insert(next)) return next;
  }
  throw new Error('demasiados conflictos al actualizar');
}

export async function sqliteStore(path = ':memory:') {
  const { DatabaseSync } = await import('node:sqlite');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS docs (
      collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
      rev INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      PRIMARY KEY (collection, id))`);
  const now = () => new Date().toISOString();
  const row = (c, id) => db.prepare('SELECT data, rev FROM docs WHERE collection=? AND id=?').get(c, id);
  const store = {
    async get(c, id) {
      const r = row(c, id);
      return r ? JSON.parse(r.data) : null;
    },
    async put(c, id, doc) {
      db.prepare(`INSERT INTO docs VALUES (?,?,?,1,?,?) ON CONFLICT(collection,id)
        DO UPDATE SET data=excluded.data, rev=rev+1, updated_at=excluded.updated_at`)
        .run(c, id, JSON.stringify({ ...doc, id }), now(), now());
    },
    async insert(c, id, doc) {
      return db.prepare('INSERT OR IGNORE INTO docs VALUES (?,?,?,1,?,?)')
        .run(c, id, JSON.stringify({ ...doc, id }), now(), now()).changes === 1;
    },
    update: (c, id, fn) => casUpdate(
      async () => { const r = row(c, id); return r ? { doc: JSON.parse(r.data), rev: r.rev } : null; },
      async (doc, rev) => db.prepare('UPDATE docs SET data=?, rev=rev+1, updated_at=? WHERE collection=? AND id=? AND rev=?')
        .run(JSON.stringify({ ...doc, id }), now(), c, id, rev).changes === 1,
      (doc) => store.insert(c, id, doc), fn),
    async delete(c, id) {
      db.prepare('DELETE FROM docs WHERE collection=? AND id=?').run(c, id);
    },
    async list(c, { where = {}, limit = 1000, offset = 0, newestFirst = false } = {}) {
      const keys = Object.keys(where).map(checkField);
      const sql = `SELECT data FROM docs WHERE collection=? ${keys.map((k) => `AND json_extract(data,'$.${k}')=?`).join(' ')}
        ORDER BY created_at ${newestFirst ? 'DESC' : 'ASC'}, id LIMIT ? OFFSET ?`;
      const vals = keys.map((k) => (typeof where[k] === 'boolean' ? Number(where[k]) : where[k]));
      return db.prepare(sql).all(c, ...vals, limit, offset).map((r) => JSON.parse(r.data));
    },
    close: () => db.close(),
  };
  return store;
}

export function supabaseStore(url, key, fetchImpl = fetch) {
  const base = `${url}/rest/v1/p5_docs`;
  const eq = (v) => `eq.${v}`;
  async function req(method, params, body, prefer) {
    const q = new URLSearchParams(params);
    const res = await fetchImpl(`${base}?${q}`, {
      method,
      headers: {
        apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json',
        ...(prefer ? { Prefer: prefer } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) throw new Error(`almacén ${method} ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const text = await res.text();
    return text ? JSON.parse(text) : [];
  }
  const now = () => new Date().toISOString();
  const read = async (c, id) => (await req('GET', { select: 'data,rev', collection: eq(c), id: eq(id) }))[0] || null;
  const store = {
    get: async (c, id) => (await read(c, id))?.data ?? null,
    put: async (c, id, doc) => { await store.update(c, id, () => doc); },
    insert: async (c, id, doc) => (await req('POST', { on_conflict: 'collection,id' },
      { collection: c, id, data: { ...doc, id }, updated_at: now() },
      'resolution=ignore-duplicates,return=representation')).length === 1,
    update: (c, id, fn) => casUpdate(
      async () => { const r = await read(c, id); return r ? { doc: r.data, rev: r.rev } : null; },
      async (doc, rev) => (await req('PATCH', { collection: eq(c), id: eq(id), rev: eq(rev) },
        { data: { ...doc, id }, rev: rev + 1, updated_at: now() }, 'return=representation')).length === 1,
      (doc) => store.insert(c, id, doc), fn),
    delete: async (c, id) => { await req('DELETE', { collection: eq(c), id: eq(id) }); },
    list: async (c, { where = {}, limit = 1000, offset = 0, newestFirst = false } = {}) => {
      const p = { select: 'data', collection: eq(c), order: `created_at.${newestFirst ? 'desc' : 'asc'},id.asc`, limit, offset };
      for (const [k, v] of Object.entries(where)) p[`data->>${checkField(k)}`] = eq(v);
      return (await req('GET', p)).map((r) => r.data);
    },
    close() {},
  };
  return store;
}
