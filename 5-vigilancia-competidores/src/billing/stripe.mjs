// Stripe por su API REST, sin SDK. La verdad siempre se lee de Stripe: los eventos solo avisan de que algo cambió,
// así que da igual en qué orden lleguen o cuántas veces.
import { createHmac } from 'node:crypto';
import { esc, newId, safeEqual } from '../core/util.mjs';
import { manageUrl } from '../web/customers.mjs';
import { dep, errName } from '../web/deps.mjs';
import { track } from '../web/events.mjs';

export const STRIPE_VERSION = '2026-12-16.endive';
const API = 'https://api.stripe.com/v1';
const APP = 'vigilancia-competidores'; // la cuenta de Stripe puede ser de varios productos
const TOLERANCE_S = 300;

export class StripeError extends Error {
  constructor(message, { status = 0, code = '' } = {}) {
    super(message);
    this.name = 'StripeError';
    this.status = status;
    this.code = code;
  }
}

/** Hay cobro solo si también está el webhook: sin él, alguien pagaría y no se le activaría el plan. */
export function billingOpen(ctx, plan = 'standard') {
  const s = ctx.config.stripe;
  return Boolean(s.key && s.webhookSecret && priceFor(ctx, plan));
}
const priceFor = (ctx, plan) => (plan === 'bundle' ? ctx.config.stripe.priceBundle : ctx.config.stripe.priceStandard);

