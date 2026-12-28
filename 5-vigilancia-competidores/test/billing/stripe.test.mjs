import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { STRIPE_VERSION, billingOpen, closeDuplicateSubscription, formEncode } from '../../src/billing/stripe.mjs';
import { cancelCustomer, checkoutUrl, keepPlan } from '../../src/web/customers.mjs';
import { STRIPE_ENV, get, makeCtx, post, signedUp, tokenIn } from '../web/helpers.mjs';

const END = 1801000000;
/** Stripe de mentira con estado: suscripciones y sesiones. */
function fakeStripe() {
  const s = { subs: {}, sessions: {}, calls: [], keys: new Map(), down: false, n: 0 };
  s.fetch = async (url, { method, headers, body }) => {
    if (s.down) return Response.json({ error: { type: 'api_error' } }, { status: 500 });
    const path = new URL(url).pathname.replace('/v1', ''); const p = new URLSearchParams(body);
    s.calls.push({ method, path, p, headers });
    const key = headers['Idempotency-Key'];
    if (key && s.keys.has(key)) return Response.json(s.keys.get(key));
    let out; let m;
    if (path === '/checkout/sessions') { const id = `cs_test_${++s.n}aaaa`; out = s.sessions[id] = { id, status: 'open', url: `https://checkout.stripe.com/c/${id}`, client_reference_id: p.get('client_reference_id'), metadata: { app: p.get('metadata[app]'), customerId: p.get('metadata[customerId]') } }; }
    else if ((m = /^\/checkout\/sessions\/(\w+?)(\/expire)?$/.exec(path))) { out = s.sessions[m[1]]; if (m[2]) out.status = 'expired'; }
    else if ((m = /^\/subscriptions\/(\w+)$/.exec(path))) {
      out = s.subs[m[1]];
      if (method === 'DELETE') Object.assign(out, { status: 'canceled', ended_at: END - 5 });
      if (method === 'POST') out.cancel_at_period_end = p.get('cancel_at_period_end') === 'true';
    } else if (path === '/invoices') out = { data: (s.invoices || []).filter((i) => i.subscription === new URL(url).searchParams.get('subscription')) };
    else if (path === '/invoice_payments') out = { data: [{ payment: { type: 'payment_intent', payment_intent: `pi_${new URL(url).searchParams.get('invoice')}` } }] };
    else if (path === '/refunds') { const pi = p.get('payment_intent'); if ((s.refunds ??= []).includes(pi)) return Response.json({ error: { code: 'charge_already_refunded' } }, { status: 400 }); s.refunds.push(pi); out = { id: 're_1' }; }
    else if (path === '/billing_portal/configurations') out = { id: 'bpc_1' };
    else if (path === '/billing_portal/sessions') out = { url: 'https://billing.stripe.com/p/1' };
    if (key) s.keys.set(key, structuredClone(out));
    return out ? Response.json(out) : Response.json({ error: { code: 'resource_missing' } }, { status: 404 });
  };
  s.addSub = (id, customerId, over = {}) => (s.subs[id] = { id, object: 'subscription', status: 'active', customer: 'cus_stripe', metadata: { app: 'vigilancia-competidores', customerId }, items: { data: [{ current_period_end: END }] }, cancel_at_period_end: false, cancel_at: null, ...over });
  return s;
}
async function setup() {
  const s = fakeStripe();
  const ctx = await makeCtx({ env: STRIPE_ENV, fetch: s.fetch });
  const { customer, manage } = await signedUp(ctx);
  const load = () => ctx.store.get('customers', customer.id);
  const hook = (event, { at = ctx.now(), secret = 'whsec_x', tamper = '' } = {}) => {
    const raw = JSON.stringify(event); const t = Math.floor(at.getTime() / 1000);
    const v1 = createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex');
    return post(ctx, '/api/stripe/webhook', raw + tamper, { 'content-type': 'application/json', 'sec-fetch-site': '', 'stripe-signature': `t=${t},v1=${'0'.repeat(64)},v1=${v1}` });
  };
  return { s, ctx, customer, manage, load, hook };
}
const ev = (id, type, object) => ({ id, type, data: { object } });
const invoice = (sub, id = 'in_1') => ({ id, attempt_count: 1, parent: { subscription_details: { subscription: sub.id, metadata: sub.metadata } } });

