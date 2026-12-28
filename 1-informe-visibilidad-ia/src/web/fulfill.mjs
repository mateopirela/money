// Del cobro a la entrega. Los webhooks solo anotan y encolan; el trabajo lento lo hacen los `jobs` y se puede cortar en cualquier paso.
import { createHash, randomUUID } from 'node:crypto';
import { insert, update, get, all, tx, newToken, logEvent } from '../db.mjs';
import { PRICES } from '../config.mjs';
import { enqueue } from '../ops/jobs.mjs';
import { ownDomain, stateCode } from '../acquire/util.mjs';
import { normalizeVertical } from '../questions.mjs';
import { dep, parse } from './deps.mjs';

export const APP = 'ai-visibility'; // la cuenta de Stripe puede ser compartida con otros productos
export const REFUND_DAYS = 14;
const MAX_TRIES = 5;
const REUSE_REPORT_DAYS = 30;
const DAY = 86_400_000;
const LIVE = ['paid', 'working'];

const setSetting = (ctx, key, value) => ctx.db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value));
const getSetting = (ctx, key) => { const r = get(ctx.db, 'SELECT value FROM settings WHERE key=?', key); return r ? parse(r.value, null) : null; };
const orderById = (ctx, id) => get(ctx.db, 'SELECT * FROM orders WHERE id=?', id);
const customerById = (ctx, id) => get(ctx.db, 'SELECT * FROM customers WHERE id=?', id);
const daysSince = (ctx, iso) => (ctx.now().getTime() - new Date(iso).getTime()) / DAY;
/** Mezcla en details_json releyendo la fila, para no pisar lo que anotó otro paso. */
function note(ctx, orderId, patch) {
  const d = { ...parse(orderById(ctx, orderId).details_json), ...patch };
  update(ctx.db, 'orders', orderId, { details_json: JSON.stringify(d) });
  return d;
}
const mailLater = (ctx, customerId, template, data, key) => enqueue(ctx, 'customer.mail', { customerId, template, data }, { dedupeKey: `mail:${key}` });

// ---------- Checkout ----------

const clip = (s, n) => { const v = String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n); return v || undefined; };

/** El pedido del informe cuyo importe se puede descontar del primer mes, o null. Se descuenta una sola vez. */
export function creditFor(ctx, customerId) {
  const paid = all(ctx.db, "SELECT * FROM orders WHERE customer_id=? AND kind='report' AND status IN ('paid','working','fulfilled') ORDER BY id", customerId);
  return paid.find((o) => !parse(o.details_json).creditUsedBy) || null;
}
const couponId = (order) => `visibility-credit-${createHash('sha256').update(order.stripe_session_id).digest('hex').slice(0, 20)}`;

