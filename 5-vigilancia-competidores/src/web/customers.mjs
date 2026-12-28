// Vida del cliente: alta, confirmación, cambios y baja. Ningún paso necesita a una persona.
import { isEmail, newId, normDomain, normEmail, sha, signToken, verifyToken, weekKey } from '../core/util.mjs';
import { cancelSubscription, resumeSubscription } from '../billing/stripe.mjs';
import { track } from './events.mjs';

const DAY = 86400000;
export const MAX_RIVALS = 5;
export const LIVE = ['active', 'past_due'];

/** Error que se puede enseñar al visitante: `fields` asocia cada campo a su mensaje. */
export class InputError extends Error {
  constructor(fields) {
    super(Object.values(fields)[0] || 'Check the form and try again.');
    this.name = 'InputError';
    this.fields = fields;
  }
}

/** Limpia la lista de rivales. Acepta textos o {domain}. */
export function cleanRivals(input, storeDomain) {
  const raw = (Array.isArray(input) ? input : [input])
    .map((r) => String((r && typeof r === 'object' ? r.domain : r) ?? '').trim()).filter(Boolean);
  if (raw.length > 50) throw new InputError({ rivals: `You can track up to ${MAX_RIVALS} competitors.` });
  const out = new Map();
  for (const r of raw) {
    const domain = normDomain(r);
    if (!domain) throw new InputError({ rivals: `"${r.slice(0, 60)}" doesn't look like a store address. Use something like theirstore.com.` });
    if (domain === storeDomain) throw new InputError({ rivals: 'That one is your own store. List only competitors here.' });
    out.set(domain, { domain, name: domain });
  }
  if (!out.size) throw new InputError({ rivals: 'Add at least one competitor.' });
  if (out.size > MAX_RIVALS) throw new InputError({ rivals: `You can track up to ${MAX_RIVALS} competitors.` });
  return [...out.values()];
}

export function planForCode(ctx, code) {
  const c = String(code || '').trim().toLowerCase();
  if (!c) return 'standard';
  if (ctx.config.partnerCodes.some((p) => p.toLowerCase() === c)) return 'bundle';
  throw new InputError({ code: "We don't recognize that partner code. Check it, or leave the field empty." });
}

/** Alta sin confirmar. Devuelve el cliente; `existing` dice si el correo ya tenía ficha. */
export async function createPendingCustomer(ctx, { email, storeDomain, rivals, source, ref, detail, partnerCode }) {
  const fields = {};
  const mail = normEmail(email);
  if (!isEmail(mail)) fields.email = 'Enter a valid email address.';
  const own = normDomain(storeDomain);
  if (!own) fields.store = 'Enter your store address, like yourstore.com.';
  let clean; let plan;
  try { clean = cleanRivals(rivals, own); } catch (e) { if (!e.fields) throw e; Object.assign(fields, e.fields); }
  try { plan = planForCode(ctx, partnerCode); } catch (e) { if (!e.fields) throw e; Object.assign(fields, e.fields); }
  if (Object.keys(fields).length) throw new InputError(fields);

  const src = source && typeof source === 'object' ? source : { channel: source || 'direct', ref: ref || '', detail: detail || '' };
  const fresh = {
    email: mail, storeDomain: own, rivals: clean, status: 'pending', plan, source: src,
    createdAt: ctx.now().toISOString(), confirmedAt: null, trialStartWeek: null, reportsSent: 0,
    stripeCustomerId: null, stripeSubscriptionId: null, cancelledAt: null,
  };
  // La reserva del correo va primero: dos altas simultáneas acaban en la misma ficha.
  await ctx.store.insert('customer_emails', sha(mail), { customerId: newId('cus') });
  const { customerId } = await ctx.store.get('customer_emails', sha(mail));
  let existing = false;
  const customer = await ctx.store.update('customers', customerId, (cur) => {
    existing = Boolean(cur);
    if (!cur) return { id: customerId, ...fresh };
    // Sin confirmar, el último formulario manda. Confirmado, un extraño no puede cambiar nada desde aquí.
    if (cur.status === 'pending') return { ...cur, storeDomain: own, rivals: clean, plan };
    return undefined;
  });
  if (!existing) await track(ctx, 'signup', { id: `signup:${customerId}`, customerId, channel: src.channel, data: { rivals: clean.length, plan } });
  return { ...customer, id: customerId, existing };
}

export async function confirmCustomer(ctx, token) {
  const id = verifyToken(ctx.config.appSecret, 'confirm', token, ctx.now().getTime());
  if (!id || !(await ctx.store.get('customers', id))) return null;
  let first = false;
  const customer = await ctx.store.update('customers', id, (c) => {
    first = c?.status === 'pending';
    if (!first) return undefined;
    return { ...c, status: 'trial', confirmedAt: ctx.now().toISOString(), trialStartWeek: weekKey(ctx.now()) };
  });
  if (first) {
    await clearOwnUnsubscribe(ctx, customer.email); // acaba de pedir los informes de nuevo
    await track(ctx, 'confirmed', { id: `confirmed:${id}`, customerId: id, channel: customer.source?.channel });
  }
  return customer;
}