test('codificación de formulario anidada', () => {
  assert.equal(decodeURIComponent(formEncode({ a: [{ b: 1 }], c: { d: true }, e: null }).toString()), 'a[0][b]=1&c[d]=true');
});

test('sin webhook o sin precio el cobro sigue cerrado', async () => {
  assert.equal(billingOpen(await makeCtx({ env: { ...STRIPE_ENV, STRIPE_WEBHOOK_SECRET: '' } })), false);
  assert.equal(billingOpen(await makeCtx({ env: { ...STRIPE_ENV, STRIPE_PRICE_BUNDLE: '' } }), 'bundle'), false);
});

test('pago: parámetros, versión fijada, y dos clics dan la misma sesión', async () => {
  const { s, ctx, customer } = await setup();
  const t = tokenIn(checkoutUrl(ctx, customer.id));
  const [a, b] = await Promise.all([post(ctx, '/checkout', { t }), post(ctx, '/checkout', { t })]);
  const c = await post(ctx, '/checkout', { t });
  assert.match(a.headers.get('location'), /^https:\/\/checkout\.stripe\.com/);
  assert.equal(a.headers.get('location'), b.headers.get('location'));
  assert.equal(a.headers.get('location'), c.headers.get('location'));
  assert.equal(Object.keys(s.sessions).length, 1);
  const { p, headers } = s.calls[0];
  assert.equal(headers['Stripe-Version'], STRIPE_VERSION);
  assert.ok(headers['Idempotency-Key']);
  assert.equal(p.get('mode'), 'subscription');
  assert.equal(p.get('line_items[0][price]'), 'price_std');
  assert.equal(p.get('subscription_data[metadata][customerId]'), customer.id);
  assert.match(p.get('success_url'), /session_id=\{CHECKOUT_SESSION_ID\}$/);
  assert.equal(p.has('payment_method_types'), false);
});

test('la vuelta del pago activa el plan aunque el webhook tarde', async () => {
  const { s, ctx, customer, load } = await setup();
  await post(ctx, '/checkout', { t: tokenIn(checkoutUrl(ctx, customer.id)) });
  const [session] = Object.values(s.sessions);
  s.addSub('sub_1', customer.id);
  Object.assign(session, { status: 'complete', subscription: 'sub_1' });
  const t = tokenIn((await import('../../src/web/customers.mjs')).manageUrl(ctx, customer.id));
  const res = await get(ctx, `/billing/success?t=${t}&session_id=${session.id}`);
  assert.match(await res.text(), /Your plan is on/);
  assert.equal((await load()).status, 'active');
  // con plan activo no se abre otro pago
  assert.match((await post(ctx, '/checkout', { t: tokenIn(checkoutUrl(ctx, customer.id)) })).headers.get('location'), /\/manage/);
});

test('webhook: firma sobre el cuerpo exacto y con margen de tiempo', async () => {
  const { s, ctx, customer, load, hook } = await setup();
  const sub = s.addSub('sub_1', customer.id);
  const e = ev('evt_1', 'customer.subscription.updated', sub);
  assert.equal((await hook(e, { secret: 'otro' })).status, 400);
  assert.equal((await hook(e, { tamper: ' ' })).status, 400);
  assert.equal((await hook(e, { at: new Date(ctx.now() - 6 * 60000) })).status, 400);
  assert.equal((await load()).status, 'trial');
  assert.equal((await hook(e)).status, 200);
  assert.equal((await load()).status, 'active');
  const before = s.calls.length;
  assert.deepEqual(await (await hook(e)).json(), { received: true, duplicate: true });
  assert.equal(s.calls.length, before);
});

