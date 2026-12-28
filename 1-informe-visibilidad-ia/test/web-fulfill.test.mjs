import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx, seedBusinesses } from './helpers.mjs';
import { all, get, insert, newToken } from '../src/db.mjs';
import { runDueJobs } from '../src/ops/jobs.mjs';
import { handleStripeEvent, fulfillOrder, renewMonthly, refundOrder, cancelSubscription, createCheckout, jobHandlers, reconcileOrders, ensureBusiness, APP } from '../src/web/fulfill.mjs';

let n = 0;
const ev = (type, object, created = 1000) => ({ id: `evt_${++n}`, type, created, data: { object } });
const session = (o = {}) => ({
  id: 'cs_1', payment_status: 'paid', amount_total: 14900, customer: 'cus_1', payment_intent: 'pi_1', customer_details: { email: 'Buyer@Harborimplant.example', name: 'B' }, ...o,
  metadata: { app: APP, plan: 'report', name: 'Harbor Implant Center', city: 'Tampa', state: 'FL', website: 'https://harborimplant.example/', vertical: 'dental implants', ...o.metadata },
});
const monthly = (o = {}) => session({ id: 'cs_m', amount_total: 39900, customer: 'cus_1', payment_intent: null, subscription: 'sub_1', invoice: 'in_1', ...o, metadata: { plan: 'monthly', ...o.metadata } });
const renewal = (id = 'in_2', o = {}) => ({ id, billing_reason: 'subscription_cycle', amount_paid: 39900, parent: { subscription_details: { subscription: 'sub_1', metadata: { app: APP } } }, lines: { data: [{ period: { start: 1, end: 2 } }] }, ...o });

function setup({ stripe, deps, treg } = {}) {
  const t = makeCtx({ treg });
  const { ctx } = t;
  const ids = seedBusinesses(ctx);
  const mails = [], count = {};
  const hit = (k) => { count[k] = (count[k] || 0) + 1; };
  const at = () => ctx.now().toISOString();
  ctx.deps = {
    ensureListings: async (_c, p) => { hit('ensureListings'); count.market = p; return 9; },
    createStudy: (_c, p) => { hit('createStudy'); count.study = p; return insert(ctx.db, 'studies', { kind: p.kind, vertical: p.vertical, city: p.city, state: p.state, business_id: p.businessId, customer: p.customer, params_json: '{}', status: 'pending', created_at: at() }); },
    runStudy: async () => { hit('runStudy'); return { status: 'complete', done: 200, failed: 0, missing: 0, reportable: true }; },
    buildReport: async (_c, p) => { hit('buildReport'); return get(ctx.db, 'SELECT * FROM reports WHERE id=?', insert(ctx.db, 'reports', { token: newToken(), kind: p.kind, business_id: p.businessId, study_id: p.studyId, customer_id: p.customerId, data_json: '{}', created_at: at() })); },
    proposeFixes: async (_c, reportId) => { hit('proposeFixes'); insert(ctx.db, 'fixes', { report_id: reportId, kind: 'faq', title: 'x', content_json: '{}', created_at: at() }); },
    sendCustomerMail: async (_c, customerId, template, data) => { mails.push({ customerId, template, data }); },
    ...deps,
  };
  const calls = [];
  ctx.stripe.request = async (method, path, params, opts) => {
    calls.push({ method, path, params, key: opts?.idempotencyKey });
    const r = await stripe?.(method, path, params);
    if (r !== undefined) return r;
    if (path === '/v1/checkout/sessions') return { id: 'cs_new', url: 'https://checkout.stripe.com/x' };
    if (path === '/v1/invoice_payments') return { data: params.invoice ? [{ invoice: params.invoice, payment: { payment_intent: `pi_${params.invoice}` } }] : [] };
    return { id: 'obj', status: 'succeeded' };
  };
  const work = async (rounds = 1) => { for (let i = 0; i < rounds; i++) { while (await runDueJobs(ctx, jobHandlers)); if (i < rounds - 1) t.advance(2); } };
  const order = (id = 1) => get(ctx.db, 'SELECT * FROM orders WHERE id=?', id);
  const customer = (id = 1) => get(ctx.db, 'SELECT * FROM customers WHERE id=?', id);
  return { ...t, ctx, ids, mails, count, calls, work, order, customer, refunds: () => calls.filter((c) => c.path === '/v1/refunds'), names: () => mails.map((m) => m.template) };
}
const send = (s, e) => handleStripeEvent(s.ctx, e);

