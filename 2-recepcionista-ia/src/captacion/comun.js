import { hash, hmac, iguales, emailValido, e164, nuevoToken } from '../nucleo/util.js';
import { randomInt } from 'node:crypto';
import { CLIENTE_GASTO, ROLES_CAPTACION, dominioCorreo, dominioDe, esCorreoGratuito } from './reglas.js';

export const recortar = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').slice(0, n).toWellFormed(); // cortar un emoji por la mitad deja un texto que jsonb rechaza
export const huella = (asunto, cuerpo) => hash(`${asunto}\n${cuerpo}`);
export const nuevoCodigo = () => String(randomInt(100000, 1000000));
export { nuevoToken };

/** Lista `alertas_operador` que lee el módulo operador. No repite clave. */
export async function alertar(ctx, { clave, mensaje, gravedad = 'aviso', necesitaDueno = false }) {
  await ctx.db.tx(async (t) => {
    await t.filas(`insert into ajustes (clave, valor) values ('alertas_operador','[]') on conflict do nothing`);
    const { valor } = await t.una(`select valor from ajustes where clave='alertas_operador' for update`);
    const lista = Array.isArray(valor) ? valor : [];
    if (lista.some((a) => a?.clave === clave)) return;
    await t.filas(`update ajustes set valor=$1, actualizado=$2 where clave='alertas_operador'`,
      [JSON.stringify([...lista, { clave, mensaje: recortar(mensaje, 300), gravedad, necesitaDueno, modulo: 'captacion', fecha: ctx.ahora().toISOString() }].slice(-200)), ctx.ahora()]);
  });
}

/** Pone el freno a nombre de captación: las alarmas del operador solo sueltan los suyos. */
export async function frenarCaptacion(ctx, motivo, clave) {
  if (await ctx.ajuste('freno_captacion', false) === true && (await ctx.ajuste('motivo_freno_captacion'))?.por === 'captacion') return;
  await ctx.fijarAjuste('motivo_freno_captacion', { por: 'captacion', motivo, desde: ctx.ahora().toISOString() });
  await ctx.fijarAjuste('freno_captacion', true);
  await alertar(ctx, { clave, mensaje: `Captación detenida: ${motivo}`, gravedad: 'critica' });
}

export const parada = async (ctx) => !ctx.config.captacionActiva ? 'captacion_apagada'
  : await ctx.ajuste('freno_general', false) === true ? 'freno_general'
    : await ctx.ajuste('freno_captacion', false) === true ? 'freno_captacion' : null;

// --- Gasto: treg con la etiqueta de captación más las tareas de Claude de estos roles.
export async function gastoMesUsd(ctx) {
  const a = ctx.ahora(), mes = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 1));
  const g = await ctx.db.una(`select coalesce(sum(micro_usd),0)::bigint as t from gasto where creado >= $1
    and ((proveedor='treg' and cliente_id=$2) or (proveedor='claude' and concepto = any($3)))`, [mes, CLIENTE_GASTO, ROLES_CAPTACION]);
  return Number(g.t) / 1e6;
}
export class TopeCaptacion extends Error { constructor() { super('Tope mensual de captación alcanzado'); this.codigo = 'tope_captacion'; } }

/** Primero la ruta gratuita del día; si no trae nada, la de pago, siempre dentro del tope mensual. */
export async function comprar(ctx, herramienta, { datos, maxUsd, idem, gratis = true, sirve = () => true }) {
  const base = { metodo: 'POST', datos, clienteId: CLIENTE_GASTO, tiempoMs: 90000 };
  if (await gastoMesUsd(ctx) >= ctx.config.topeCaptacionMesUsd) throw new TopeCaptacion();
  if (gratis) {
    try {
      const r = await ctx.treg.llamar(`${herramienta}:free`, { ...base, maxUsd: 0, idem: `${idem}:g` });
      if (!r.pendiente && !r.vacio && sirve(r.datos)) return r;
    } catch (e) {
      // 451: esa persona pidió no aparecer. Otro proveedor tampoco vale. Otros 4xx son culpa de la petición.
      if (e.estado === 451 || e.codigo === 'sin_respuesta' || [400, 422].includes(e.estado)) throw e;
    }
  }
  if (!maxUsd) return null;
  if (await gastoMesUsd(ctx) + maxUsd > ctx.config.topeCaptacionMesUsd) throw new TopeCaptacion();
  return ctx.treg.llamar(herramienta, { ...base, maxUsd, idem });
}

// --- Supresión
export function normalizarValor(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s.includes('@')) return emailValido(s) ? s : null;
  return e164(s) ?? (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? dominioDe(s) : null);
}
/** ¿Está el correo, su dominio o un dominio superior en la lista? */
export async function suprimido(db, email, dominio = null) {
  const valores = new Set([String(email ?? '').toLowerCase()].filter(Boolean));
  for (const d of [dominioCorreo(email), dominio].filter(Boolean)) {
    const p = d.split('.');
    for (let i = 0; i < p.length - 1; i++) valores.add(p.slice(i).join('.'));
  }
  return Boolean(await db.una('select 1 as x from supresion where valor = any($1) limit 1', [[...valores]]));
}
/** Definitivo. Un correo gratuito (gmail...) nunca bloquea el dominio entero. */
export async function suprimir(ctx, valor, motivo) {
  const v = normalizarValor(valor);
  if (!v || esCorreoGratuito(v)) return false;
  await ctx.db.filas('insert into supresion (valor, motivo, creado) values ($1,$2,$3) on conflict (valor) do nothing', [v, recortar(motivo, 200), ctx.ahora()]);
  const leads = await ctx.db.filas(
    `update leads set estado='baja', proxima_accion=null, actualizado=$2 where estado <> 'cliente'
     and (lower(email)=$1 or dominio=$1 or telefono=$1 or lower(email) like '%@' || $1 or dominio like '%.' || $1) returning id`, [v, ctx.ahora()]);
  if (leads.length) await ctx.db.filas(`update envios set estado='rechazado', error='baja' where estado in ('borrador','aprobado') and lead_id = any($1)`, [leads.map((l) => l.id)]);
  return true;
}
export async function suprimirEmpresa(ctx, email, motivo) {
  await suprimir(ctx, email, motivo);
  await suprimir(ctx, dominioCorreo(email), motivo);
}

// --- Enlace de baja firmado: funciona siempre, sin consultar ni caducar.
const firmaBaja = (ctx, id) => hmac(ctx.config.secreto, `baja:${id}`).slice(0, 32);
export const tokenBaja = (ctx, leadId) => `${leadId}.${firmaBaja(ctx, leadId)}`;
export const urlBaja = (ctx, leadId) => `${ctx.config.urlPublica}/unsubscribe/${tokenBaja(ctx, leadId)}`;
export function leerTokenBaja(ctx, token) {
  const i = String(token).lastIndexOf('.'), id = String(token).slice(0, i);
  return i > 0 && ctx.config.secreto && iguales(firmaBaja(ctx, id), String(token).slice(i + 1)) ? id : null;
}
export const cabecerasBaja = (ctx, leadId) => ({ 'List-Unsubscribe': `<${urlBaja(ctx, leadId)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
export const direccionDe = (remite) => (/<([^>]+)>/.exec(remite ?? '')?.[1] ?? remite ?? '').trim().toLowerCase();
export const nombreDe = (remite) => /^([^<]+)</.exec(remite ?? '')?.[1].replace(/"/g, '').trim() || null;

export const numeroDemo = async (ctx) => (await (await import('../recepcion/index.js')).numeroDemo?.(ctx))?.numero ?? null;
export const telefonoBonito = (t) => String(t ?? '').replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3');