test('eventos desordenados: manda el estado real de Stripe', async () => {
  const { s, customer, load, hook } = await setup();
  const old = structuredClone(s.addSub('sub_1', customer.id));
  Object.assign(s.subs.sub_1, { status: 'canceled', ended_at: END });
  await hook(ev('evt_2', 'customer.subscription.deleted', s.subs.sub_1));
  await hook(ev('evt_1', 'customer.subscription.updated', old));
  await hook(ev('evt_0', 'checkout.session.completed', { id: 'cs_x', subscription: 'sub_1', metadata: old.metadata }));
  assert.equal((await load()).status, 'cancelled');
});

test('si Stripe falla el evento no se da por hecho y el reintento lo aplica', async () => {
  const { s, customer, load, hook } = await setup();
  const e = ev('evt_1', 'invoice.paid', invoice(s.addSub('sub_1', customer.id)));
  s.down = true;
  assert.equal((await hook(e)).status, 500);
  s.down = false;
  assert.equal((await hook(e)).status, 200);
  assert.equal((await load()).status, 'active');
});

test('ignora lo de otros productos de la misma cuenta', async () => {
  const { s, customer, load, hook } = await setup();
  const sub = s.addSub('sub_9', customer.id, { metadata: { app: 'otro', customerId: customer.id } });
  const n = s.calls.length;
  assert.equal((await hook(ev('evt_9', 'customer.subscription.updated', sub))).status, 200);
  assert.equal(s.calls.length, n);
  assert.equal((await load()).status, 'trial');
});

test('pago fallido: avisa una vez y se recupera al cobrar', async () => {
  const { s, ctx, customer, load, hook } = await setup();
  const sub = s.addSub('sub_1', customer.id);
  await hook(ev('e1', 'invoice.paid', invoice(sub)));
  sub.status = 'past_due';
  await hook(ev('e2', 'invoice.payment_failed', invoice(sub, 'in_2')));
  assert.equal((await load()).status, 'past_due');
  assert.equal(ctx.calls.email.at(-1).key, 'payfail:in_2');
  sub.status = 'active';
  const n = ctx.calls.email.length;
  await hook(ev('e3', 'invoice.payment_failed', invoice(sub, 'in_2'))); // llega tarde, ya cobrado
  assert.equal(ctx.calls.email.length, n);
  assert.equal((await load()).status, 'active');
});

test('cancelar: sigue activo hasta el fin del periodo, se puede deshacer y acaba cancelado', async () => {
  const { s, ctx, customer, load, hook } = await setup();
  const sub = s.addSub('sub_1', customer.id);
  await hook(ev('e1', 'customer.subscription.updated', sub));
  const r = await cancelCustomer(ctx, customer.id, 'x');
  assert.deepEqual(r, { status: 'ends_at_period', endsAt: new Date(END * 1000).toISOString() });
  let c = await load();
  assert.equal(c.status, 'active');
  assert.equal(c.accessEndsAt, r.endsAt);
  assert.equal(c.cancelledAt, null);
  await keepPlan(ctx, customer.id);
  assert.equal((await load()).cancelAtPeriodEnd, false);
  await cancelCustomer(ctx, customer.id);
  assert.equal(sub.cancel_at_period_end, true); // la segunda baja no se confunde con la primera
  Object.assign(sub, { status: 'canceled', ended_at: END });
  await hook(ev('e2', 'customer.subscription.deleted', sub));
  c = await load();
  assert.equal(c.status, 'cancelled');
  assert.equal(c.cancelledAt, new Date(END * 1000).toISOString());
});

test('una fecha de baja puesta por el portal (cancel_at) también se muestra', async () => {
  const { s, customer, load, hook } = await setup();
  await hook(ev('e1', 'customer.subscription.updated', s.addSub('sub_1', customer.id, { cancel_at: END })));
  assert.equal((await load()).cancelAtPeriodEnd, true);
});

test('cancelar con pago pendiente termina en el acto', async () => {
  const { s, ctx, customer, load, hook } = await setup();
  await hook(ev('e1', 'customer.subscription.updated', s.addSub('sub_1', customer.id, { status: 'past_due' })));
  assert.equal((await cancelCustomer(ctx, customer.id)).status, 'cancelled');
  assert.equal(s.calls.at(-1).method, 'DELETE');
  assert.equal((await load()).status, 'cancelled');
});