test('pago → informe entregado, con 10 repeticiones y el negocio reconocido sin gastar', async () => {
  const s = setup();
  assert.equal(await send(s, ev('checkout.session.completed', session())), 'processed');
  assert.equal(s.count.createStudy, undefined); // nada lento dentro del webhook
  await s.work();
  assert.equal(s.order().status, 'fulfilled');
  assert.equal(s.count.study.reps, 10);
  assert.equal(s.count.study.businessId, s.ids[0]);
  assert.equal(s.customer().email, 'buyer@harborimplant.example');
  assert.equal(s.calls.length, 0);
  assert.deepEqual(s.names(), ['order_received', 'report_ready']);
});

test('webhooks repetidos: mismo evento, y otro evento de la misma sesión', async () => {
  const s = setup(), e = ev('checkout.session.completed', session());
  assert.equal(await send(s, e), 'processed');
  assert.equal(await send(s, e), 'duplicate');
  assert.equal(await send(s, ev('checkout.session.async_payment_succeeded', session())), 'ignored');
  assert.deepEqual((await Promise.all([send(s, { ...e, id: 'evt_x' }), send(s, { ...e, id: 'evt_x' })])).sort(), ['duplicate', 'ignored']);
  await s.work();
  assert.equal(all(s.ctx.db, 'SELECT * FROM orders').length, 1);
  assert.equal(all(s.ctx.db, 'SELECT * FROM customers').length, 1);
  assert.equal(s.count.runStudy, 1);
});

test('sesión sin pagar no entrega nada; el pago tardío sí', async () => {
  const s = setup();
  assert.equal(await send(s, ev('checkout.session.completed', session({ payment_status: 'unpaid' }))), 'ignored');
  await s.work();
  assert.equal(s.order(), undefined);
  await send(s, ev('checkout.session.async_payment_succeeded', session()));
  await s.work();
  assert.equal(s.order().status, 'fulfilled');
});

test('eventos de otros productos de la misma cuenta se ignoran', async () => {
  const s = setup();
  assert.equal(await send(s, ev('checkout.session.completed', session({ metadata: { app: 'otro' } }))), 'ignored');
  assert.equal(await send(s, ev('invoice.paid', renewal('in_9', { parent: { subscription_details: { subscription: 'sub_z', metadata: {} } } }))), 'ignored');
  assert.equal(await send(s, ev('charge.refunded', { payment_intent: 'pi_z', refunded: true, metadata: {} })), 'ignored');
  assert.equal(all(s.ctx.db, 'SELECT * FROM orders').length, 0);
});

test('si falla a mitad del evento, no queda marcado y se puede repetir', async () => {
  const s = setup(), e = ev('checkout.session.completed', session());
  s.ctx.db.exec("CREATE TRIGGER boom BEFORE INSERT ON jobs BEGIN SELECT RAISE(ABORT,'boom'); END");
  await assert.rejects(send(s, e));
  assert.equal(get(s.ctx.db, 'SELECT COUNT(*) AS n FROM webhook_events').n, 0);
  assert.equal(s.order(), undefined);
  s.ctx.db.exec('DROP TRIGGER boom');
  assert.equal(await send(s, e), 'processed');
});

for (const at of ['runStudy', 'buildReport', 'proposeFixes']) {
  test(`corte en ${at}: el reintento sigue donde estaba`, async () => {
    const s = setup();
    const real = s.ctx.deps[at];
    let broken = true;
    s.ctx.deps[at] = async (...a) => { if (broken) { broken = false; throw new Error('corte'); } return real(...a); };
    await send(s, ev('checkout.session.completed', session()));
    await s.work();
    assert.equal(s.order().status, 'working');
    await s.work(2);
    assert.equal(s.order().status, 'fulfilled');
    assert.equal(s.count.createStudy, 1);
    assert.equal(s.count.buildReport, 1);
    assert.equal(all(s.ctx.db, 'SELECT * FROM fixes').length, 1);
    assert.deepEqual(s.names(), ['order_received', 'report_ready']);
  });
}