/** details: {name, city, state, website, vertical, brand}. Devuelve la URL de Stripe. Nadie crea productos a mano. */
export async function createCheckout(ctx, { plan, details = {}, businessId, reportToken, customerId, source = 'web' }) {
  const price = Object.hasOwn(PRICES, plan) ? PRICES[plan] : null;
  if (!price) throw new TypeError(`Plan desconocido: ${plan}`);
  const customer = customerId ? customerById(ctx, customerId) : null;
  if (plan === 'monthly' && customer && hasLiveSubscription(customer)) throw Object.assign(new Error('Ya tiene el plan'), { code: 'already_subscribed' });

  const metadata = {
    app: APP, plan, source: clip(source, 60), business_id: businessId ?? undefined, report: clip(reportToken, 60), customer_id: customer?.id,
    name: clip(details.name, 120), city: clip(details.city, 80), state: clip(details.state, 2), website: clip(details.website, 300),
    vertical: clip(normalizeVertical(details.vertical), 80), brand: clip(details.brand, 80),
  };
  const { baseUrl } = ctx.config;
  const params = {
    mode: price.mode, client_reference_id: `${APP}:${plan}:${businessId ?? 'new'}`, metadata, locale: 'en',
    line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: price.cents, product_data: { name: price.name }, ...(price.mode === 'subscription' ? { recurring: { interval: 'month' } } : {}) } }],
    success_url: `${baseUrl}/thanks?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: customer ? `${baseUrl}/account/${customer.access_token}` : `${baseUrl}${plan === 'whitelabel' ? '/agencies' : '/pricing'}`,
    custom_text: { submit: { message: `By paying you agree to the [Terms](${baseUrl}/terms). Any charge can be refunded within ${REFUND_DAYS} days.${price.mode === 'subscription' ? ' Renews monthly until you cancel.' : ''}` } },
  };
  if (customer?.stripe_customer_id) params.customer = customer.stripe_customer_id;
  else if (price.mode === 'payment') params.customer_creation = 'always';
  if (price.mode === 'payment') params.payment_intent_data = { metadata: { app: APP, plan } };
  else {
    params.subscription_data = { metadata: { app: APP, plan } };
    const credit = customer && creditFor(ctx, customer.id);
    if (credit) {
      const id = couponId(credit);
      try {
        await ctx.stripe.request('POST', '/v1/coupons', { id, amount_off: Math.min(credit.amount_cents, price.cents), currency: 'usd', duration: 'once', max_redemptions: 1, name: 'Report credit' });
      } catch (err) { if (err.code !== 'resource_already_exists') throw err; }
      params.discounts = [{ coupon: id }];
      metadata.credit_order = credit.id;
    }
  }
  const session = await ctx.stripe.request('POST', '/v1/checkout/sessions', params, { idempotencyKey: `checkout-${randomUUID()}` });
  if (!session?.url) throw new Error('Stripe no devolvió la URL de pago');
  logEvent(ctx, 'checkout.created', businessId ? `business:${businessId}` : null, { plan, source: metadata.source, credit: Boolean(params.discounts) });
  return { url: session.url, id: session.id };
}

const hasLiveSubscription = (c) => Boolean(c.stripe_subscription_id) && c.status !== 'canceled';

/** Portal de facturación. La configuración se crea por API la primera vez: nadie toca el panel. */
export async function portalUrl(ctx, customerId) {
  const c = customerById(ctx, customerId);
  if (!c?.stripe_customer_id) throw Object.assign(new Error('Sin cliente en Stripe'), { code: 'no_customer' });
  const mode = ctx.config.stripe.secretKey.includes('_live_') ? 'live' : 'test';
  const key = `stripe.portal.${mode}`;
  let configuration = getSetting(ctx, key);
  if (!configuration) {
    const { baseUrl } = ctx.config;
    const conf = await ctx.stripe.request('POST', '/v1/billing_portal/configurations', {
      business_profile: { privacy_policy_url: `${baseUrl}/privacy`, terms_of_service_url: `${baseUrl}/terms` },
      features: { invoice_history: { enabled: true }, payment_method_update: { enabled: true }, customer_update: { enabled: true, allowed_updates: ['email', 'address', 'tax_id'] }, subscription_cancel: { enabled: true, mode: 'at_period_end' } },
    }, { idempotencyKey: `portal-config-${randomUUID()}` });
    configuration = conf.id;
    setSetting(ctx, key, configuration);
  }
  const s = await ctx.stripe.request('POST', '/v1/billing_portal/sessions', { customer: c.stripe_customer_id, configuration, return_url: `${ctx.config.baseUrl}/account/${c.access_token}` });
  return s.url;
}

// ---------- Webhooks ----------

/** El evento llegó antes que otro del que depende. Responder 5xx hace que Stripe lo repita. */
export class RetryLater extends Error { constructor(m) { super(m); this.name = 'RetryLater'; this.retryable = true; } }

const idOf = (v) => (typeof v === 'string' ? v : v?.id) || null;
const subscriptionOf = (invoice) => idOf(invoice.parent?.subscription_details?.subscription ?? invoice.subscription);
const customerBySub = (ctx, sub) => (sub ? get(ctx.db, 'SELECT * FROM customers WHERE stripe_subscription_id=?', sub) : null);

/** Devuelve 'processed', 'duplicate' o 'ignored'. Lo anotado y sus efectos van en la misma transacción. */
export async function handleStripeEvent(ctx, event) {
  if (!event?.id || !event.type || !event.data?.object) throw new TypeError('Evento de Stripe mal formado');
  if (get(ctx.db, 'SELECT 1 FROM webhook_events WHERE id=?', event.id)) return 'duplicate';
  const handler = Object.hasOwn(HANDLERS, event.type) ? HANDLERS[event.type] : null;
  const obj = event.data.object;
  // Lo único que necesita red se consulta antes de abrir la transacción.
  const extra = handler?.prefetch ? await handler.prefetch(ctx, obj) : undefined;
  return tx(ctx.db, () => {
    const at = ctx.now().toISOString();
    const isNew = ctx.db.prepare('INSERT OR IGNORE INTO webhook_events (id, created_at) VALUES (?,?)').run(event.id, at).changes;
    if (!Number(isNew)) return 'duplicate';
    return handler && handler.apply(ctx, obj, event, extra) !== false ? 'processed' : 'ignored';
  });
}

function checkoutPaid(ctx, s) {
  const m = s.metadata || {};
  if (m.app !== APP || !Object.hasOwn(PRICES, m.plan) || s.payment_status !== 'paid') return false;
  if (get(ctx.db, 'SELECT 1 FROM orders WHERE stripe_session_id=?', s.id)) return false;
  const at = ctx.now().toISOString();
  const email = s.customer_details?.email || s.customer_email;
  const stripeCustomer = idOf(s.customer), sub = idOf(s.subscription);
  const monthly = m.plan === 'monthly';
  const report = m.report ? get(ctx.db, 'SELECT * FROM reports WHERE token=?', m.report) : null;
  const businessId = [Number(m.business_id), report?.business_id].find((id) => id && get(ctx.db, 'SELECT 1 FROM businesses WHERE id=?', id)) || null;

  let c = (m.customer_id && customerById(ctx, Number(m.customer_id))) || (stripeCustomer && get(ctx.db, 'SELECT * FROM customers WHERE stripe_customer_id=?', stripeCustomer)) || null;
  // Dos pestañas, dos suscripciones: la segunda se devuelve y se cancela, y la primera sigue como estaba.
  const duplicate = Boolean(monthly && c && hasLiveSubscription(c) && c.stripe_subscription_id !== sub);
  // Si la suscripción cambió antes de que llegara este evento, vale lo último que se supo de ella.
  const known = sub ? getSetting(ctx, `stripe.sub.${sub}`) : null;
  if (!c) {
    const id = insert(ctx.db, 'customers', {
      email: String(email || '').toLowerCase(), name: s.customer_details?.name, business_id: businessId, stripe_customer_id: stripeCustomer, stripe_subscription_id: sub,
      plan: m.plan, status: known?.status || 'active', brand_json: m.brand ? JSON.stringify({ name: m.brand }) : null, access_token: newToken(), created_at: at,
    });
    c = customerById(ctx, id);
  } else if (!duplicate) {
    const taken = stripeCustomer && get(ctx.db, 'SELECT 1 FROM customers WHERE stripe_customer_id=? AND id<>?', stripeCustomer, c.id);
    update(ctx.db, 'customers', c.id, {
      ...(monthly ? { plan: 'monthly', status: known?.status || 'active', stripe_subscription_id: sub } : {}),
      ...(stripeCustomer && !taken ? { stripe_customer_id: stripeCustomer } : {}), business_id: c.business_id || businessId,
    });
  }

  const pi = idOf(s.payment_intent);
  const early = pi ? getSetting(ctx, `stripe.pi.${pi}`) : null;
  const orderId = insert(ctx.db, 'orders', {
    stripe_session_id: s.id, stripe_payment_intent: pi, kind: m.plan, amount_cents: s.amount_total, status: early || 'paid', customer_id: c.id, source: m.source, created_at: at,
    details_json: JSON.stringify({
      businessId: businessId || (monthly ? c.business_id : null), reportToken: m.report, name: m.name, city: m.city, state: m.state, website: m.website, vertical: normalizeVertical(m.vertical) || undefined, brand: m.brand,
      subscription: sub, invoice: idOf(s.invoice), creditOrder: m.credit_order ? Number(m.credit_order) : undefined,
    }),
  });
  // Un cobro duplicado se devuelve: no gasta el descuento ni borra quién lo gastó de verdad.
  if (!duplicate && m.credit_order && orderById(ctx, Number(m.credit_order))) note(ctx, Number(m.credit_order), { creditUsedBy: orderId });
  if (businessId && m.plan !== 'whitelabel') ctx.db.prepare("UPDATE prospects SET state='customer', next_touch_at=NULL, updated_at=? WHERE business_id=?").run(at, businessId);
  logEvent(ctx, 'order.paid', `order:${orderId}`, { plan: m.plan, cents: s.amount_total, source: m.source, duplicate });
  if (duplicate) { failOrder(ctx, orderId, 'duplicate'); return true; }
  if (early) return true;
  mailLater(ctx, c.id, 'order_received', { orderId, plan: m.plan }, `received:${orderId}`);
  enqueue(ctx, 'order.fulfill', { orderId }, { dedupeKey: `fulfill:${orderId}` });
  return true;
}

function invoicePaid(ctx, inv) {
  // La primera factura llega también como checkout.session.completed, que es quien abre el pedido.
  const sub = subscriptionOf(inv);
  if (!sub || inv.billing_reason === 'subscription_create') return false;
  const c = customerBySub(ctx, sub);
  if (!c) {
    if (inv.parent?.subscription_details?.metadata?.app === APP && !getSetting(ctx, `stripe.sub.${sub}`)?.closed) throw new RetryLater('Factura de una suscripción aún sin registrar');
    return false;
  }
  if (get(ctx.db, 'SELECT 1 FROM orders WHERE stripe_session_id=?', inv.id)) return false;
  if (c.status === 'past_due') update(ctx.db, 'customers', c.id, { status: 'active' });
  if (inv.billing_reason !== 'subscription_cycle') return true;
  // La renovación mide lo mismo que se contrató: servicio, negocio y web salen del primer pedido de esta suscripción.
  const first = parse(get(ctx.db, "SELECT details_json FROM orders WHERE customer_id=? AND kind='monthly' AND json_extract(details_json,'$.subscription')=? ORDER BY id LIMIT 1", c.id, sub)?.details_json);
  const period = inv.lines?.data?.[0]?.period || {};
  const orderId = insert(ctx.db, 'orders', {
    stripe_session_id: inv.id, kind: 'monthly', amount_cents: inv.amount_paid, status: 'paid', customer_id: c.id, source: 'renewal', created_at: ctx.now().toISOString(),
    details_json: JSON.stringify({ businessId: first.businessId || c.business_id, name: first.name, city: first.city, state: first.state, website: first.website, vertical: first.vertical, subscription: sub, invoice: inv.id, renewal: true, periodStart: period.start, periodEnd: period.end }),
  });
  logEvent(ctx, 'order.renewed', `order:${orderId}`, { cents: inv.amount_paid });
  enqueue(ctx, 'customer.monthly', { customerId: c.id, orderId }, { dedupeKey: `monthly:${inv.id}` });
  return true;
}

function invoiceFailed(ctx, inv) {
  const c = customerBySub(ctx, subscriptionOf(inv));
  // Stripe no garantiza el orden: si esa factura ya consta pagada, este aviso es viejo.
  if (!c || c.status === 'canceled' || inv.billing_reason === 'subscription_create' || get(ctx.db, 'SELECT 1 FROM orders WHERE stripe_session_id=?', inv.id)) return false;
  update(ctx.db, 'customers', c.id, { status: 'past_due' });
  mailLater(ctx, c.id, 'payment_failed', { invoiceId: inv.id }, `payment_failed:${inv.id}`);
  logEvent(ctx, 'invoice.failed', `customer:${c.id}`);
}

function subscriptionChanged(ctx, sub, event) {
  if (sub.metadata?.app !== APP && !customerBySub(ctx, sub.id)) return false;
  const key = `stripe.sub.${sub.id}`;
  const last = getSetting(ctx, key);
  const closed = event.type.endsWith('.deleted') || ['canceled', 'incomplete_expired'].includes(sub.status);
  if (last && (last.closed || event.created < last.at) && !closed) return false;
  if (last?.closed) return false;
  const status = closed ? 'canceled' : ['past_due', 'unpaid', 'paused', 'incomplete'].includes(sub.status) ? 'past_due' : sub.cancel_at_period_end || sub.cancel_at ? 'canceling' : 'active';
  setSetting(ctx, key, { at: event.created, status, closed });
  const c = customerBySub(ctx, sub.id);
  if (!c) return true;
  if (c.status !== 'disputed') update(ctx.db, 'customers', c.id, { status });
  if (closed) {
    logEvent(ctx, 'subscription.ended', `customer:${c.id}`);
    // Si acaba por una devolución, ese correo ya lo explica.
    const refunded = get(ctx.db, "SELECT 1 FROM orders WHERE customer_id=? AND kind='monthly' AND status IN ('refunding','refunded','disputed','failed')", c.id);
    if (!refunded) mailLater(ctx, c.id, 'plan_ended', { subscriptionId: sub.id }, `plan_ended:${sub.id}`);
  }
}

const orderByPi = (ctx, pi) => (pi ? get(ctx.db, 'SELECT * FROM orders WHERE stripe_payment_intent=?', pi) : null);
/** Un cobro de suscripción solo trae el pago: hay que preguntar de qué factura es. */
async function invoiceForPayment(ctx, obj) {
  const pi = idOf(obj.payment_intent);
  if (!pi || orderByPi(ctx, pi) || obj.metadata?.app === APP) return null;
  const list = await ctx.stripe.request('GET', '/v1/invoice_payments', { payment: { type: 'payment_intent', payment_intent: pi }, limit: 1 });
  return idOf(list?.data?.[0]?.invoice);
}
function orderForPayment(ctx, obj, invoiceId) {
  const pi = idOf(obj.payment_intent);
  const found = orderByPi(ctx, pi);
  if (found) return found;
  const byInvoice = invoiceId && get(ctx.db, "SELECT * FROM orders WHERE stripe_session_id=? OR json_extract(details_json,'$.invoice')=?", invoiceId, invoiceId);
  if (byInvoice) update(ctx.db, 'orders', byInvoice.id, { stripe_payment_intent: pi });
  return byInvoice || null;
}

function chargeRefunded(ctx, ch, _event, invoiceId) {
  const full = ch.refunded === true;
  const o = orderForPayment(ctx, ch, invoiceId);
  if (!o) {
    if (full && ch.metadata?.app === APP) { setSetting(ctx, `stripe.pi.${idOf(ch.payment_intent)}`, 'refunded'); return true; }
    return false;
  }
  if (!full) { note(ctx, o.id, { partialRefundCents: ch.amount_refunded }); logEvent(ctx, 'order.partial_refund', `order:${o.id}`, { cents: ch.amount_refunded }); return true; }
  markRefunded(ctx, o.id);
}

function disputeCreated(ctx, d, _event, invoiceId) {
  const o = orderForPayment(ctx, d, invoiceId);
  if (!o) {
    // Los metadatos de una disputa no heredan los del pago: se guarda por si el pedido llega después.
    if (idOf(d.payment_intent)) setSetting(ctx, `stripe.pi.${idOf(d.payment_intent)}`, 'disputed');
    return false;
  }
  if (o.status !== 'refunded') update(ctx.db, 'orders', o.id, { status: 'disputed' });
  if (o.kind === 'monthly') {
    update(ctx.db, 'customers', o.customer_id, { status: 'disputed' });
    enqueue(ctx, 'subscription.cancel', { customerId: o.customer_id, subscription: parse(o.details_json).subscription }, { dedupeKey: `cancel:dispute:${d.id}` });
  }
  logEvent(ctx, 'alert.dispute', `order:${o.id}`, { reason: d.reason, cents: d.amount, dueBy: d.evidence_details?.due_by });
}

const HANDLERS = {
  'checkout.session.completed': { apply: checkoutPaid },
  'checkout.session.async_payment_succeeded': { apply: checkoutPaid },
  'invoice.paid': { apply: invoicePaid },
  'invoice.payment_failed': { apply: invoiceFailed },
  'customer.subscription.updated': { apply: subscriptionChanged },
  'customer.subscription.deleted': { apply: subscriptionChanged },
  'charge.refunded': { prefetch: invoiceForPayment, apply: chargeRefunded },
  'charge.dispute.created': { prefetch: invoiceForPayment, apply: disputeCreated },
};

// ---------- Entrega ----------

const words = (s) => String(s || '').normalize('NFKD').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

/** Fila de `businesses` para lo que alguien escribió. En una ficha de Google nunca se guarda la web escrita: saldría en la página pública de la ciudad.  Solo gasta si no lo conocemos. Sin ficha en Google: con typedOk vale lo escrito; si no, null. */
export async function ensureBusiness(ctx, d, { customer, typedOk = true, feature = 'order-lookup' }) {
  const known = d.businessId && get(ctx.db, 'SELECT * FROM businesses WHERE id=?', d.businessId);
  if (known) return known;
  const state = stateCode(d.state), domain = d.website ? ownDomain(d.website) : null;
  if (!d.name || !d.city || !state) throw Object.assign(new Error('Faltan datos del negocio'), { permanent: true });
  const local = all(ctx.db, 'SELECT * FROM businesses WHERE state=? AND lower(city)=lower(?) ORDER BY reviews DESC', state, d.city);
  const mine = (domain && local.find((b) => b.domain === domain)) || local.find((b) => words(b.name) === words(d.name) && (!domain || !b.domain));
  if (mine) return mine;

  let place = null;
  try {
    const { data } = await ctx.treg.call('treg.google.serp.maps', { body: { q: `${d.name} ${d.city}, ${state}`, country: 'us' }, customer, feature, maxCostUsd: 0.005 });
    const rows = (data?.output?.places ?? data?.places ?? []).filter((p) => p?.name && p.place_id && stateCode(p.region) === state);
    place = (domain && rows.find((p) => p.website && ownDomain(p.website) === domain)) || rows.find((p) => words(p.name) === words(d.name) && (!domain || !p.website)) || null;
  } catch (err) {
    if (err.retryable || !typedOk) throw err;
    ctx.log(`ficha de Google no disponible (${err.code || err.name}); se usan los datos escritos`);
  }
  const old = place && get(ctx.db, 'SELECT * FROM businesses WHERE place_id=?', String(place.place_id));
  if (old) return old;
  if (!place && !typedOk) return null;
  const id = insert(ctx.db, 'businesses', {
    place_id: place ? String(place.place_id) : null, name: place?.name || d.name, website: place ? place.website : d.website, domain: place ? place.website && ownDomain(place.website) : domain,
    phone: place?.phone, address: place?.street || place?.address, city: d.city, state, vertical: normalizeVertical(d.vertical) || ctx.config.market.vertical,
    rating: Number(place?.rating) || null, reviews: place ? Number(place.review_count) || 0 : null, raw_json: JSON.stringify({ source: 'checkout' }), created_at: ctx.now().toISOString(),
  });
  return get(ctx.db, 'SELECT * FROM businesses WHERE id=?', id);
}

class Superseded extends Error {}

/** Cada paso anota su resultado en details_json, así que repetir la función sigue donde se quedó. */
export async function fulfillOrder(ctx, orderId) {
  const order = orderById(ctx, orderId);
  if (!order) throw new Error(`No existe el pedido ${orderId}`);
  if (!LIVE.includes(order.status)) return { status: order.status };
  let d = note(ctx, orderId, { tries: (parse(order.details_json).tries || 0) + 1 });
  update(ctx.db, 'orders', orderId, { status: 'working' });
  // Una devolución o una disputa a mitad de camino detiene el trabajo.
  const step = (patch) => {
    if (!LIVE.includes(orderById(ctx, orderId).status)) throw new Superseded();
    if (patch) d = note(ctx, orderId, patch);
  };
  try {
    const customer = customerById(ctx, order.customer_id);
    const tag = `cust_${customer.id}`;
    const b = await ensureBusiness(ctx, d, { customer: tag });
    step(d.businessId === b.id ? null : { businessId: b.id });
    if (customer.business_id == null) update(ctx.db, 'customers', customer.id, { business_id: b.id });
    const kind = order.kind === 'monthly' ? 'monthly' : 'full';

    // Quien pasa del informe al plan ya tiene una medición reciente: se activan sus arreglos en vez de repetirla.
    if (!d.reportId && d.creditOrder && !d.renewal) {
      const before = orderById(ctx, d.creditOrder);
      if (before?.status === 'fulfilled' && before.report_id && daysSince(ctx, before.fulfilled_at) <= REUSE_REPORT_DAYS) step({ reportId: before.report_id, reused: true });
    }
    if (!d.reportId) {
      const vertical = normalizeVertical(d.vertical) || b.vertical || ctx.config.market.vertical;
      if (d.comparables === undefined) step({ comparables: await (await dep(ctx, 'ensureListings'))(ctx, { vertical, city: b.city, state: b.state, businessId: b.id, customer: tag }) });
      if (!d.studyId) {
        const studyId = await (await dep(ctx, 'createStudy'))(ctx, { kind: kind === 'full' ? 'report' : 'monthly', vertical, city: b.city, state: b.state, businessId: b.id, customer: tag, reps: 10 });
        step({ studyId });
      }
      const r = await (await dep(ctx, 'runStudy'))(ctx, d.studyId);
      step();
      // Con cobertura suficiente pero incompleta se insiste un par de veces antes de darla por buena.
      const enough = r.status === 'complete' || (r.reportable && (!r.missing || d.tries >= 3));
      if (!enough) throw Object.assign(new Error(`Medición incompleta: ${r.done} respuestas${r.stopped ? `, detenida por ${r.stopped}` : ''}`), r.stopped === 'budget' ? { code: 'customer_budget' } : {});
      // buildReport revisa también la web del negocio (auditSite) y guarda el resultado dentro del informe.
      const row = get(ctx.db, 'SELECT * FROM reports WHERE study_id=? AND customer_id=? AND kind=?', d.studyId, customer.id, kind)
        || await (await dep(ctx, 'buildReport'))(ctx, { businessId: b.id, studyId: d.studyId, kind, customerId: customer.id, website: d.website });
      step({ reportId: row.id });
    }
    if (!d.fixesDone) {
      if (!get(ctx.db, 'SELECT 1 FROM fixes WHERE report_id=?', d.reportId)) await (await dep(ctx, 'proposeFixes'))(ctx, d.reportId);
      step({ fixesDone: true });
    }
    tx(ctx.db, () => {
      step();
      update(ctx.db, 'orders', orderId, { status: 'fulfilled', report_id: d.reportId, fulfilled_at: ctx.now().toISOString() });
      mailLater(ctx, customer.id, order.kind === 'monthly' ? 'monthly_ready' : 'report_ready', { orderId, reportId: d.reportId, reused: Boolean(d.reused) }, `ready:${orderId}`);
      logEvent(ctx, 'order.fulfilled', `order:${orderId}`, { kind: order.kind, tries: d.tries });
    });
    return { status: 'fulfilled', reportId: d.reportId };
  } catch (err) {
    if (err instanceof Superseded) return { status: orderById(ctx, orderId).status };
    // Falta de saldo no es culpa del pedido: espera sin gastar intentos, pero no más de tres días con el dinero del cliente.
    const broke = ['total_budget', 'customer_budget'].includes(err.code);
    if (broke && ctx.now() - new Date(order.created_at) < 3 * 864e5) {
      note(ctx, orderId, { tries: d.tries - 1 });
      throw err;
    }
    if (broke || err.permanent || d.tries >= MAX_TRIES) {
      ctx.log(`pedido ${orderId}: no se puede entregar; se devuelve el dinero`);
      tx(ctx.db, () => failOrder(ctx, orderId, 'fulfillment_failed', err));
      return { status: 'failed' };
    }
    throw err;
  }
}

function failOrder(ctx, orderId, reason, err) {
  if (!LIVE.includes(orderById(ctx, orderId).status)) return;
  update(ctx.db, 'orders', orderId, { status: 'failed' });
  note(ctx, orderId, { failReason: reason });
  logEvent(ctx, 'alert.order_failed', `order:${orderId}`, { reason, error: err ? String(err.message).slice(0, 200) : undefined });
  enqueue(ctx, 'order.refund', { orderId, reason }, { dedupeKey: `refund:${orderId}` });
}

/** Un pedido por factura pagada: entrega los que falten. */
export async function renewMonthly(ctx, customerId) {
  const due = all(ctx.db, "SELECT id FROM orders WHERE customer_id=? AND kind='monthly' AND status IN ('paid','working') ORDER BY id", customerId);
  const out = [];
  for (const o of due) out.push({ orderId: o.id, ...(await fulfillOrder(ctx, o.id)) });
  return out;
}

// ---------- Devoluciones y bajas ----------

/** ¿Puede el cliente pedir ya esta devolución? */
export function refundCheck(ctx, order) {
  if (!order) return { ok: false, reason: 'not_found' };
  if (order.status === 'refunded' || order.status === 'refunding') return { ok: false, reason: 'already_refunded' };
  if (order.status === 'disputed') return { ok: false, reason: 'disputed' };
  if (daysSince(ctx, order.created_at) > REFUND_DAYS) return { ok: false, reason: 'window_closed' };
  // Los 149 ya se descontaron del plan: primero se devuelve el plan.
  const used = parse(order.details_json).creditUsedBy;
  if (used && !['refunded', 'failed'].includes(orderById(ctx, used)?.status)) return { ok: false, reason: 'credited_to_plan' };
  return { ok: true };
}

const OUR_FAULT = ['fulfillment_failed', 'duplicate'];

/** → {ok, status} o {ok:false, reason}. Plazo de 14 días salvo que el fallo sea nuestro. Repetirla no devuelve dos veces. */
export async function refundOrder(ctx, orderId, reason = 'customer_request') {
  let order = orderById(ctx, orderId);
  if (!order) return { ok: false, reason: 'not_found' };
  if (order.status === 'refunded') return { ok: true, status: 'refunded' };
  if (order.status !== 'refunding') {
    const check = refundCheck(ctx, order);
    if (!check.ok && !(OUR_FAULT.includes(reason) && check.reason !== 'disputed')) return check;
    tx(ctx.db, () => {
      update(ctx.db, 'orders', orderId, { status: 'refunding' });
      note(ctx, orderId, { refundReason: reason });
      // Red de seguridad: si algo se corta aquí, un trabajo lo termina.
      enqueue(ctx, 'order.refund', { orderId, reason }, { dedupeKey: `refund-safety:${orderId}`, runAt: new Date(ctx.now().getTime() + 5 * 60_000) });
    });
    order = orderById(ctx, orderId);
  }
  const d = parse(order.details_json);
  try {
    if (order.kind === 'monthly' && d.subscription) await endSubscription(ctx, d.subscription);
    if (order.kind === 'report') await dropCoupon(ctx, order);
    let pi = order.stripe_payment_intent;
    if (!pi && d.invoice) {
      const list = await ctx.stripe.request('GET', '/v1/invoice_payments', { invoice: d.invoice, status: 'paid', limit: 1 });
      pi = idOf(list?.data?.[0]?.payment?.payment_intent);
      if (pi) update(ctx.db, 'orders', orderId, { stripe_payment_intent: pi });
    }
    if (!pi) throw Object.assign(new Error('No se encuentra el pago'), { code: 'no_payment' });
    const refund = await ctx.stripe.request('POST', '/v1/refunds', { payment_intent: pi, reason: reason === 'duplicate' ? 'duplicate' : 'requested_by_customer', metadata: { app: APP, why: String(reason).slice(0, 100) } }, { idempotencyKey: `refund-${pi}` });
    if (['failed', 'canceled'].includes(refund?.status)) throw Object.assign(new Error('Stripe no completó la devolución'), { code: 'refund_failed' });
  } catch (err) {
    if (err.code === 'charge_already_refunded') { tx(ctx.db, () => markRefunded(ctx, orderId)); return { ok: true, status: 'refunded' }; }
    if (err.code === 'charge_disputed') { update(ctx.db, 'orders', orderId, { status: 'disputed' }); return { ok: false, reason: 'disputed' }; }
    logEvent(ctx, 'alert.refund_retry', `order:${orderId}`, { code: err.code || err.name });
    return { ok: true, status: 'refunding', pending: true };
  }
  tx(ctx.db, () => markRefunded(ctx, orderId));
  return { ok: true, status: 'refunded' };
}

function markRefunded(ctx, orderId) {
  const o = orderById(ctx, orderId);
  if (o.status === 'refunded') return;
  const d = parse(o.details_json);
  update(ctx.db, 'orders', orderId, { status: 'refunded' });
  logEvent(ctx, 'order.refunded', `order:${orderId}`, { cents: o.amount_cents, reason: d.refundReason || 'stripe' });
  const template = d.refundReason === 'fulfillment_failed' ? 'order_failed_refunded' : 'refund_done';
  mailLater(ctx, o.customer_id, template, { orderId, cents: o.amount_cents, duplicate: d.refundReason === 'duplicate' }, `refunded:${orderId}`);
}

async function endSubscription(ctx, sub) {
  try { await ctx.stripe.request('DELETE', `/v1/subscriptions/${encodeURIComponent(sub)}`); } catch (err) { if (err.status !== 404 && err.code !== 'resource_missing') throw err; }
  ctx.db.prepare("UPDATE customers SET status='canceled' WHERE stripe_subscription_id=? AND status<>'disputed'").run(sub);
  // Al cancelar, Stripe deja de cobrar solo las facturas abiertas, pero siguen debiéndose y se pueden pagar: se anulan.
  // https://docs.stripe.com/billing/subscriptions/cancel (leído el 28-12-2026)
  const open = await ctx.stripe.request('GET', '/v1/invoices', { subscription: sub, status: 'open', limit: 100 });
  for (const inv of open?.data || []) {
    try { await ctx.stripe.request('POST', `/v1/invoices/${encodeURIComponent(inv.id)}/void`, {}, { idempotencyKey: `void-${inv.id}` }); } catch (err) {
      if (err.retryable) throw err;
      logEvent(ctx, 'alert.invoice_not_voided', `invoice:${inv.id}`, { code: err.code || err.name });
    }
  }
}

/** Sin informe pagado no hay descuento que aplicar en un checkout que siga abierto. */
async function dropCoupon(ctx, order) {
  try { await ctx.stripe.request('DELETE', `/v1/coupons/${couponId(order)}`); } catch (err) { if (err.status !== 404 && err.code !== 'resource_missing') throw err; }
}

/** Por defecto termina al final del periodo pagado. Con un pago fallido no hay periodo pagado, así que corta ya, igual que `{now:true}`: sin devolver dinero. */
export async function cancelSubscription(ctx, customerId, { now = false } = {}) {
  const c = customerById(ctx, customerId);
  if (!c?.stripe_subscription_id || c.status === 'canceled') return { ok: false, reason: 'no_subscription' };
  const sub = c.stripe_subscription_id;
  if (now || c.status === 'past_due') {
    try { await endSubscription(ctx, sub); } catch (err) {
      if (customerById(ctx, customerId).status !== 'canceled') throw err;
      // La suscripción ya está cancelada; queda por anular alguna factura.
      enqueue(ctx, 'subscription.cancel', { customerId, subscription: sub }, { dedupeKey: `cancel:void:${sub}` });
    }
    logEvent(ctx, 'subscription.cancel_requested', `customer:${customerId}`);
    return { ok: true, status: 'canceled', endsAt: null };
  }
  const s = await ctx.stripe.request('POST', `/v1/subscriptions/${encodeURIComponent(sub)}`, { cancel_at_period_end: true }, { idempotencyKey: `cancel-${sub}-${ctx.now().getTime()}` });
  const end = s?.items?.data?.[0]?.current_period_end ?? s?.cancel_at;
  const endsAt = end ? new Date(end * 1000).toISOString() : null;
  update(ctx.db, 'customers', customerId, { status: 'canceling' });
  logEvent(ctx, 'subscription.cancel_requested', `customer:${customerId}`);
  mailLater(ctx, customerId, 'plan_canceling', { endsAt }, `plan_canceling:${sub}:${endsAt}`);
  return { ok: true, status: 'canceling', endsAt };
}

// ---------- Trabajos ----------

export const jobHandlers = {
  'order.fulfill': (ctx, p) => fulfillOrder(ctx, p.orderId),
  'customer.monthly': (ctx, p) => (p.orderId ? fulfillOrder(ctx, p.orderId) : renewMonthly(ctx, p.customerId)),
  'order.refund': async (ctx, p) => {
    const r = await refundOrder(ctx, p.orderId, p.reason);
    if (r.pending) throw new Error('Devolución pendiente');
  },
  'subscription.cancel': (ctx, p) => (p.subscription ? endSubscription(ctx, p.subscription) : cancelSubscription(ctx, p.customerId, { now: true })),
  'fix.apply': async (ctx, p) => (await dep(ctx, 'applyFix'))(ctx, p.fixId),
  'customer.mail': async (ctx, p) => (await dep(ctx, 'sendCustomerMail'))(ctx, p.customerId, p.template, p.data || {}),
};

/** Para el planificador: recoge pedidos y devoluciones que se quedaron sin trabajo vivo. */
export function reconcileOrders(ctx) {
  const before = new Date(ctx.now().getTime() - 30 * 60_000).toISOString();
  const day = ctx.now().toISOString().slice(0, 13);
  let revived = 0;
  for (const o of all(ctx.db, "SELECT id, status, details_json FROM orders WHERE status IN ('paid','working','refunding','failed') AND created_at<?", before)) {
    if (get(ctx.db, "SELECT 1 FROM jobs WHERE status IN ('queued','running') AND type IN ('order.fulfill','customer.monthly','order.refund') AND json_extract(payload_json,'$.orderId')=?", o.id)) continue;
    const refund = !LIVE.includes(o.status), d = parse(o.details_json);
    if (enqueue(ctx, refund ? 'order.refund' : 'order.fulfill', { orderId: o.id, reason: d.refundReason || d.failReason }, { dedupeKey: `revive:${o.id}:${day}` })) revived++;
  }
  return revived;
}
