// ctx: todo lo que un módulo necesita. Las pruebas inyectan db, fetch, reloj y Claude falsos.
import { crearDb, migrar } from './db.js';
import { leerConfig } from './config.js';
import { crearTreg } from './treg.js';
import { crearCorreo } from './correo.js';
import { crearBuzon } from './buzon.js';
import { avisar } from './avisos.js';
import { encargar } from './ia.js';

export async function crearContexto({ env = process.env, db, fetch: f, ahora, claude, buzon, modulos = [] } = {}) {
  const config = leerConfig(env);
  const ctx = { config, fetch: f ?? globalThis.fetch, fetchSimulado: Boolean(f), ahora: ahora ?? (() => new Date()) };
  ctx.db = db ?? await crearDb({ url: config.databaseUrl, carpeta: env.CARPETA_DATOS || undefined });
  if (!config.databaseUrl) await migrar(ctx.db); // en producción migra el despliegue
  ctx.treg = crearTreg(ctx);
  ctx.correo = crearCorreo(ctx);
  ctx.buzon = buzon ?? (config.ventasSmtp && config.ventasImap ? crearBuzon({ smtpUrl: config.ventasSmtp, imapUrl: config.ventasImap }) : null);
  ctx.avisar = (a) => avisar(ctx, a);
  ctx.encargar = (t) => encargar(ctx, t);
  ctx.ajuste = async (clave, defecto = null) => (await ctx.db.una('select valor from ajustes where clave=$1', [clave]))?.valor ?? defecto;
  ctx.fijarAjuste = (clave, valor) => ctx.db.filas(
    `insert into ajustes (clave, valor) values ($1,$2) on conflict (clave) do update set valor=excluded.valor, actualizado=now()`,
    [clave, JSON.stringify(valor)]);
  if (claude) ctx.claude = claude;
  else if (config.anthropicKey) {
    const { default: Anthropic } = await import('@anthropic-ai/sdk');
    ctx.claude = new Anthropic({ apiKey: config.anthropicKey });
  }
  ctx.modulos = modulos;
  ctx.roles = Object.assign({}, ...modulos.map((m) => m.roles ?? {}));
  ctx.rutinas = modulos.flatMap((m) => m.rutinas ?? []);
  ctx.rutas = modulos.flatMap((m) => m.rutas ?? []);
  return ctx;
}