test('fallo permanente: se devuelve solo, una vez, y se avisa', async () => {
  const s = setup({ deps: { runStudy: async () => ({ status: 'partial', done: 3, reportable: false, stopped: 'auth' }) } });
  await send(s, ev('checkout.session.completed', session()));
  await s.work(8);
  assert.equal(s.order().status, 'refunded');
  assert.equal(s.refunds().length, 1);
  assert.equal(s.refunds()[0].params.payment_intent, 'pi_1');
  assert.deepEqual(s.names(), ['order_received', 'order_failed_refunded']);
  assert.equal((await fulfillOrder(s.ctx, 1)).status, 'refunded');
});

test('la devolución automática insiste si Stripe está caído y sobrevive a agotar los reintentos', async () => {
  let down = true;
  const s = setup({ stripe: (_m, p) => { if (p === '/v1/refunds' && down) throw Object.assign(new Error('x'), { code: 'network', retryable: true }); }, deps: { runStudy: async () => { throw new Error('no'); } } });
  await send(s, ev('checkout.session.completed', session()));
  await s.work(30);
  assert.equal(s.order().status, 'refunding');
  assert.ok(!s.names().includes('order_failed_refunded'));
  down = false;
  assert.equal(reconcileOrders(s.ctx), 1);
  await s.work();
  assert.equal(s.order().status, 'refunded');
  assert.equal(new Set(s.refunds().map((r) => r.key)).size, 1);
  assert.equal(s.names().filter((x) => x === 'order_failed_refunded').length, 1);
});

test('devolución pedida mientras se trabaja: se para y no se entrega', async () => {
  const s = setup();
  const real = s.ctx.deps.runStudy;
  s.ctx.deps.runStudy = async (...a) => { await refundOrder(s.ctx, 1, 'customer_request'); return real(...a); };
  await send(s, ev('checkout.session.completed', session()));
  await s.work();
  assert.equal(s.order().status, 'refunded');
  assert.equal(s.count.buildReport, undefined);
  assert.ok(!s.names().includes('report_ready'));
});

test('devolución: 14 días, una sola vez, y el aviso de Stripe no la duplica', async () => {
  const s = setup();
  await send(s, ev('checkout.session.completed', session()));
  await s.work();
  assert.deepEqual(await refundOrder(s.ctx, 1), { ok: true, status: 'refunded' });
  assert.deepEqual(await refundOrder(s.ctx, 1), { ok: true, status: 'refunded' });
  await send(s, ev('charge.refunded', { payment_intent: 'pi_1', refunded: true, metadata: { app: APP } }));
  await s.work();
  assert.equal(s.refunds().length, 1);
  assert.equal(s.names().filter((x) => x === 'refund_done').length, 1);
  await send(s, ev('checkout.session.completed', session({ id: 'cs_2', payment_intent: 'pi_2' })));
  s.advance(24 * 14 + 1);
  assert.deepEqual(await refundOrder(s.ctx, 2), { ok: false, reason: 'window_closed' });
  assert.deepEqual(await refundOrder(s.ctx, 99), { ok: false, reason: 'not_found' });
});

test('devolución o disputa que llegan antes que el pago', async () => {
  const s = setup();
  await send(s, ev('charge.refunded', { payment_intent: 'pi_1', refunded: true, metadata: { app: APP } }));
  await send(s, ev('checkout.session.completed', session()));
  await s.work();
  assert.equal(s.order().status, 'refunded');
  assert.equal(s.count.runStudy, undefined);
});

test('devolución parcial no corta la entrega', async () => {
  const s = setup();
  await send(s, ev('checkout.session.completed', session()));
  await send(s, ev('charge.refunded', { payment_intent: 'pi_1', refunded: false, amount_refunded: 5000 }));
  await s.work();
  assert.equal(s.order().status, 'fulfilled');
});

