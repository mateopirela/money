import { db, tx, now, logEvent, kvGet, kvSet } from '../core/db.mjs';
import { enqueue } from '../core/jobs.mjs';
import { getOrder, markPaid, createRenewal, setStatus, notify } from './orders.mjs';
import { stripe, refundFailed } from './stripe.mjs';
import { switches } from './settings.mjs';

const idOf = (v) => (typeof v === 'string' ? v : v?.id) || null;

const paidSession = (s) => markPaid(s.metadata?.order_id || s.client_reference_id, {
  sessionId: s.id, pi: idOf(s.payment_intent), invoice: idOf(s.invoice), subId: idOf(s.subscription), stripeCustomer: idOf(s.customer), amountCents: s.amount_total,
});

function subscriptionOf(invoice) { // `parent` desde 2025-03-31; lo antiguo por si el webhook quedó en otra versión
  const d = invoice.parent?.subscription_details || invoice.subscription_details || {};
  return { subId: idOf(d.subscription) || idOf(invoice.subscription), orderId: d.metadata?.order_id };
}
const rootOf = ({ subId, orderId }) => getOrder(orderId || kvGet(`sub:${subId}`)?.rootId || '');

export function invoicePaid(inv) {
  const ref = subscriptionOf(inv);
  if (!ref.subId) return 'not_subscription';
  const root = rootOf(ref);
  if (!root && !ref.orderId) return 'foreign'; // la cuenta de Stripe es de varios productos; las nuestras llevan siempre order_id
  if (!root) { logEvent('alert', 'unmatched_invoice', { invoice: inv.id }); return 'unmatched'; }
  if (inv.billing_reason === 'subscription_create') {
    markPaid(root.id, { invoice: inv.id, subId: ref.subId, stripeCustomer: idOf(inv.customer), amountCents: inv.amount_paid });
    return 'first';
  }
  if (inv.billing_reason !== 'subscription_cycle' || !(inv.amount_paid > 0)) return 'ignored';
  if (!root.notes.subId) markPaid(root.id, { subId: ref.subId }); // el alta puede llegar después que la renovación
  return createRenewal(getOrder(root.id), inv) ? 'renewal' : 'duplicate';
}

const on = {
  'checkout.session.completed': (s) => { if (s.payment_status !== 'unpaid') paidSession(s); },
  'checkout.session.async_payment_succeeded': paidSession,
  'checkout.session.async_payment_failed': (s) => { setStatus(s.metadata?.order_id, 'failed', ['pending_confirm'], 'payment_failed'); },
  'checkout.session.expired': (s) => { setStatus(s.metadata?.order_id, 'failed', ['pending_confirm'], 'checkout_expired'); },
  'invoice.paid': invoicePaid,
  'invoice.payment_failed': (inv) => {
    const root = rootOf(subscriptionOf(inv));
    if (root && inv.billing_reason === 'subscription_cycle') notify(root.id, 'payment_failed', {}, inv.id);
  },
  'customer.subscription.updated': (s) => {
    const k = kvGet(`sub:${s.id}`); if (!k) return;
    kvSet(`sub:${s.id}`, { ...k, status: s.status, cancelAtPeriodEnd: !!(s.cancel_at_period_end || s.cancel_at) });
  },
  'customer.subscription.deleted': (s) => {
    const root = rootOf({ subId: s.id, orderId: s.metadata?.order_id }); if (!root) return;
    kvSet(`sub:${s.id}`, { rootId: root.id, ...kvGet(`sub:${s.id}`), status: 'canceled' });
    db().prepare("UPDATE customers SET status='canceled' WHERE id=?").run(root.customer_id);
    if (root.status !== 'refunded') notify(root.id, 'canceled');
    logEvent('subscription_canceled', root.id);
  },
  'refund.failed': (r) => {
    const { order_id: id, purpose } = r.metadata || {};
    if (purpose && getOrder(id)) refundFailed(id, purpose, r); else logEvent('alert', 'refund_failed', { refund: r.id }); // hecho a mano en Stripe
  },
};
const money = (o, type) => ({ type, pi: idOf(o.payment_intent), refunded: o.refunded === true, disputeStatus: o.object === 'dispute' ? o.status : undefined });
export const EVENTS = [...Object.keys(on), 'charge.refunded', 'charge.dispute.created', 'charge.dispute.closed'];

/** Un evento cuenta una sola vez: el registro y sus efectos van en la misma transacción. */
export function handleEvent(event) {
  return tx((d) => {
    if (!d.prepare("INSERT OR IGNORE INTO kv VALUES(?,'1',?)").run(`stripe_event:${event.id}`, now()).changes) return 'duplicate';
    const o = event.data.object;
    if (event.type.startsWith('charge.')) {
      if (EVENTS.includes(event.type) && idOf(o.payment_intent)) enqueue('stripe.money', money(o, event.type), { dedupeKey: `evt:${event.id}`, delaySec: -40 * 86400 });
    } else if (on[event.type]) on[event.type](o); else return 'ignored';
    return 'ok';
  });
}

/** Al volver de Stripe el aviso puede no haber llegado: se le pregunta directamente. */
export async function reconcileOrder(orderId) {
  const o = getOrder(orderId);
  if (o?.status !== 'pending_confirm' || !o.notes.sessionId || !switches().payments.keys) return;
  const s = await stripe('GET', `/v1/checkout/sessions/${o.notes.sessionId}`);
  if (s.status === 'complete' && s.payment_status !== 'unpaid') paidSession(s);
  else if (s.status === 'expired') setStatus(o.id, 'failed', ['pending_confirm'], 'checkout_expired');
}

/** Red de seguridad por si se pierden webhooks: cobros sin producir y renovaciones sin pedido. */
export async function reconcileStripe() {
  if (!switches().payments.keys) return { skipped: true };
  const open = db().prepare("SELECT id FROM orders WHERE status='pending_confirm' AND json_extract(notes,'$.sessionId') IS NOT NULL AND created_at<?").all(new Date(Date.now() - 10 * 60_000).toISOString());
  let renewals = 0; let failed = 0; let error = null;
  const each = async (fn) => { try { await fn(); } catch (e) { failed++; error ??= String(e.code || e.message).slice(0, 100); } }; // uno roto no deja sin revisar a los demás
  for (const r of open) await each(() => reconcileOrder(r.id));
  for (const r of db().prepare("SELECT key, value FROM kv WHERE key GLOB 'sub:*'").all()) {
    if (JSON.parse(r.value).status === 'canceled') continue;
    await each(async () => {
      const list = await stripe('GET', '/v1/invoices', { subscription: r.key.slice(4), status: 'paid', limit: 3 });
      for (const inv of list.data) if (invoicePaid(inv) === 'renewal') renewals++;
    });
  }
  if (failed) logEvent('alert', 'reconcile_failed', { failed, error });
  return { checked: open.length, renewals, ...(failed ? { failed, error } : {}) };
}
