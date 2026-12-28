import { createHmac, timingSafeEqual } from 'node:crypto';
import { config, PLANS } from '../core/config.mjs';
import { db, kvGet, kvSet, logEvent } from '../core/db.mjs';
import { enqueue } from '../core/jobs.mjs';
import { isProd, siteName } from './settings.mjs';
import { orderUrl } from './security.mjs';

export const API_VERSION = '2026-12-16.endive';
const base = () => (!isProd() && process.env.STRIPE_API_BASE) || 'https://api.stripe.com';

export class StripeError extends Error {
  constructor(status, e = {}) {
    super(`stripe ${status} ${e.code || e.type || ''} ${e.message || ''}`.trim());
    this.name = 'StripeError'; this.status = status; this.code = e.code || `http_${status}`;
  }
}

const flat = (o, prefix = '', out = new URLSearchParams()) => {
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') flat(v, key, out); else out.append(key, String(v));
  }
  return out;
};

export async function stripe(method, path, params = {}, idempotencyKey) {
  const { secretKey } = config().stripe;
  if (!secretKey) throw new StripeError(0, { code: 'not_configured', message: 'STRIPE_SECRET_KEY is not set' });
  const q = flat(params).toString();
  const headers = { authorization: `Bearer ${secretKey}`, 'stripe-version': API_VERSION };
  if (method === 'POST') headers['content-type'] = 'application/x-www-form-urlencoded';
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const res = await fetch(`${base()}${path}${method !== 'POST' && q ? `?${q}` : ''}`, {
    method, headers, body: method === 'POST' ? q : undefined, signal: AbortSignal.timeout(20_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new StripeError(res.status, data.error);
  return data;
}

/** Verifica `Stripe-Signature` sobre el cuerpo crudo. Lanza si no es auténtico o es viejo. */
export function verifyWebhook(raw, header, { secret = config().stripe.webhookSecret, toleranceSec = 300, nowMs = Date.now() } = {}) {
  const bad = (m) => Object.assign(new Error(m), { code: 'bad_signature' });
  if (!secret) throw bad('webhook secret not configured');
  const parts = String(header || '').split(',').map((p) => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1)]; });
  const t = parts.find(([k]) => k === 't')?.[1];
  if (!/^\d+$/.test(t || '')) throw bad('no timestamp');
  const expected = createHmac('sha256', secret).update(`${t}.`).update(raw).digest();
  const ok = parts.some(([k, v]) => k === 'v1' && /^[0-9a-f]{64}$/.test(v) && timingSafeEqual(Buffer.from(v, 'hex'), expected));
  if (!ok) throw bad('no matching signature');
  if (Math.abs(nowMs / 1000 - Number(t)) > toleranceSec) throw bad('timestamp outside tolerance');
  return JSON.parse(raw.toString('utf8'));
}

export async function createCheckout(order, email) {
  const plan = PLANS[order.plan];
  const sub = plan.mode === 'subscription';
  const cents = plan.usd * 100;
  const price = config().stripe[sub ? 'priceMonthly20' : 'pricePack10'];
  const metadata = { order_id: order.id };
  const session = await stripe('POST', '/v1/checkout/sessions', {
    mode: plan.mode,
    line_items: { 0: price ? { price, quantity: 1 } : {
      quantity: 1,
      price_data: { currency: 'usd', unit_amount: cents, product_data: { name: `${siteName()}: ${plan.label}` }, ...(sub ? { recurring: { interval: 'month' } } : {}) },
    } },
    customer_email: email, // nunca `customer`: el correo lo escribe quien rellena el formulario y nadie lo ha comprobado
    ...(sub ? {} : { customer_creation: 'always' }),
    client_reference_id: order.id,
    metadata,
    ...(sub ? { subscription_data: { metadata } } : { payment_intent_data: { metadata } }),
    success_url: `${orderUrl(order.id)}?paid=1`,
    cancel_url: `${config().publicUrl}/order?plan=${order.plan}`,
  }, `checkout-${order.id}`);
  if (session.amount_total !== cents || session.currency !== 'usd') {
    logEvent('alert', 'stripe_price_mismatch', { plan: order.plan, expectedCents: cents, gotCents: session.amount_total, currency: session.currency });
    await stripe('POST', `/v1/checkout/sessions/${session.id}/expire`).catch(() => {});
    throw new StripeError(0, { code: 'price_mismatch', message: 'configured Stripe price does not match the published price' });
  }
  return session;
}