/** {a:{b:[{c:1}]}} -> a[b][0][c]=1 */
export function formEncode(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') formEncode(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

async function api(ctx, method, path, params, idempotencyKey) {
  if (!ctx.config.stripe.key) throw new StripeError('Stripe sin clave', { code: 'not_configured' });
  let res;
  try {
    res = await ctx.fetch(`${API}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${ctx.config.stripe.key}`,
        'Stripe-Version': STRIPE_VERSION,
        ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: method === 'POST' ? formEncode(params || {}).toString() : undefined,
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new StripeError('Stripe no responde', { code: e?.name === 'TimeoutError' ? 'timeout' : 'network' });
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const code = data?.error?.code || data?.error?.type || 'http';
    ctx.log('stripe.error', { path: path.split(/[/?]/)[1], status: res.status, code });
    throw new StripeError(`Stripe ${res.status}`, { status: res.status, code });
  }
  return data;
}

const iso = (s) => (s ? new Date(s * 1000).toISOString() : null);
const periodEnd = (sub) => sub.items?.data?.[0]?.current_period_end ?? sub.current_period_end ?? null;
const endsAt = (sub) => sub.cancel_at ?? (sub.cancel_at_period_end ? periodEnd(sub) : null);
const idOf = (v) => (typeof v === 'string' ? v : v?.id || null);
const getSub = (ctx, id) => api(ctx, 'GET', `/subscriptions/${encodeURIComponent(id)}`);

/**
 * Página de pago. Reutiliza la sesión abierta del cliente para que dos pestañas no acaben en dos suscripciones.
 * Lanza StripeError con code 'already_subscribed' si ya pagó.
 */
export async function createCheckout(ctx, customer) {
  const plan = customer.plan === 'bundle' ? 'bundle' : 'standard';
  if (!billingOpen(ctx, plan)) throw new StripeError('cobro sin configurar', { code: 'not_configured' });
  if (['active', 'past_due'].includes(customer.status)) throw new StripeError('ya tiene plan', { code: 'already_subscribed' });

  const prev = customer.checkout;
  if (prev?.sessionId) {
    const s = await api(ctx, 'GET', `/checkout/sessions/${encodeURIComponent(prev.sessionId)}`);
    if (s.status === 'open' && prev.plan === plan && s.url) return s.url;
    if (s.status === 'open') {
      await api(ctx, 'POST', `/checkout/sessions/${encodeURIComponent(prev.sessionId)}/expire`, {}, `expire-${prev.sessionId}`);
    }
    if (s.status === 'complete' && s.subscription) {
      const after = await syncSubscription(ctx, idOf(s.subscription));
      if (['active', 'past_due'].includes(after?.status)) throw new StripeError('ya tiene plan', { code: 'already_subscribed' });
    }
  }

  const back = manageUrl(ctx, customer.id);
  const metadata = { app: APP, customerId: customer.id };
  const session = await api(ctx, 'POST', '/checkout/sessions', {
    mode: 'subscription',
    line_items: [{ price: priceFor(ctx, plan), quantity: 1 }],
    client_reference_id: customer.id,
    ...(customer.stripeCustomerId ? { customer: customer.stripeCustomerId } : { customer_email: customer.email }),
    metadata,
    subscription_data: { metadata },
    success_url: `${ctx.config.baseUrl}/billing/success?${new URL(back).searchParams}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: back,
  // Cambia con la sesión anterior y con la hora: dos clics seguidos dan la misma sesión, y un fallo no se queda pegado un día.
  }, `checkout-${customer.id}-${plan}-${prev?.sessionId || 'first'}-${ctx.now().toISOString().slice(0, 13)}`);
  await ctx.store.update('customers', customer.id, (c) => (c ? { ...c, checkout: { sessionId: session.id, plan } } : undefined));
  await track(ctx, 'checkout_started', { id: `checkout:${session.id}`, customerId: customer.id, channel: customer.source?.channel, data: { plan } });
  return session.url;
}

/** Baja en Stripe. Devuelve { ended, endsAt }. Con un pago pendiente termina ya y Stripe deja de cobrar. */
export async function cancelSubscription(ctx, customer) {
  const now = ctx.now().toISOString();
  const id = customer.stripeSubscriptionId;
  if (!id) return { ended: true, endsAt: now };
  const sub = await getSub(ctx, id);
  if (['canceled', 'incomplete_expired'].includes(sub.status)) return { ended: true, endsAt: iso(sub.ended_at) || now };
  if (!['active', 'trialing'].includes(sub.status)) {
    await api(ctx, 'DELETE', `/subscriptions/${encodeURIComponent(id)}`);
    return { ended: true, endsAt: now };
  }
  if (endsAt(sub)) return { ended: false, endsAt: iso(endsAt(sub)) };
  const done = await api(ctx, 'POST', `/subscriptions/${encodeURIComponent(id)}`, { cancel_at_period_end: true }, newId('cancel'));
  return { ended: false, endsAt: iso(endsAt(done) ?? periodEnd(done)) };
}

export const REFUND_DAYS = 7;

/** Devuelve entero el último cobro de una suscripción si tiene `withinDays` días o menos. Repetirlo no devuelve dos veces. */
async function refundLatest(ctx, subscriptionId, withinDays) {
  const { data = [] } = await api(ctx, 'GET', `/invoices?${new URLSearchParams({ subscription: subscriptionId, status: 'paid', limit: '10' })}`);
  const paidAt = (i) => i.status_transitions?.paid_at || i.created || 0;
  const last = data.filter((i) => i.amount_paid > 0).sort((a, b) => paidAt(b) - paidAt(a))[0];
  if (!last || ctx.now().getTime() / 1000 - paidAt(last) > withinDays * 86400) return null;
  const pays = await api(ctx, 'GET', `/invoice_payments?${new URLSearchParams({ invoice: last.id, status: 'paid', limit: '10' })}`);
  let done = 0;
  for (const p of pays.data || []) {
    const pi = idOf(p.payment?.payment_intent);
    if (!pi) continue;
    try { await api(ctx, 'POST', '/refunds', { payment_intent: pi, reason: 'requested_by_customer', metadata: { app: APP } }, `refund-${pi}`); } catch (e) {
      if (e.code !== 'charge_already_refunded') throw e;
    }
    done += 1;
  }
  if (!done) throw new StripeError('cobro sin pago reembolsable', { code: 'no_payment' });
  return { amount: last.amount_paid / 100, invoiceId: last.id };
}

/**
 * Devolución pedida por el cliente desde su página (enlace firmado), sin que intervenga nadie.
 * Una por cuenta y dentro de plazo. Termina el plan en el acto. Devuelve { amount } o null si no le toca.
 */
export async function refundLastCharge(ctx, customer) {
  const id = customer.stripeSubscriptionId;
  if (!id || customer.refundedAt) return null;
  const refund = await refundLatest(ctx, id, REFUND_DAYS);
  if (!refund) return null;
  // Primero el dinero: si falla la baja, repetir encuentra el cobro ya devuelto y solo termina el plan.
  if ((await getSub(ctx, id)).status !== 'canceled') await api(ctx, 'DELETE', `/subscriptions/${encodeURIComponent(id)}`);
  const at = ctx.now().toISOString();
  await ctx.store.update('customers', customer.id, (c) => (c ? {
    ...c, status: 'cancelled', cancelledAt: c.cancelledAt || at, refundedAt: at, cancelAtPeriodEnd: false, accessEndsAt: null,
  } : undefined));
  await track(ctx, 'refunded', { id: `refunded:${refund.invoiceId}`, customerId: customer.id, channel: customer.source?.channel, data: { amount: refund.amount } });
  return refund;
}

/** Alguien pagó dos veces: termina la suscripción sobrante y devuelve su cobro. */
export async function closeDuplicateSubscription(ctx, customerId, subscriptionId) {
  const c = await ctx.store.get('customers', customerId);
  if (c?.stripeSubscriptionId === subscriptionId) return; // ahora es la buena
  const sub = await getSub(ctx, subscriptionId);
  if (sub.metadata?.app !== APP || sub.metadata.customerId !== customerId) return;
  await refundLatest(ctx, subscriptionId, 30);
  if (sub.status !== 'canceled') await api(ctx, 'DELETE', `/subscriptions/${encodeURIComponent(subscriptionId)}`);
}

export async function resumeSubscription(ctx, customer) {
  await api(ctx, 'POST', `/subscriptions/${encodeURIComponent(customer.stripeSubscriptionId)}`, { cancel_at_period_end: false }, newId('resume'));
}

/** Portal de Stripe para cambiar la tarjeta y bajar facturas. Se configura solo la primera vez. */
export async function createPortal(ctx, customer) {
  if (!customer.stripeCustomerId) throw new StripeError('sin cliente', { code: 'no_customer' });
  let conf = await ctx.store.get('settings', 'stripe_portal');
  if (!conf?.configurationId) {
    const c = await api(ctx, 'POST', '/billing_portal/configurations', {
      business_profile: { privacy_policy_url: `${ctx.config.baseUrl}/privacy`, terms_of_service_url: `${ctx.config.baseUrl}/terms` },
      features: { payment_method_update: { enabled: true }, invoice_history: { enabled: true } },
      metadata: { app: APP },
    }, newId('portal'));
    await ctx.store.insert('settings', 'stripe_portal', { configurationId: c.id });
    conf = await ctx.store.get('settings', 'stripe_portal');
  }
  const s = await api(ctx, 'POST', '/billing_portal/sessions', {
    customer: customer.stripeCustomerId, configuration: conf.configurationId, return_url: manageUrl(ctx, customer.id),
  }, newId('portal'));
  return s.url;
}

const LOCAL_STATUS = { active: 'active', trialing: 'active', past_due: 'past_due', unpaid: 'past_due', paused: 'past_due', canceled: 'cancelled' };

/** Copia a la ficha del cliente el estado actual de una suscripción. Devuelve el cliente, o null si no es nuestra. */
export async function syncSubscription(ctx, subscriptionId) {
  const readAt = ctx.now().toISOString();
  const sub = await getSub(ctx, subscriptionId);
  const customerId = sub.metadata?.app === APP ? sub.metadata.customerId : null;
  if (!customerId) return null;
  const status = LOCAL_STATUS[sub.status];
  if (!status) return ctx.store.get('customers', customerId); // 'incomplete': aún no ha pagado nada
  let became = null; let clash = false;
  const customer = await ctx.store.update('customers', customerId, (c) => {
    became = null; clash = false;
    if (!c) return undefined;
    if (c.stripeSyncedAt && c.stripeSyncedAt > readAt) return undefined; // otro proceso leyó Stripe después
    const other = c.stripeSubscriptionId && c.stripeSubscriptionId !== sub.id;
    if (other && status === 'cancelled') return undefined; // terminó una suscripción vieja
    if (other && ['active', 'past_due'].includes(c.status)) { clash = true; return undefined; }
    if (c.status !== status) became = status;
    const end = status === 'cancelled' ? null : endsAt(sub);
    return {
      ...c, status,
      stripeCustomerId: idOf(sub.customer) || c.stripeCustomerId,
      stripeSubscriptionId: sub.id,
      stripeSyncedAt: readAt,
      currentPeriodEnd: iso(periodEnd(sub)),
      cancelAtPeriodEnd: Boolean(end),
      accessEndsAt: iso(end),
      cancelledAt: status === 'cancelled' ? c.cancelledAt || iso(sub.ended_at) || readAt : null,
    };
  });
  if (clash) {
    ctx.log('stripe.duplicate_subscription', { customerId });
    await track(ctx, 'duplicate_subscription', { id: `dup:${sub.id}`, customerId, data: { subscriptionId: sub.id } });
  }
  const channel = customer?.source?.channel;
  if (became === 'active') await track(ctx, 'subscribed', { id: `subscribed:${sub.id}`, customerId, channel, data: { plan: customer.plan } });
  if (became === 'cancelled') await track(ctx, 'cancelled', { id: `cancelled:${sub.id}`, customerId, channel });
  return customer;
}

/** Al volver del pago: activa el plan sin esperar al webhook. */
export async function syncCheckoutSession(ctx, sessionId, customerId) {
  if (!/^cs_[A-Za-z0-9_]{5,200}$/.test(sessionId || '')) return null;
  const s = await api(ctx, 'GET', `/checkout/sessions/${sessionId}`);
  if (s.metadata?.app !== APP || s.client_reference_id !== customerId || !s.subscription) return null;
  return syncSubscription(ctx, idOf(s.subscription));
}

/** Firma de Stripe: t=…,v1=… sobre `${t}.${cuerpo sin tocar}`. */
export function verifyStripeSignature(secret, rawBody, header, nowMs) {
  if (!secret || !header) return false;
  const parts = String(header).split(',').map((p) => p.trim().split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  if (!/^\d+$/.test(t || '') || Math.abs(nowMs / 1000 - Number(t)) > TOLERANCE_S) return false;
  const good = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return parts.some(([k, v]) => k === 'v1' && safeEqual(v || '', good));
}

/**
 * Devuelve { status, body }. Lanza ante un fallo pasajero para que Stripe reintente:
 * el evento se marca como hecho solo después de aplicarlo.
 */
export async function handleStripeWebhook(ctx, rawBody, signature) {
  const { webhookSecret, key } = ctx.config.stripe;
  if (!webhookSecret || !key) return { status: 503, body: { error: 'billing not configured' } };
  if (!verifyStripeSignature(webhookSecret, rawBody, signature, ctx.now().getTime())) return { status: 400, body: { error: 'bad signature' } };
  let event;
  try { event = JSON.parse(rawBody); } catch { return { status: 400, body: { error: 'bad json' } }; }
  if (!event?.id || !event.type || !event.data?.object) return { status: 400, body: { error: 'bad event' } };
  if (await ctx.store.get('stripeEvents', event.id)) return { status: 200, body: { received: true, duplicate: true } };

  const o = event.data.object;
  let subId = null; let meta = o.metadata;
  if (event.type === 'checkout.session.completed') subId = idOf(o.subscription);
  else if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') subId = o.id;
  else if (event.type === 'invoice.payment_failed' || event.type === 'invoice.paid') {
    const d = o.parent?.subscription_details;
    subId = idOf(d?.subscription) || idOf(o.subscription);
    meta = d?.metadata;
  }
  let handled = false;
  if (subId && meta?.app === APP) {
    const customer = await syncSubscription(ctx, subId);
    handled = Boolean(customer);
    if (customer && event.type === 'invoice.payment_failed') await paymentFailed(ctx, customer, o);
  }
  await ctx.store.insert('stripeEvents', event.id, { type: event.type, at: ctx.now().toISOString(), handled });
  return { status: 200, body: { received: true } };
}

async function paymentFailed(ctx, customer, invoice) {
  await track(ctx, 'payment_failed', { id: `payfail:${invoice.id}:${invoice.attempt_count || 1}`, customerId: customer.id });
  if (customer.status !== 'past_due') return; // ya se cobró después: un aviso ahora confundiría
  const url = manageUrl(ctx, customer.id);
  const { brand } = ctx.config;
  const text = `Your latest ${brand} payment didn't go through.\n\nUpdate your card here and we'll take it from there:\n${url}\n\nStripe will try the charge again over the next few days. If you'd rather stop, you can cancel on the same page.`;
  try {
    await (await dep(ctx, 'sendEmail'))(ctx, {
      key: `payfail:${invoice.id}`, to: customer.email, customerId: customer.id, kind: 'transactional',
      subject: "Your payment didn't go through",
      text, html: `<p>Your latest ${esc(brand)} payment didn't go through.</p><p><a href="${esc(url)}">Update your card</a> and we'll take it from there.</p><p>Stripe will try the charge again over the next few days. If you'd rather stop, you can cancel on the same page.</p>`,
    });
  } catch (e) { ctx.log('email.error', { kind: 'payfail', error: errName(e) }); }
}
