// Una sola interfaz para Postgres real (DATABASE_URL) y PGlite (pruebas y local).
import { readFile } from 'node:fs/promises';

const ESQUEMA = new URL('./esquema.sql', import.meta.url);

export async function crearDb({ url, carpeta } = {}) {
  let db;
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 10000 });
    pool.on('error', (e) => console.error('Postgres cerró una conexión libre:', e.message)); // sin esto, Node termina el proceso
    const envolver = (c) => ({ filas: async (sql, p = []) => (await c.query(sql, p)).rows });
    db = {
      ...envolver(pool),
      async tx(fn) {
        const c = await pool.connect();
        try {
          await c.query('begin');
          const r = await fn(conUna(envolver(c)));
          await c.query('commit');
          return r;
        } catch (e) {
          await c.query('rollback').catch(() => {});
          throw e;
        } finally { c.release(); }
      },
      script: (sql) => pool.query(sql),
      cerrar: () => pool.end(),
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const lite = await PGlite.create(carpeta);
    const envolver = (c) => ({ filas: async (sql, p = []) => (await c.query(sql, p)).rows });
    db = {
      ...envolver(lite),
      tx: (fn) => lite.transaction((t) => fn(conUna(envolver(t)))),
      script: (sql) => lite.exec(sql),
      cerrar: () => lite.close(),
    };
  }
  return conUna(db);
}

// filas() devuelve todas; una() devuelve la primera o null.
function conUna(db) {
  db.una = async (sql, p) => (await db.filas(sql, p))[0] ?? null;
  return db;
}

export async function migrar(db) {
  await db.script(await readFile(ESQUEMA, 'utf8'));
}
