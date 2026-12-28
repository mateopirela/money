import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { config, PLANS } from '../core/config.mjs';
import { db, tx, now, newId, logEvent, isSuppressed, kvGet, kvSet } from '../core/db.mjs';
import { enqueue } from '../core/jobs.mjs';
import { storeDomain, normalizeStoreUrl } from '../core/net.mjs';
import { sampleDailyCap } from './settings.mjs';
import { addRejected } from './rejected.mjs';

const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const hydrate = (r) => r && { ...r, notes: parse(r.notes, {}), result: parse(r.result_json, null) };
export const getOrder = (id) => hydrate(db().prepare('SELECT * FROM orders WHERE id=?').get(id));
export const getCustomer = (id) => db().prepare('SELECT * FROM customers WHERE id=?').get(id);
export const patchNotes = (id, patch) => db().prepare("UPDATE orders SET notes=json_patch(COALESCE(notes,'{}'),?), updated_at=? WHERE id=?").run(JSON.stringify(patch), now(), id);
/** Cambia de estado solo desde los estados dados: así un webhook y el trabajador no se pisan. */
export function setStatus(id, to, from, error = undefined) {
  const r = db().prepare(`UPDATE orders SET status=?, updated_at=?, error=CASE WHEN ? THEN ? ELSE error END WHERE id=? AND status IN (${from.map(() => '?').join(',')})`)
    .run(to, now(), error === undefined ? 0 : 1, error ?? null, id, ...from);
  return r.changes > 0;
}
export function orderDir(id) {
  const d = join(config().dataDir, 'orders', id);
  mkdirSync(d, { recursive: true });
  return d;
}

