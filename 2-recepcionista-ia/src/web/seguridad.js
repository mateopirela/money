// Sesiones, CSRF, enlaces firmados y límites de uso.
import { hash, hmac, iguales, nuevoToken, ErrorHttp } from '../nucleo/util.js';

const COOKIE = '__Host-panel';
const DIAS_SESION = 30;
const firma = (ctx, uso, dato) => {
  if (ctx.config.secreto.length < 32) throw new Error('Falta SECRETO_APP');
  return hmac(ctx.config.secreto, `web:${uso}:${dato}`, 'base64url');
};

// Enlaces firmados sin caducidad para acciones concretas (cancelar, retomar el alta).
export const firmar = (ctx, uso, dato) => `${dato}.${firma(ctx, uso, dato)}`;
export function leerFirmado(ctx, uso, token) {
  const i = String(token).lastIndexOf('.');
  const dato = String(token).slice(0, i);
  return i > 0 && iguales(String(token).slice(i + 1), firma(ctx, uso, dato)) ? dato : null;
}

export async function enlacePanel(ctx, clienteId, { minutos = 15, emailNuevo = null } = {}) {
  const t = nuevoToken();
  await ctx.db.filas('insert into accesos (hash, cliente_id, email_nuevo, expira) values ($1,$2,$3,$4)',
    [hash(t), clienteId, emailNuevo, new Date(ctx.ahora().getTime() + minutos * 60000)]);
  return `${ctx.config.urlPublica}/panel/login/${t}`;
}

export const accesoVigente = (ctx, t) =>
  ctx.db.una('select * from accesos where hash=$1 and usado is null and expira > $2', [hash(t), ctx.ahora()]);
export const usarAcceso = (ctx, t) =>
  ctx.db.una('update accesos set usado=$2 where hash=$1 and usado is null and expira > $2 returning cliente_id, email_nuevo', [hash(t), ctx.ahora()]);

export async function abrirSesion(ctx, clienteId) {
  const t = nuevoToken();
  await ctx.db.filas('insert into sesiones (hash, cliente_id, expira, creado) values ($1,$2,$3,$4)',
    [hash(t), clienteId, new Date(ctx.ahora().getTime() + DIAS_SESION * 86400000), ctx.ahora()]);
  return { 'set-cookie': `${COOKIE}=${firmar(ctx, 'sesion', t)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DIAS_SESION * 86400}` };
}
export async function cerrarSesion(ctx, s) {
  await ctx.db.filas('delete from sesiones where hash=$1', [hash(s.token)]);
  return { 'set-cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0` };
}

export async function sesion(ctx, req) {
  const token = req.cookies[COOKIE] && leerFirmado(ctx, 'sesion', req.cookies[COOKIE]);
  if (!token) return null;
  const cliente = await ctx.db.una(
    `select c.* from sesiones s join clientes c on c.id = s.cliente_id where s.hash=$1 and s.expira > $2 and c.borrado is null`, [hash(token), ctx.ahora()]);
  return cliente && { token, cliente, csrf: firma(ctx, 'csrf', token) };
}
export function exigirCsrf(s, f) {
  if (!iguales(f.csrf, s.csrf)) throw new ErrorHttp(403, 'This form expired. Go back, reload the page and try again.');
}

export const hashIp = (ctx, ip) => hmac(ctx.config.secreto || 'local', `ip:${ip}`).slice(0, 24);

// true si aún cabe. Contador por ventana fija en la base: vale con varias instancias.
export async function cabe(ctx, clave, max, minutos) {
  const ahora = ctx.ahora();
  const r = await ctx.db.una(
    `insert into limites (clave, n, hasta) values ($1, 1, $2) on conflict (clave) do update set
       n = case when limites.hasta <= $3 then 1 else limites.n + 1 end,
       hasta = case when limites.hasta <= $3 then $2 else limites.hasta end returning n`,
    [clave, new Date(ahora.getTime() + minutos * 60000), ahora]);
  return r.n <= max;
}