export async function updateRivals(ctx, customerId, rivals) {
  const cur = await ctx.store.get('customers', customerId);
  if (!cur) return null;
  const clean = cleanRivals(rivals, cur.storeDomain);
  const next = await ctx.store.update('customers', customerId, (c) => (c ? { ...c, rivals: clean } : undefined));
  await track(ctx, 'rivals_updated', { customerId, data: { rivals: clean.length } });
  return next;
}

export async function applyPartnerCode(ctx, customerId, code) {
  if (!String(code || '').trim()) throw new InputError({ code: 'Enter your partner code.' });
  const plan = planForCode(ctx, code);
  // Con un plan en marcha el precio lo manda Stripe; el código solo vale antes de pagar.
  return ctx.store.update('customers', customerId, (c) => (c && !LIVE.includes(c.status) ? { ...c, plan } : undefined));
}

/**
 * Baja. Con suscripción pagada, sigue activa hasta el fin del periodo; sin ella, termina ya.
 * Devuelve { status: 'cancelled' | 'ends_at_period', endsAt }. Si Stripe falla, lanza: no se dice que está hecho.
 */
export async function cancelCustomer(ctx, customerId, reason = '') {
  const cur = await ctx.store.get('customers', customerId);
  if (!cur) return null;
  if (cur.status === 'cancelled') return { status: 'cancelled', endsAt: cur.cancelledAt };
  const why = String(reason || '').trim().slice(0, 500);
  const at = ctx.now().toISOString();
  const res = LIVE.includes(cur.status) ? await cancelSubscription(ctx, cur) : { ended: true, endsAt: at };
  const next = await ctx.store.update('customers', customerId, (c) => {
    if (!c) return undefined;
    const base = { ...c, cancelRequestedAt: at, ...(why ? { cancelReason: why } : {}) };
    return res.ended
      ? { ...base, status: 'cancelled', cancelledAt: c.cancelledAt || at, cancelAtPeriodEnd: false, accessEndsAt: null }
      : { ...base, cancelAtPeriodEnd: true, accessEndsAt: res.endsAt };
  });
  await track(ctx, 'cancel_requested', { customerId, channel: next.source?.channel, data: { immediate: res.ended, reason: why } });
  return { status: res.ended ? 'cancelled' : 'ends_at_period', endsAt: res.endsAt };
}

/** Deshace una baja programada que aún no ha llegado a su fecha. */
export async function keepPlan(ctx, customerId) {
  const cur = await ctx.store.get('customers', customerId);
  if (!cur || !LIVE.includes(cur.status) || !cur.cancelAtPeriodEnd) return cur;
  await resumeSubscription(ctx, cur);
  await track(ctx, 'cancel_undone', { customerId });
  return ctx.store.update('customers', customerId, (c) => ({ ...c, cancelAtPeriodEnd: false, accessEndsAt: null }));
}

/** Quita solo la baja que pidió la persona; rebotes y quejas de spam se quedan. */
export async function clearOwnUnsubscribe(ctx, email) {
  const id = sha(normEmail(email));
  const s = await ctx.store.get('suppressions', id);
  if (s && /unsub/i.test(s.reason || '')) { await ctx.store.delete('suppressions', id); return true; }
  return !s;
}

/** Anula todos los enlaces de cuenta, pago y confirmación emitidos hasta ahora; los nuevos siguen valiendo. */
export async function revokeLinks(ctx, customerId) {
  const at = ctx.now().getTime();
  await ctx.store.update('customers', customerId, (c) => (c ? { ...c, linksValidFrom: at } : undefined));
  await track(ctx, 'links_revoked', { customerId });
}

// Cada informe semanal lleva un enlace nuevo, así que 30 días bastan a quien sigue recibiéndolos.
const ACCOUNT_LINK_DAYS = 30;
// Enlaces firmados. El dato viaja dentro del token, nunca suelto en la dirección.
const link = (ctx, path, purpose, id, days) => {
  const now = ctx.now().getTime();
  const exp = days ? now + days * DAY : 0;
  return `${ctx.config.baseUrl}${path}?t=${encodeURIComponent(signToken(ctx.config.appSecret, purpose, id, exp, now))}`;
};
export const confirmUrl = (ctx, customerId) => link(ctx, '/confirm', 'confirm', customerId, 14);
export const manageUrl = (ctx, customerId) => link(ctx, '/manage', 'manage', customerId, ACCOUNT_LINK_DAYS);
export const checkoutUrl = (ctx, customerId) => link(ctx, '/checkout', 'checkout', customerId, ACCOUNT_LINK_DAYS);
export const unsubscribeUrl = (ctx, email) => link(ctx, '/unsubscribe', 'unsubscribe', normEmail(email), 0);
export const reportUrl = (ctx, reportId) => link(ctx, `/r/${encodeURIComponent(reportId)}`, 'report', reportId, 365);