test('plan: primera factura no duplica el pedido y cada renovación entrega una vez', async () => {
  const s = setup();
  assert.equal(await send(s, ev('invoice.paid', renewal('in_1', { billing_reason: 'subscription_create' }))), 'ignored');
  await send(s, ev('checkout.session.completed', monthly()));
  await s.work();
  await send(s, ev('invoice.paid', renewal()));
  await send(s, ev('invoice.paid', renewal()));
  await s.work();
  await renewMonthly(s.ctx, 1);
  assert.deepEqual(all(s.ctx.db, 'SELECT status FROM orders').map((o) => o.status), ['fulfilled', 'fulfilled']);
  assert.equal(s.count.runStudy, 2);
  assert.equal(s.count.study.kind, 'monthly');
});

test('renovación antes de conocer la suscripción: se pide a Stripe que repita', async () => {
  const s = setup(), e = ev('invoice.paid', renewal());
  await assert.rejects(send(s, e), { name: 'RetryLater' });
  await send(s, ev('checkout.session.completed', monthly()));
  assert.equal(await send(s, e), 'processed');
});

test('suscripción: eventos viejos no pisan a los nuevos y lo cancelado no revive', async () => {
  const s = setup();
  const sub = (o) => ({ id: 'sub_1', status: 'active', metadata: { app: APP }, ...o });
  await send(s, ev('customer.subscription.updated', sub({ cancel_at_period_end: true }), 50)); // antes que el checkout
  await send(s, ev('checkout.session.completed', monthly()));
  assert.equal(s.customer().status, 'canceling');
  await send(s, ev('customer.subscription.updated', sub(), 40));
  assert.equal(s.customer().status, 'canceling');
  await send(s, ev('customer.subscription.updated', sub(), 60));
  assert.equal(s.customer().status, 'active');
  await send(s, ev('customer.subscription.deleted', sub({ status: 'canceled' }), 70));
  await send(s, ev('customer.subscription.updated', sub(), 80));
  assert.equal(s.customer().status, 'canceled');
});

test('cobro fallido avisa una vez; si la factura ya se pagó, el aviso viejo no cuenta', async () => {
  const s = setup();
  await send(s, ev('checkout.session.completed', monthly()));
  await send(s, ev('invoice.payment_failed', renewal()));
  await send(s, ev('invoice.payment_failed', renewal()));
  assert.equal(s.customer().status, 'past_due');
  await send(s, ev('invoice.paid', renewal()));
  assert.equal(s.customer().status, 'active');
  assert.equal(await send(s, ev('invoice.payment_failed', renewal())), 'ignored');
  assert.equal(s.customer().status, 'active');
  await s.work();
  assert.equal(s.names().filter((x) => x === 'payment_failed').length, 1);
});

test('el informe se descuenta una vez del primer mes y se reutiliza', async () => {
  const s = setup();
  await send(s, ev('checkout.session.completed', session()));
  await s.work();
  await createCheckout(s.ctx, { plan: 'monthly', customerId: 1 });
  const p = s.calls.find((c) => c.path === '/v1/checkout/sessions').params;
  const coupon = s.calls.find((c) => c.path === '/v1/coupons').params;
  assert.deepEqual([coupon.amount_off, coupon.duration, coupon.max_redemptions], [14900, 'once', 1]);
  assert.equal(p.discounts[0].coupon, coupon.id);
  assert.equal(p.customer, 'cus_1');
  await send(s, ev('checkout.session.completed', monthly({ amount_total: 25000, metadata: { ...p.metadata } })));
  await s.work();
  assert.equal(all(s.ctx.db, 'SELECT * FROM customers').length, 1);
  assert.equal(s.customer().plan, 'monthly');
  assert.equal(s.count.runStudy, 1);
  assert.equal(s.order(2).report_id, s.order(1).report_id);
  // Devolver solo el informe sería cobrar el descuento dos veces.
  assert.deepEqual(await refundOrder(s.ctx, 1), { ok: false, reason: 'credited_to_plan' });
  await assert.rejects(createCheckout(s.ctx, { plan: 'monthly', customerId: 1 }), { code: 'already_subscribed' });
  // Tras devolver el plan: se cancela, se devuelve su factura y ya se puede devolver el informe.
  assert.equal((await refundOrder(s.ctx, 2)).ok, true);
  assert.ok(s.calls.some((c) => c.method === 'DELETE' && c.path === '/v1/subscriptions/sub_1'));
  assert.equal(s.refunds().at(-1).params.payment_intent, 'pi_in_1');
  assert.equal(s.customer().status, 'canceled');
  assert.equal((await refundOrder(s.ctx, 1)).ok, true);
  await createCheckout(s.ctx, { plan: 'monthly', customerId: 1 });
  assert.equal(s.calls.filter((c) => c.path === '/v1/checkout/sessions').at(-1).params.discounts, undefined);
});

