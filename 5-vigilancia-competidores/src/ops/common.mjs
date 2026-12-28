// Piezas pequeñas compartidas por src/ops: acceso a los módulos hermanos, eventos y listados completos.
import { newId, normEmail, sha } from '../core/util.mjs';

// Las rutas van literales para que Vercel incluya los módulos en la función.
const LOADERS = {
  tregBalanceUsd: () => import('../engine/treg.mjs'),
  buildReport: () => import('../engine/report.mjs'),
  renderReportEmail: () => import('../engine/render.mjs'),
  renderReportPage: () => import('../engine/render.mjs'),
  manageUrl: () => import('../web/customers.mjs'),
  unsubscribeUrl: () => import('../web/customers.mjs'),
  checkoutUrl: () => import('../web/customers.mjs'),
  cancelCustomer: () => import('../web/customers.mjs'),
  billingOpen: () => import('../billing/stripe.mjs'),
  closeDuplicateSubscription: () => import('../billing/stripe.mjs'),
  runNicheWeek: () => import('../growth/niches.mjs'),
  runOutreachDay: () => import('../growth/outreach.mjs'),
  growthMetrics: () => import('../growth/metrics.mjs'),
};

/** Función de otro módulo: la de ctx.deps (pruebas) o la real, cargada solo cuando hace falta. */
export async function dep(ctx, name) {
  const fn = ctx.deps?.[name] ?? (await LOADERS[name]())[name];
  if (typeof fn !== 'function') throw new Error(`falta la función ${name}`);
  return fn;
}

export const call = async (ctx, name, ...args) => (await dep(ctx, name))(ctx, ...args);

export async function listAll(ctx, collection, where = {}) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await ctx.store.list(collection, { where, limit: 1000, offset });
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

export async function recordEvent(ctx, type, { customerId, channel, data = {}, id } = {}) {
  const at = ctx.now().toISOString();
  await ctx.store.insert('events', id || newId('evt'), {
    type, at, data, ...(customerId ? { customerId } : {}), ...(channel ? { channel } : {}),
  });
}

export async function customerByEmail(ctx, email) {
  const idx = await ctx.store.get('customer_emails', sha(normEmail(email)));
  const c = idx && (await ctx.store.get('customers', idx.customerId));
  return c && normEmail(c.email) === normEmail(email) ? c : null;
}

/** Mensaje de error apto para el registro: sin correos ni textos largos. */
export const safeError = (e) => String(e?.code || e?.message || e)
  .replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[correo]').replace(/\b(sk|re|rk|whsec)_[\w-]+/g, '[clave]').slice(0, 200);

export const dayKey = (d) => d.toISOString().slice(0, 10);
export const hoursSince = (ctx, iso) => (iso ? (ctx.now() - new Date(iso)) / 3600000 : Infinity);
/** Días de calendario UTC entre dos fechas: el ciclo diario no corre siempre al mismo minuto. */
export const calendarDays = (from, to) => Math.round((Date.parse(dayKey(new Date(to))) - Date.parse(dayKey(new Date(from)))) / 86400000);