test('volver tras cancelar: la suscripción nueva sustituye a la vieja y la vieja ya no manda', async () => {
  const { s, customer, load, hook } = await setup();
  const old = s.addSub('sub_1', customer.id, { status: 'canceled', ended_at: END });
  await hook(ev('e1', 'customer.subscription.deleted', old));
  await hook(ev('e2', 'customer.subscription.updated', s.addSub('sub_2', customer.id)));
  await hook(ev('e3', 'customer.subscription.updated', old));
  const c = await load();
  assert.equal(c.status, 'active');
  assert.equal(c.stripeSubscriptionId, 'sub_2');
  assert.equal(c.cancelledAt, null);
});

test('portal de Stripe: se configura una sola vez', async () => {
  const { s, ctx, customer, manage, hook } = await setup();
  await hook(ev('e1', 'customer.subscription.updated', s.addSub('sub_1', customer.id)));
  const go = () => post(ctx, '/manage', { t: manage.searchParams.get('t'), action: 'portal' });
  assert.equal((await go()).headers.get('location'), 'https://billing.stripe.com/p/1');
  await go();
  assert.equal(s.calls.filter((c) => c.path.endsWith('configurations')).length, 1);
});

const paid = (ctx, id, subscription, daysAgo) => ({ id, subscription, amount_paid: 19900, status_transitions: { paid_at: Math.floor(ctx.now().getTime() / 1000) - daysAgo * 86400 } });

test('devolución: dentro de plazo devuelve y termina el plan, una sola vez', async () => {
  const { s, ctx, customer, manage, load, hook } = await setup();
  const sub = s.addSub('sub_1', customer.id);
  await hook(ev('evt_1', 'customer.subscription.updated', sub));
  s.invoices = [paid(ctx, 'in_old', 'sub_1', 33), paid(ctx, 'in_new', 'sub_1', 3)];
  const t = tokenIn(manage);
  const [a] = await Promise.all([post(ctx, '/manage', { t, action: 'refund' }), post(ctx, '/manage', { t, action: 'refund' })]);
  assert.match(a.headers.get('location'), /done=refunded/);
  assert.deepEqual(s.refunds, ['pi_in_new']);
  assert.equal(s.subs.sub_1.status, 'canceled');
  assert.equal((await load()).status, 'cancelled');
  assert.equal((await post(ctx, '/manage', { t, action: 'refund' })).status, 409);
});

test('devolución: fuera de plazo no toca nada', async () => {
  const { s, ctx, customer, manage, load, hook } = await setup();
  await hook(ev('evt_1', 'customer.subscription.updated', s.addSub('sub_1', customer.id)));
  s.invoices = [paid(ctx, 'in_1', 'sub_1', 8)];
  assert.equal((await post(ctx, '/manage', { t: tokenIn(manage), action: 'refund' })).status, 409);
  assert.equal(s.refunds, undefined);
  assert.equal((await load()).status, 'active');
});

test('suscripción doble: se cierra y se devuelve la que sobra', async () => {
  const { s, ctx, customer, load, hook } = await setup();
  await hook(ev('evt_1', 'customer.subscription.updated', s.addSub('sub_1', customer.id)));
  await hook(ev('evt_2', 'customer.subscription.updated', s.addSub('sub_2', customer.id)));
  s.invoices = [paid(ctx, 'in_2', 'sub_2', 0)];
  await closeDuplicateSubscription(ctx, customer.id, 'sub_1'); // la buena no se toca
  assert.equal(s.subs.sub_1.status, 'active');
  await closeDuplicateSubscription(ctx, customer.id, 'sub_2');
  assert.deepEqual(s.refunds, ['pi_in_2']);
  assert.equal(s.subs.sub_2.status, 'canceled');
  assert.equal((await load()).stripeSubscriptionId, 'sub_1');
});