test('segunda suscripción por error: se devuelve y cancela sin tocar la primera', async () => {
  const s = setup();
  await send(s, ev('checkout.session.completed', monthly()));
  await send(s, ev('checkout.session.completed', monthly({ id: 'cs_m2', subscription: 'sub_2', invoice: 'in_b', metadata: { customer_id: '1' } })));
  await s.work();
  assert.equal(s.order(2).status, 'refunded');
  assert.equal(s.customer().stripe_subscription_id, 'sub_1');
  assert.equal(s.customer().status, 'active');
  assert.ok(s.calls.some((c) => c.path === '/v1/subscriptions/sub_2'));
  assert.ok(!s.calls.some((c) => c.path === '/v1/subscriptions/sub_1'));
});

test('disputa de un cobro mensual: se corta el servicio y no se devuelve además', async () => {
  const s = setup({ stripe: (_m, p, a) => (p === '/v1/invoice_payments' && a.payment ? { data: [{ invoice: 'in_1' }] } : undefined) });
  await send(s, ev('checkout.session.completed', monthly()));
  await s.work();
  await send(s, ev('charge.dispute.created', { id: 'dp_1', payment_intent: 'pi_9', reason: 'fraudulent', amount: 39900 }));
  await s.work();
  assert.equal(s.order().status, 'disputed');
  assert.equal(s.customer().status, 'disputed');
  assert.ok(s.calls.some((c) => c.method === 'DELETE' && c.path === '/v1/subscriptions/sub_1'));
  assert.deepEqual(await refundOrder(s.ctx, 1), { ok: false, reason: 'disputed' });
  assert.equal(s.refunds().length, 0);
});

test('cancelar termina al final del periodo', async () => {
  const s = setup({ stripe: (_m, p) => (p.startsWith('/v1/subscriptions/') ? { items: { data: [{ current_period_end: 1800000000 }] } } : undefined) });
  await send(s, ev('checkout.session.completed', monthly()));
  assert.deepEqual(await cancelSubscription(s.ctx, 1), { ok: true, status: 'canceling', endsAt: '2027-01-15T08:00:00.000Z' });
  assert.equal(s.calls.at(-1).params.cancel_at_period_end, true);
  await send(s, ev('customer.subscription.deleted', { id: 'sub_1', status: 'canceled', metadata: { app: APP } }));
  assert.deepEqual(await cancelSubscription(s.ctx, 1), { ok: false, reason: 'no_subscription' });
});

test('negocio desconocido: ficha por dominio, y lo escrito si Google no responde', async () => {
  const place = { place_id: 'g1', name: 'Marrow Lane Implants LLC', website: 'https://www.marrowlane.example/tampa', region: 'Florida', rating: 4.4, review_count: 12 };
  const s = setup({ treg: { 'treg.google.serp.maps': () => ({ places: [{ place_id: 'z', name: 'Otro', region: 'FL', website: 'https://otro.example' }, place] }) } });
  const d = { name: 'Marrow Lane', city: 'Tampa', state: 'FL', website: 'https://marrowlane.example/', vertical: 'dental implants' };
  const b = await ensureBusiness(s.ctx, d, { customer: 'cust_1' });
  assert.equal(b.place_id, 'g1');
  assert.equal((await ensureBusiness(s.ctx, d, { customer: 'cust_1' })).id, b.id);
  const typed = { ...d, name: 'Tidewhistle', website: 'https://tidewhistle.example/' };
  assert.equal(await ensureBusiness(s.ctx, typed, { customer: 'check', typedOk: false }), null);
  assert.equal((await ensureBusiness(s.ctx, typed, { customer: 'cust_1' })).place_id, null);
});