export function normEmail(v) {
  const e = String(v || '').trim().toLowerCase();
  return e.length <= 254 && /^[^\s@<>"(),;:\\[\]]+@([a-z0-9-]+\.)+[a-z]{2,}$/.test(e) ? e : null;
}
export function upsertCustomer(email, domain, source = null) {
  db().prepare("INSERT OR IGNORE INTO customers(id,email,store_domain,status,source,created_at) VALUES(?,?,?,'lead',?,?)").run(newId('cus'), email, domain, source, now());
  if (source) db().prepare("UPDATE customers SET source=? WHERE email=? AND store_domain=? AND source IS NULL AND status='lead'").run(source, email, domain);
  return db().prepare('SELECT * FROM customers WHERE email=? AND store_domain=?').get(email, domain);
}
export function insertOrder({ customerId, plan, storeUrl, productUrl = null, status, externalRef = null, revisionOf = null, notes = {}, amount = 0 }) {
  const id = newId('ord');
  const r = db().prepare('INSERT OR IGNORE INTO orders(id,customer_id,plan,store_url,product_url,status,external_ref,revision_of,notes,amount_usd,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, customerId, plan, storeUrl, productUrl, status, externalRef, revisionOf, JSON.stringify(notes), amount, now(), now());
  return r.changes ? id : null;
}
/** Todo trabajo que produce anuncios lleva la clave `produce:<pedido>:<n>`; la vigilancia depende de eso. */
export function enqueueProduce(orderId, n = 0, { kind = 'order.produce', delaySec = 0 } = {}) {
  const paid = getOrder(orderId).amount_usd > 0;
  // la cola ordena por fecha: con fecha pasada lo pagado va antes que las muestras
  return enqueue(kind, { orderId }, { dedupeKey: `produce:${orderId}:${n}`, delaySec: paid && !delaySec ? -30 * 86400 : delaySec });
}
export const notify = (orderId, what, extra = {}, tag = '') => enqueue('order.notify', { orderId, what, ...extra }, { dedupeKey: `notify:${orderId}:${what}:${tag}` });

const NOT_INTERNAL = "(external_ref IS NULL OR external_ref NOT GLOB 'prospect:*')";
export const domainSamples = (domain) => db().prepare(`SELECT o.*, c.email FROM orders o JOIN customers c ON c.id=o.customer_id
  WHERE c.store_domain=? AND o.plan='sample' AND ${NOT_INTERNAL} ORDER BY o.created_at DESC`).all(domain);
const sampleTaken = (rows) => rows.some((o) => !['pending_confirm', 'failed'].includes(o.status)) || rows.filter((o) => o.status === 'failed').length >= 2;

/**
 * Pide la confirmación por correo. Lo que devuelve es solo para registro: quien visita ve siempre
 * el mismo mensaje, para no revelar qué tiendas o correos ya existen.
 */
export function requestSample({ email, storeUrl, productUrl, source }) {
  const url = normalizeStoreUrl(storeUrl); const domain = storeDomain(storeUrl);
  if (isSuppressed(email) || isSuppressed(domain)) return { result: 'suppressed' };
  return tx(() => {
    const rows = domainSamples(domain);
    if (sampleTaken(rows)) {
      const own = rows.find((o) => o.email === email && ['delivered', 'queued', 'running', 'needs_input'].includes(o.status));
      if (own) notify(own.id, 'sample_exists', {}, now().slice(0, 10));
      return { result: 'exists' };
    }
    const c = upsertCustomer(email, domain, source);
    const pending = rows.find((o) => o.email === email && o.status === 'pending_confirm');
    const id = pending?.id || insertOrder({ customerId: c.id, plan: 'sample', storeUrl: url.href, productUrl, status: 'pending_confirm' });
    if (pending) db().prepare('UPDATE orders SET store_url=?, product_url=?, updated_at=? WHERE id=?').run(url.href, productUrl ?? null, now(), id);
    notify(id, 'confirm', {}, now()); // cada solicitud manda un enlace nuevo; el límite por correo lo acota
    logEvent('sample_requested', id);
    return { result: 'sent', orderId: id };
  });
}

/** Reserva hueco en el tope diario global; si hoy está lleno, el trabajo queda para otro día. */
function sampleSlot() {
  const cap = sampleDailyCap();
  for (let d = 0; d < 7; d++) {
    const day = new Date(Date.now() + d * 86400_000).toISOString().slice(0, 10);
    const n = kvGet(`sample_slots:${day}`) || 0;
    if (n < cap) {
      kvSet(`sample_slots:${day}`, n + 1);
      return d ? Math.ceil((Date.parse(day) - Date.now()) / 1000) + 60 : 0;
    }
  }
  return null;
}

/** Doble opt-in terminado. → 'started' | 'already' | 'taken' | 'full' */
export function confirmSample(orderId) {
  return tx(() => {
    const o = getOrder(orderId);
    if (!o || o.plan !== 'sample') return 'taken';
    if (o.status !== 'pending_confirm') return 'already';
    const c = getCustomer(o.customer_id);
    if (isSuppressed(c.email) || isSuppressed(c.store_domain) || sampleTaken(domainSamples(c.store_domain))) return 'taken';
    const delaySec = sampleSlot();
    if (delaySec === null) return 'full';
    db().prepare('UPDATE customers SET email_confirmed_at=COALESCE(email_confirmed_at,?) WHERE id=?').run(now(), c.id);
    setStatus(orderId, 'queued', ['pending_confirm']);
    enqueueProduce(orderId, 0, { delaySec });
    logEvent('sample_confirmed', orderId, { delaySec });
    return 'started';
  });
}

export function createPaidOrder({ email, plan, storeUrl, productUrl, competitors, source }) {
  const c = upsertCustomer(email, storeDomain(storeUrl), source);
  const id = insertOrder({ customerId: c.id, plan, storeUrl: normalizeStoreUrl(storeUrl).href, productUrl, status: 'pending_confirm', notes: { competitors, unpaid: true } });
  logEvent('checkout_started', id, { plan });
  return { order: getOrder(id), customer: c };
}

/**
 * El cliente de Stripe es el de ESTE pago, no el del correo: cualquiera puede escribir un correo ajeno en el formulario,
 * y con él no debe llegar a la tarjeta guardada ni a las facturas de otra persona.
 */
export const stripeCustomerOf = (o) => o.notes.customer || (o.notes.rootId && getOrder(o.notes.rootId)?.notes.customer) || null;

/** Pago confirmado. Repetible: dos avisos del mismo cobro solo encolan una producción. */
export function markPaid(orderId, { sessionId, pi, invoice, subId, stripeCustomer, amountCents }) {
  const o = getOrder(orderId);
  if (!o || !PLANS[o.plan]?.mode) return false;
  patchNotes(orderId, Object.fromEntries(Object.entries({ sessionId, pi, invoice, subId, amountCents, customer: stripeCustomer }).filter(([, v]) => v)));
  const first = setStatus(orderId, 'paid', ['pending_confirm'], null);
  if (first) {
    db().prepare('UPDATE orders SET amount_usd=?, notes=json_remove(notes,\'$.unpaid\') WHERE id=?').run((amountCents ?? PLANS[o.plan].usd * 100) / 100, orderId);
    db().prepare("UPDATE customers SET status='customer' WHERE id=?").run(o.customer_id);
    enqueueProduce(orderId);
    notify(orderId, 'received');
    logEvent('paid', orderId, { plan: o.plan, cents: amountCents });
  }
  if (subId) kvSet(`sub:${subId}`, { rootId: orderId, status: 'active', cancelAtPeriodEnd: false, ...kvGet(`sub:${subId}`) });
  return first;
}

export function createRenewal(root, invoice) {
  const id = insertOrder({
    customerId: root.customer_id, plan: root.plan, storeUrl: root.store_url,
    productUrl: kvGet(`sub_product:${root.notes.subId}`) || root.product_url, status: 'paid', externalRef: invoice.id,
    notes: { rootId: root.id, subId: root.notes.subId, invoice: invoice.id, amountCents: invoice.amount_paid, customer: stripeCustomerOf(root), competitors: root.notes.competitors },
    amount: invoice.amount_paid / 100,
  });
  if (!id) return null;
  enqueueProduce(id, 0, { kind: 'subscription.renew' });
  notify(id, 'renewed');
  logEvent('renewed', id, { cents: invoice.amount_paid });
  return id;
}

/** Hay algo que entregar aunque no llegue el CSV. Sin reseñas suficientes (`none`) o con cero anuncios, no. */
export const canGoAhead = (o) => o.status === 'needs_input' && ['zero', 'few'].includes(o.notes.askWhy) && o.notes.askMade !== 0;
/** "Entrega lo que tengas": lo pide el cliente con un botón, o pasa solo a los tres días de silencio. */
export function goAhead(o) {
  if (!canGoAhead(o) || !setStatus(o.id, 'queued', ['needs_input'], null)) return false;
  patchNotes(o.id, { goAhead: true });
  enqueueProduce(o.id, 'go');
  logEvent('go_ahead', o.id);
  return true;
}

export const REVISION_REASONS = { claim: 'A claim is not accurate', brand: 'Off brand', product: 'Wrong product', other: 'Something else' };
export const REVISION_DAYS = 14;
export function canRevise(o) {
  return o.status === 'delivered' && o.amount_usd > 0 && !o.revision_of && o.result?.ads.length > 0 && !o.notes.filesPurged && !o.notes.disputed
    && Date.now() - Date.parse(o.result.producedAt) < REVISION_DAYS * 86400_000
    && !db().prepare('SELECT 1 FROM orders WHERE external_ref=?').get(`rev:${o.id}`);
}
/** external_ref único = una sola revisión por pedido, aunque se envíe dos veces el formulario. */
export function requestRevision(o, { adIds, reason, productUrl }) {
  return tx(() => {
    if (!canRevise(getOrder(o.id))) return null;
    const id = insertOrder({
      customerId: o.customer_id, plan: o.plan, storeUrl: o.store_url, productUrl: productUrl || o.product_url,
      status: 'queued', externalRef: `rev:${o.id}`, revisionOf: o.id, notes: { replace: adIds, reason, newProduct: !!productUrl },
    });
    if (id && reason === 'claim') addRejected(o.customer_id, o.result.ads.filter((a) => adIds.includes(a.id)).flatMap((a) => a.claims.flatMap((c) => c.support)));
    if (id) { enqueue('order.produce', { orderId: id }, { dedupeKey: `produce:${id}:0`, delaySec: -30 * 86400 }); logEvent('revision_requested', id, { reason, n: adIds.length }); }
    return id;
  });
}