/** Las facturas ya no traen `payment_intent`; hay que pedir sus pagos. */
export async function paymentIntentOf(notes) {
  if (notes.pi) return notes.pi;
  let { invoice } = notes;
  if (!invoice && notes.sessionId) {
    const s = await stripe('GET', `/v1/checkout/sessions/${notes.sessionId}`);
    if (s.payment_intent) return s.payment_intent;
    invoice = s.invoice;
  }
  if (!invoice) return null;
  const list = await stripe('GET', '/v1/invoice_payments', { invoice, status: 'paid', limit: 5 });
  return list.data.find((p) => p.payment?.type === 'payment_intent')?.payment.payment_intent || null;
}
export async function invoiceOfPayment(pi) {
  const list = await stripe('GET', '/v1/invoice_payments', { payment: { type: 'payment_intent', payment_intent: pi }, limit: 1 });
  return list.data[0]?.invoice || null;
}

const refundKey = (orderId, purpose) => `refund:${orderId}:${purpose}`;
export const refundState = (orderId, purpose) => kvGet(refundKey(orderId, purpose));
export const refundsOf = (orderId) => db().prepare('SELECT key, value FROM kv WHERE key GLOB ?').all(`refund:${orderId}:*`)
  .map((r) => ({ purpose: r.key.split(':')[2], ...JSON.parse(r.value) }));

export const MAX_REFUND_TRIES = 2;
const RETRY_REFUND_SEC = 86400;
/**
 * El banco rechazó un reembolso que dábamos por hecho: el dinero ha vuelto a Stripe y se sigue debiendo.
 * Se dice la verdad al cliente y se prueba una vez más al día siguiente. Un aviso repetido o de un intento anterior no hace nada.
 */
export function refundFailed(orderId, purpose, r) {
  const prev = kvGet(refundKey(orderId, purpose));
  if (prev?.failedIds?.includes(r.id) || (prev?.status === 'done' && prev.id && prev.id !== r.id)) return false;
  const tries = (prev?.tries || 0) + 1; const cents = r.amount ?? prev?.cents ?? 0; const again = tries < MAX_REFUND_TRIES;
  kvSet(refundKey(orderId, purpose), { status: 'failed', cents, id: null, tries, failedIds: [...(prev?.failedIds || []), r.id], reason: r.failure_reason || null, retryAt: again ? Date.now() + RETRY_REFUND_SEC * 1000 : null });
  logEvent('alert', 'refund_failed', { orderId, purpose, refund: r.id, tries, reason: r.failure_reason });
  if (again) enqueue('order.refund', { orderId, purpose, cents }, { dedupeKey: `refund:${orderId}:${purpose}:retry${tries}`, delaySec: RETRY_REFUND_SEC + 60 });
  enqueue('order.notify', { orderId, what: 'refund_failed', cents, again }, { dedupeKey: `notify:${orderId}:refund_failed:${purpose}${tries}` });
  return true;
}

/**
 * Devuelve dinero una sola vez por (pedido, motivo). La clave de Stripe caduca, así que si un intento
 * anterior quedó a medias se busca primero en Stripe un reembolso con nuestro metadata.
 */
export async function refundOnce({ orderId, purpose, cents, pi }) {
  const key = refundKey(orderId, purpose);
  const prev = kvGet(key);
  if (prev?.status === 'done') return prev;
  if (prev?.status === 'failed' && (prev.tries >= MAX_REFUND_TRIES || Date.now() < prev.retryAt)) throw Object.assign(new StripeError(0, { code: 'refund_rejected', message: `rejected by the bank ${prev.tries}x` }), { permanent: true });
  const amount = prev?.cents ?? cents;
  const tries = prev?.tries || 0; const past = tries ? { tries, failedIds: prev.failedIds } : {}; // rechazos ya sufridos
  const done = (r) => {
    if (r.status === 'failed' || r.status === 'canceled' || kvGet(key)?.failedIds?.includes(r.id)) { // el aviso de fallo puede llegar antes que esta respuesta
      refundFailed(orderId, purpose, r); throw Object.assign(new StripeError(0, { code: 'refund_failed', message: r.failure_reason }), { permanent: true }); }
    const s = { status: 'done', cents: r.amount ?? amount, id: r.id ?? null, ...past };
    kvSet(key, s); logEvent('refund', orderId, { purpose, cents: s.cents }); return s;
  };
  const existing = await stripe('GET', '/v1/refunds', { payment_intent: pi, limit: 100 });
  const mine = existing.data.find((r) => !past.failedIds?.includes(r.id) && r.metadata?.order_id === orderId && r.metadata?.purpose === purpose && r.status !== 'failed' && r.status !== 'canceled');
  if (mine) return done(mine);
  kvSet(key, { status: 'started', cents: amount, ...past });
  try {
    return done(await stripe('POST', '/v1/refunds', {
      payment_intent: pi, amount, metadata: { order_id: orderId, purpose },
    }, `refund-${orderId}-${purpose}-${tries}`));
  } catch (e) {
    if (e.code === 'charge_already_refunded') return done({ amount: 0 });
    throw e;
  }
}