test('la renovación mide el servicio contratado y todo pedido busca competidores antes', async () => {
  const s = setup();
  await send(s, ev('checkout.session.completed', monthly({ metadata: { vertical: 'Porcelain  Veneers' } })));
  await s.work();
  assert.equal(s.count.study.vertical, 'porcelain veneers');
  s.count.study = null;
  await send(s, ev('invoice.paid', renewal()));
  await s.work();
  assert.equal(s.count.study.vertical, 'porcelain veneers');
  assert.equal(s.count.ensureListings, 2);
  assert.deepEqual([s.count.market.city, s.count.market.vertical, s.count.market.customer], ['Tampa', 'porcelain veneers', 'cust_1']);
});

test('una suscripción duplicada no se queda con el descuento del informe', async () => {
  const s = setup();
  await send(s, ev('checkout.session.completed', session()));
  await s.work();
  await send(s, ev('checkout.session.completed', monthly({ metadata: { customer_id: '1', credit_order: '1' } })));
  await send(s, ev('checkout.session.completed', monthly({ id: 'cs_m2', subscription: 'sub_2', invoice: 'in_b', metadata: { customer_id: '1', credit_order: '1' } })));
  await s.work();
  assert.equal(s.order(3).status, 'refunded');
  assert.equal(JSON.parse(s.order(1).details_json).creditUsedBy, 2);
  assert.deepEqual(await refundOrder(s.ctx, 1), { ok: false, reason: 'credited_to_plan' });
});

test('cancelar con un pago fallido termina ya y anula la factura abierta; si falla, lo acaba un trabajo', async () => {
  let down = true;
  const s = setup({ stripe: (m, p) => {
    if (m === 'GET' && p === '/v1/invoices') return { data: [{ id: 'in_2' }] };
    if (p === '/v1/invoices/in_2/void' && down) throw Object.assign(new Error('x'), { code: 'network', retryable: true });
  } });
  await send(s, ev('checkout.session.completed', monthly()));
  await send(s, ev('invoice.payment_failed', renewal()));
  assert.deepEqual(await cancelSubscription(s.ctx, 1), { ok: true, status: 'canceled', endsAt: null });
  assert.equal(s.customer().status, 'canceled');
  assert.ok(s.calls.some((c) => c.method === 'DELETE' && c.path === '/v1/subscriptions/sub_1'));
  assert.ok(!s.calls.some((c) => c.params?.cancel_at_period_end));
  assert.deepEqual(s.calls.find((c) => c.path === '/v1/invoices').params, { subscription: 'sub_1', status: 'open', limit: 100 });
  down = false;
  const before = s.calls.length;
  await s.work();
  assert.ok(s.calls.slice(before).some((c) => c.path === '/v1/invoices/in_2/void'));
});

test('la web escrita no entra en una ficha de Google sin web', async () => {
  const s = setup({ treg: { 'treg.google.serp.maps': () => ({ places: [{ place_id: 'g1', name: 'Bayou Implant Dentistry', region: 'Florida', review_count: 400 }] }) } });
  const d = { name: 'Bayou Implant Dentistry', city: 'Tampa', state: 'FL', website: 'https://evil.example/', vertical: 'dental implants' };
  const b = await ensureBusiness(s.ctx, d, { customer: 'check', typedOk: false });
  assert.deepEqual([b.place_id, b.website, b.domain], ['g1', null, null]);
  let got;
  const real = s.ctx.deps.buildReport;
  s.ctx.deps.buildReport = (c, p) => { got = p.website; return real(c, p); };
  await send(s, ev('checkout.session.completed', session({ metadata: { ...d } })));
  await s.work();
  assert.equal(got, 'https://evil.example/');
  assert.equal(get(s.ctx.db, 'SELECT website FROM businesses WHERE id=?', b.id).website, null);
});

test('sin saldo el pedido espera sin gastar intentos; a los tres días se devuelve', async () => {
  const s = setup({ deps: { runStudy: async () => ({ status: 'partial', done: 3, failed: 0, missing: 197, reportable: false, stopped: 'budget' }) } });
  await send(s, ev('checkout.session.completed', session()));
  for (let i = 0; i < 2; i++) { await s.work(); s.advance(24); }
  assert.equal(s.order().status, 'working');
  assert.equal(s.refunds().length, 0);
  for (let i = 0; i < 3; i++) { await s.work(); s.advance(24); }
  assert.equal(s.refunds().length, 1);
  assert.equal(s.order().status, 'refunded');
});
