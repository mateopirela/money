// Almacén de documentos: { collection, id, data }.
// create() inserta solo si no existe y dice si ganó: es la base de plazas, idempotencia y envíos únicos.
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';

const copy = (v) => structuredClone(v);

export class MemoryStore {
  constructor() { this.m = new Map(); }
  #c(c) { if (!this.m.has(c)) this.m.set(c, new Map()); return this.m.get(c); }
  async get(c, id) { const v = this.#c(c).get(id); return v === undefined ? null : copy(v); }
  async put(c, id, data) { this.#c(c).set(id, copy(data)); this.changed?.(); }
  async create(c, id, data) {
    if (this.#c(c).has(id)) return false;
    this.#c(c).set(id, copy(data)); this.changed?.(); return true;
  }
  async del(c, id) { this.#c(c).delete(id); this.changed?.(); }
  // Devuelve [{ id, data }] ordenado por id.
  async list(c, { prefix = '' } = {}) {
    return [...this.#c(c)].filter(([id]) => id.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, data]) => ({ id, data: copy(data) }));
  }
}

// Para desarrollo local. Un solo proceso.
export class FileStore extends MemoryStore {
  constructor(path) {
    super(); this.path = path;
    if (existsSync(path)) for (const [c, rows] of Object.entries(JSON.parse(readFileSync(path, 'utf8')))) this.m.set(c, new Map(Object.entries(rows)));
  }
  changed() {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(Object.fromEntries([...this.m].map(([c, rows]) => [c, Object.fromEntries(rows)]))));
    renameSync(tmp, this.path);
  }
}

export class SupabaseStore {
  constructor({ url, key, fetch: f = fetch, table = 'lse_docs' }) { this.base = `${url.replace(/\/$/, '')}/rest/v1/${table}`; this.key = key; this.f = f; }
  async #req(qs, init = {}) {
    // Las claves nuevas (sb_secret_…) van solo en apikey; las antiguas (JWT) también en Authorization.
    const auth = this.key.startsWith('sb_') ? {} : { authorization: `Bearer ${this.key}` };
    const r = await this.f(this.base + qs, { ...init, headers: { apikey: this.key, ...auth, 'content-type': 'application/json', ...init.headers }, signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`supabase ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const t = await r.text(); return t ? JSON.parse(t) : null;
  }
  #w(c, id) { return `collection=eq.${encodeURIComponent(c)}&id=eq.${encodeURIComponent(id)}`; }
  async get(c, id) { return (await this.#req(`?${this.#w(c, id)}&select=data`))[0]?.data ?? null; }
  async put(c, id, data) {
    await this.#req('?on_conflict=collection,id', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ collection: c, id, data, updated_at: new Date().toISOString() }) });
  }
  async create(c, id, data) {
    const rows = await this.#req('?on_conflict=collection,id&select=id', { method: 'POST', headers: { prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify({ collection: c, id, data }) });
    return rows.length === 1;
  }
  async del(c, id) { await this.#req(`?${this.#w(c, id)}`, { method: 'DELETE', headers: { prefer: 'return=minimal' } }); }
  async list(c, { prefix = '' } = {}) {
    const out = [], size = 1000;
    const like = prefix ? `&id=like.${encodeURIComponent(prefix.replace(/[\\%_*]/g, '\\$&') + '*')}` : '';
    for (let from = 0; ; from += size) {
      const rows = await this.#req(`?collection=eq.${encodeURIComponent(c)}${like}&select=id,data&order=id.asc&limit=${size}&offset=${from}`);
      out.push(...rows);
      if (rows.length < size) return out;
    }
  }
}

// Para un servidor propio. La web y el turno diario son dos procesos sobre el mismo archivo.
export class SqliteStore {
  constructor(path) {
    mkdirSync(dirname(path), { recursive: true });
    const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite'); // solo aquí: Vercel y GitHub no lo cargan
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS docs (collection TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (collection, id)) WITHOUT ROWID`);
  }
  async get(c, id) { const r = this.db.prepare('SELECT data FROM docs WHERE collection=? AND id=?').get(c, id); return r ? JSON.parse(r.data) : null; }
  async put(c, id, data) { this.db.prepare('INSERT INTO docs VALUES (?,?,?) ON CONFLICT(collection,id) DO UPDATE SET data=excluded.data').run(c, id, JSON.stringify(data)); }
  async create(c, id, data) { return Number(this.db.prepare('INSERT OR IGNORE INTO docs VALUES (?,?,?)').run(c, id, JSON.stringify(data)).changes) === 1; }
  async del(c, id) { this.db.prepare('DELETE FROM docs WHERE collection=? AND id=?').run(c, id); }
  async list(c, { prefix = '' } = {}) {
    return this.db.prepare('SELECT id, data FROM docs WHERE collection=? AND substr(id,1,length(?))=? ORDER BY id').all(c, prefix, prefix).map((r) => ({ id: r.id, data: JSON.parse(r.data) }));
  }
}

export function openStore(env = process.env) {
  if (env.LSE_SQLITE) return new SqliteStore(env.LSE_SQLITE);
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) return new SupabaseStore({ url: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_KEY });
  if (env.NODE_ENV === 'production' || env.VERCEL || env.GITHUB_ACTIONS) throw new Error('Faltan SUPABASE_URL y SUPABASE_SERVICE_KEY, o LSE_SQLITE');
  return new FileStore(env.LSE_STORE || new URL('../../.local/store.json', import.meta.url).pathname);
}
