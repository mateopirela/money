// Web pública, alta, cobro y panel.
import * as publico from './publico.js';
import * as alta from './alta.js';
import * as panel from './panel.js';
import * as legal from './legal.js';
import { reconciliar, webhook } from './stripe.js';
export { crearPago } from './stripe.js';
export { enlacePanel } from './seguridad.js';
export { pagina } from './plantilla.js';

async function limpiarSesiones(ctx) {
  const ahora = ctx.ahora(), hace = (d) => new Date(ahora.getTime() - d * 86400000);
  const n = async (sql, p) => (await ctx.db.filas(`${sql} returning 1 as x`, p)).length;
  const r = {
    sesiones: await n('delete from sesiones where expira < $1', [ahora]), enlaces: await n('delete from accesos where expira < $1', [hace(1)]), limites: await n('delete from limites where hasta < $1', [ahora]),
    // Un enlace que tardó en enviarse no se queda escrito en la bandeja.
    avisos: await n(`update avisos set texto='(sign-in link)', html=null where clave like 'acceso:%' and html is not null and (estado not in ('pendiente','enviando') or creado < $1)`, [hace(1)]),
  };
  const viejas = `select id from clientes where estado='pendiente_pago' and stripe_suscripcion is null and creado < $1`;
  for (const t of ['consentimientos', 'accesos', 'sesiones', 'respuestas']) await ctx.db.filas(`delete from ${t} where cliente_id in (${viejas})`, [hace(30)]);
  r.altas = await n(`delete from clientes c where id in (${viejas}) and not exists (select 1 from lineas l where l.cliente_id=c.id)`, [hace(30)]);
  return r;
}

export const rutas = [...publico.rutas, ...alta.rutas, ...panel.rutas, ...legal.rutas, ['POST', '/webhooks/stripe', webhook]];
export const rutinas = [
  { nombre: 'reconciliar-stripe', cadaMin: 60, ejecutar: reconciliar },
  { nombre: 'limpiar-sesiones', cadaMin: 24 * 60, ejecutar: limpiarSesiones },
];
export const roles = {};
