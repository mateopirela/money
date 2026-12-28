import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { MemoryStore } from '../src/core/store.mjs';
import { sign } from '../src/core/util.mjs';
import * as c from '../src/commerce/index.mjs';
import { STRIPE_VERSION } from '../src/commerce/stripe.mjs';

const DAY = 864e5;
const env = {
  SITE_URL: 'https://x.test', LSE_SECRET: 's'.repeat(40), STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_WEBHOOK_SECRET: 'whsec_x',
  RESEND_API_KEY: 're_x', MAIL_FROM: 'List <list@x.test>', POSTAL_ADDRESS: '1 Main St',
};
const item = (i) => ({ company: `Acme ${i}`, slug: `acme${i}`, ats: 'greenhouse', site: null, role: 'Support Agent', url: 'https://jobs.test/1', score: i, why: 'Two roles open.', tools: ['Zendesk'], reasons: [], publishedAt: '2026-12-21' });
const issue = (week) => ({ niche: 'support', week, publishedAt: '2026-12-21T09:00:00Z', items: Array.from({ length: 8 }, (_, i) => item(i)), stats: {} });

// Stripe y Resend de mentira, con estado. `fail` = funciones que pueden romper una petición.
function world() {
  const w = { t: Date.parse('2026-12-23T10:00:00Z'), sessions: {}, subs: {}, refunds: [], mails: [], calls: [], logs: [], fail: [], keys: new Map(), n: 0 };
  const res = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const err = (status, code) => res(status, { error: { code } });
  w.ctx = {
    env: { ...env }, store: new MemoryStore(), now: () => new Date(w.t), log: (...a) => w.logs.push(a.join(' ')), sleep: async () => {},
    volume: async () => ({ weeks: 4, avg: 30 }),
    fetch: async (url, o) => {
      const u = new URL(url), path = u.pathname.replace(/^\/(v1\/)?/, ''), p = new URLSearchParams(o.body);
      const call = { method: o.method, path, headers: o.headers, body: o.body, p };
      w.calls.push(call);
      for (const f of w.fail) { const r = await f(call); if (r === 'net') throw new TypeError('fetch failed'); if (r) return err(...r); }
      const key = o.headers['idempotency-key'];
      if (key && w.keys.has(key)) return res(200, w.keys.get(key));
      const done = (body) => { if (key) w.keys.set(key, body); return res(200, body); };
      if (u.host === 'api.resend.com') { w.mails.push(JSON.parse(o.body)); return done({ id: 'm' }); }
      let m;
      if (o.method === 'POST' && path === 'checkout/sessions') {
        const id = `cs_${++w.n}`;
        const metadata = Object.fromEntries([...p].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
        w.sessions[id] = { id, status: 'open', payment_status: 'unpaid', metadata, url: `https://pay.test/${id}`, created: w.t / 1000 };
        return done(w.sessions[id]);
      }
      if ((m = path.match(/^checkout\/sessions\/(\w+)(\/expire)?$/))) { const s = w.sessions[m[1]]; if (m[2]) s.status = 'expired'; return res(200, s); }
      if ((m = path.match(/^subscriptions\/(\w+)$/))) {
        const s = w.subs[m[1]];
        if (o.method === 'DELETE') { if (s.status === 'canceled') return err(404, 'resource_missing'); s.status = 'canceled'; }
        return res(200, s);
      }
      if (path === 'invoice_payments' && u.searchParams.get('payment[payment_intent]')) {
        assert.equal(u.searchParams.get('payment[type]'), 'payment_intent');
        const pi = u.searchParams.get('payment[payment_intent]');
        return res(200, { data: pi === 'pi_none' ? [] : [{ invoice: pi.replace('pi_', 'in_') }] });
      }
      if ((m = path.match(/^invoices\/in_(\w+)$/))) return res(200, invoice(`sub_${m[1]}`));
      if (path === 'invoice_payments') return res(200, { data: [{ payment: { type: 'payment_intent', payment_intent: u.searchParams.get('invoice').replace('in_', 'pi_') } }] });
      if (path === 'refunds') {
        const pi = p.get('payment_intent');
        if (w.refunds.includes(pi)) return err(400, 'charge_already_refunded');
        w.refunds.push(pi); return done({ id: 're', status: 'succeeded' });
      }
      return err(404, 'nope');
    },
  };
  w.pay = (url, email = 'buyer@agency.test') => {
    const s = w.sessions[url.split('/').at(-1)], id = `sub_${s.id}`;
    Object.assign(s, { status: 'complete', payment_status: 'paid', subscription: id, invoice: `in_${s.id}`, customer: `cus_${s.id}`, customer_details: { email } });
    w.subs[id] = { id, status: 'active', start_date: w.t / 1000 };
    return s;
  };
  w.event = (type, object, id = `evt_${++w.n}`) => {
    const raw = JSON.stringify({ id, type, data: { object } });
    return c.handleStripeWebhook(w.ctx, raw, header(raw, w.t));
  };
  w.buy = async (email) => {
    const r = await c.startCheckout(w.ctx, { niche: 'support', termsAccepted: true, source: 'google' });
    assert.ok(r.url, JSON.stringify(r));
    const s = w.pay(r.url, email);
    assert.equal((await w.event('checkout.session.completed', s)).status, 200);
    return s.subscription;
  };
  w.checkout = () => c.startCheckout(w.ctx, { niche: 'support', termsAccepted: true });
  w.sub = (id) => w.ctx.store.get('subs', id);
  w.seats = async () => (await w.ctx.store.list('seats')).map((r) => r.data);
  return w;
}
const header = (raw, ms, secret = env.STRIPE_WEBHOOK_SECRET) => {
  const t = Math.floor(ms / 1000);
  return `t=${t},v1=${'0'.repeat(64)},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')},payload=abc`;
};
const invoice = (sub) => ({ id: 'in_x', parent: { type: 'subscription_details', subscription_details: { subscription: sub } } });
const token = (id) => sign(env.LSE_SECRET, 'list', { sub: id });

test('checkout: parámetros, versión y negativas', async () => {
  const w = world();
  assert.deepEqual(await c.startCheckout(w.ctx, { niche: 'support' }), { error: 'terms' });
  assert.deepEqual(await c.startCheckout(w.ctx, { niche: 'nope', termsAccepted: true }), { error: 'unknown_niche' });
  w.ctx.volume = async () => ({ avg: 19 });
  assert.deepEqual(await w.checkout(), { error: 'volume' });
  w.ctx.volume = async () => ({ avg: 20 });
  for (const k of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY']) {
    w.ctx.env = { ...env, [k]: '' };
    assert.deepEqual(await w.checkout(), { error: 'stripe' });
  }
  assert.equal(w.calls.length, 0);
  w.ctx.env = { ...env };
  assert.ok((await w.checkout()).url);
  const { p, headers } = w.calls[0];
  assert.equal(headers['stripe-version'], STRIPE_VERSION);
  assert.ok(headers['idempotency-key']);
  assert.equal(p.get('line_items[0][price_data][unit_amount]'), '24900');
  assert.equal(p.get('line_items[0][price_data][recurring][interval]'), 'month');
  assert.equal(p.get('subscription_data[metadata][niche]'), 'support');
  assert.ok(p.get('metadata[termsAcceptedAt]'));
  assert.equal(Number(p.get('expires_at')), w.t / 1000 + 31 * 60);
  assert.equal(p.get('automatic_tax[enabled]'), null);
  w.ctx.env.STRIPE_TAX = 'on';
  await w.checkout();
  assert.equal(w.calls.at(-1).p.get('automatic_tax[enabled]'), 'true');
});

test('plazas: abrir pagos sin terminar no bloquea la venta', async () => {
  const w = world();
  const r = await Promise.all(Array.from({ length: 10 }, w.checkout));
  assert.equal(r.filter((x) => x.url).length, 10);
  assert.deepEqual(await w.seats(), []);
  w.fail = [() => [400, 'bad']];
  assert.deepEqual(await w.checkout(), { error: 'stripe' });
});

test('plazas: cinco pagan a la vez, entran tres y a dos se les devuelve', async () => {
  const w = world();
  const open = await Promise.all(Array.from({ length: 5 }, w.checkout));
  const paid = open.map((o, i) => w.pay(o.url, `b${i}@a.test`));
  await Promise.all(paid.map((s) => w.event('checkout.session.completed', s)));
  assert.equal((await w.seats()).length, 3);
  assert.equal(w.refunds.length, 2);
  assert.equal(Object.values(w.subs).filter((s) => s.status === 'active').length, 3);
  assert.equal(w.mails.filter((m) => /refunded/.test(m.subject)).length, 2);
  assert.deepEqual(await w.checkout(), { error: 'seats' });
  // Un aviso posterior no resucita a quien no entró.
  const out = (await w.ctx.store.list('subs')).find((r) => r.data.rejected);
  await w.event('invoice.paid', invoice(out.id));
  assert.equal((await w.sub(out.id)).status, 'canceled');
});

test('plazas: comprar dos veces lo mismo devuelve la segunda', async () => {
  const w = world(), a = await w.buy(), b = await w.buy();
  assert.equal((await w.sub(a)).status, 'active');
  assert.equal((await w.sub(b)).rejected, 'duplicate');
  assert.equal(w.refunds.length, 1);
  assert.match(w.mails.at(-1).text, /already have a subscription/);
  assert.equal((await w.seats()).length, 1);
});

test('dinero devuelto por fuera: sin acceso, sin cargos y plaza libre', async () => {
  for (const [type, object] of [['charge.dispute.created', { charge: 'ch_1' }], ['charge.refunded', { refunded: true, payment_intent: 'pi_cs_1' }]]) {
    const w = world(), id = await w.buy(), real = w.ctx.fetch;
    w.ctx.fetch = async (u, o) => (String(u).includes('/charges/ch_1') ? new Response(JSON.stringify({ payment_intent: 'pi_cs_1' })) : real(u, o));
    await w.event('charge.refunded', { refunded: false, payment_intent: 'pi_cs_1' });
    assert.equal((await w.sub(id)).status, 'active', 'una devolución parcial no cierra');
    assert.equal((await w.event(type, object)).status, 200);
    assert.equal(w.subs[id].status, 'canceled');
    assert.equal(await c.issueForToken(w.ctx, token(id)), null);
    assert.deepEqual(await w.seats(), []);
  }
});

test('devolver un cobro no toca las demás suscripciones del mismo cliente', async () => {
  const w = world(), a = await w.buy('a@a.test'), b = await w.buy('b@a.test'), customer = 'cus_same';
  for (const id of [a, b]) await w.ctx.store.put('subs', id, { ...await w.sub(id), customerId: customer });
  // Un cobro suelto y la factura de otro producto de la misma cuenta.
  for (const payment_intent of ['pi_none', 'pi_foreign']) assert.equal((await w.event('charge.refunded', { refunded: true, customer, payment_intent })).status, 200);
  assert.equal((await w.sub(a)).status, 'active'); assert.equal((await w.sub(b)).status, 'active');
  await w.event('charge.refunded', { refunded: true, customer, payment_intent: 'pi_cs_1' });
  assert.equal((await w.sub(a)).status, 'canceled'); assert.equal(w.subs[a].status, 'canceled');
  assert.equal((await w.sub(b)).status, 'active'); assert.equal(w.subs[b].status, 'active');
  assert.equal((await w.seats()).length, 1);
});

test('sin números nuevos durante dos semanas se pausa el cobro, y vuelve solo', async () => {
  const w = world(), { store } = w.ctx;
  await store.put('issues', 'support:2026-W52', { ...issue('2026-W52'), publishedAt: new Date(w.t).toISOString() });
  const id = await w.buy(), pauses = () => w.calls.filter((k) => k.method === 'POST' && k.path === `subscriptions/${id}`).map((k) => k.p.get('pause_collection[behavior]') ?? k.p.get('pause_collection'));
  w.t += 13 * DAY; await c.deliverWeekly(w.ctx, { week: '2027-W01' });
  assert.deepEqual(pauses(), []);
  w.t += 2 * DAY; await c.deliverWeekly(w.ctx, { week: '2027-W01' }); await c.deliverWeekly(w.ctx, { week: '2027-W01' });
  assert.deepEqual(pauses(), ['void']);
  await store.put('issues', 'support:2027-W01', { ...issue('2027-W01'), publishedAt: new Date(w.t).toISOString() });
  await c.deliverWeekly(w.ctx, { week: '2027-W01' });
  assert.deepEqual(pauses(), ['void', '']);
});

test('correo pagado de resultado dudoso: se vuelve a enviar al día siguiente', async () => {
  const w = world(), mail = { to: 'a@a.test', subject: 's', html: 'h', text: 't', key: 'k' }, real = w.ctx.fetch;
  w.ctx.fetch = async () => { throw new TypeError('timeout'); };
  await c.sendEmail(w.ctx, { ...mail, paid: true }); await c.sendEmail(w.ctx, { ...mail, key: 'free' });
  w.ctx.fetch = real; w.t += DAY;
  assert.equal((await c.sendEmail(w.ctx, { ...mail, paid: true })).ok, true);
  assert.equal((await c.sendEmail(w.ctx, { ...mail, key: 'free' })).reason, 'unknown');
  assert.equal(w.mails.length, 1);
});

test('webhook: firmas falsas, viejas o de otro secreto', async () => {
  const w = world(), raw = JSON.stringify({ id: 'evt', type: 'x', data: { object: {} } });
  const h = (sig) => c.handleStripeWebhook(w.ctx, raw, sig).then((r) => r.status);
  assert.equal(await h(header(raw, w.t)), 200);
  assert.equal(await c.handleStripeWebhook(w.ctx, Buffer.from(raw), header(raw, w.t)).then((r) => r.status), 200);
  assert.equal(await h(header(raw, w.t, 'otro')), 400);
  assert.equal(await h(header(`${raw} `, w.t)), 400);
  assert.equal(await h(header(raw, w.t - 301e3)), 400);
  assert.equal(await h(header(raw, w.t).replaceAll('v1=', 'v0=')), 400);
  for (const bad of [null, '', 't=1', 'v1=aa']) assert.equal(await h(bad), 400);
});

test('webhook: repetido o a la vez, un pedido y un correo', async () => {
  const w = world();
  await w.ctx.store.put('issues', 'support:2026-W52', issue('2026-W52'));
  const s = w.pay((await w.checkout()).url);
  await Promise.all([1, 2, 3].map(() => w.event('checkout.session.completed', s, 'evt_1')));
  await w.event('checkout.session.completed', s, 'evt_1');
  await w.event('checkout.session.completed', s, 'evt_2');
  assert.equal((await w.ctx.store.list('subs')).length, 1);
  assert.equal((await w.seats()).length, 1);
  assert.equal(w.mails.length, 1);
  assert.match(w.mails[0].text, /Acme 7/);
});

test('webhook: un fallo a mitad no pierde el pedido', async () => {
  const w = world();
  const s = w.pay((await w.checkout()).url);
  for (const f of [(k) => k.path.startsWith('subscriptions') && [500, 'x'], (k) => k.path === 'emails' && [503, 'x']]) {
    w.fail = [f];
    assert.equal((await w.event('checkout.session.completed', s, 'evt_1')).status, 500);
  }
  w.fail = [];
  assert.equal((await w.event('checkout.session.completed', s, 'evt_1')).status, 200);
  assert.equal(w.mails.length, 1);
  assert.equal((await w.seats()).length, 1);
});

test('webhook: un proceso muerto con el cerrojo puesto no bloquea para siempre', async () => {
  const w = world();
  const s = w.pay((await w.checkout()).url);
  await w.ctx.store.create('flags', `lock:sub:${s.subscription}`, { nonce: 'dead', at: new Date(w.t).toISOString() });
  assert.equal((await w.event('checkout.session.completed', s, 'evt_1')).status, 500);
  w.t += 10 * 60e3;
  assert.equal((await w.event('checkout.session.completed', s, 'evt_1')).status, 200);
  assert.equal(w.mails.length, 1);
});

test('webhook: sin pago no hay pedido', async () => {
  const w = world();
  const s = w.pay((await w.checkout()).url);
  s.payment_status = 'unpaid';
  await w.event('checkout.session.completed', { ...s, payment_status: 'paid' });
  assert.equal(await w.sub(s.subscription), null);
});

test('webhook: fuera de orden', async () => {
  const w = world();
  // Pago fallido e impago resueltos: el aviso viejo llega el último y manda el estado real.
  const id = await w.buy();
  w.subs[id].status = 'past_due';
  await w.event('invoice.payment_failed', invoice(id));
  assert.equal((await w.sub(id)).status, 'past_due');
  w.subs[id].status = 'active';
  await w.event('invoice.paid', invoice(id));
  await w.event('invoice.payment_failed', invoice(id));
  assert.equal((await w.sub(id)).status, 'active');
  // Canceló antes de que llegara el aviso de compra.
  const s = w.pay((await w.checkout()).url, 'b@a.test');
  w.subs[s.subscription].status = 'canceled';
  await w.event('customer.subscription.deleted', { id: s.subscription });
  await w.event('checkout.session.completed', s);
  assert.equal((await w.sub(s.subscription)).status, 'canceled');
  assert.equal((await w.seats()).length, 1);
  assert.equal(w.mails.filter((m) => m.to[0] === 'b@a.test').length, 0);
});

test('entrega: una vez por semana, reintenta lo fallido, no a quien no paga', async () => {
  const w = world(), { store } = w.ctx;
  await store.put('issues', 'support:2026-W52', issue('2026-W52'));
  const [a, b, d] = [await w.buy('a@a.test'), await w.buy('b@a.test'), await w.buy('c@a.test')];
  assert.deepEqual(await c.deliverWeekly(w.ctx, { week: '2026-W52' }), { sent: 0, skipped: 3, failed: 0 });   // ya fue en la bienvenida
  w.t += 7 * DAY;
  await store.put('issues', 'support:2026-W53', issue('2026-W53'));
  w.subs[b].status = 'past_due'; w.subs[d].status = 'canceled';   // sin aviso: la entrega lo comprueba
  w.mails.length = 0;
  w.fail = [(k) => k.path === 'emails' && [503, 'service_unavailable']];
  assert.deepEqual(await c.deliverWeekly(w.ctx, { week: '2026-W53' }), { sent: 0, skipped: 2, failed: 1 });
  w.fail = [];
  assert.deepEqual(await c.deliverWeekly(w.ctx, { week: '2026-W53' }), { sent: 1, skipped: 2, failed: 0 });
  assert.deepEqual(await c.deliverWeekly(w.ctx, { week: '2026-W53' }), { sent: 0, skipped: 3, failed: 0 });
  assert.equal(w.mails.length, 1);
  assert.equal(w.mails[0].to[0], 'a@a.test');
  assert.equal((w.mails[0].text.match(/^- Acme/gm) ?? []).length, 5);
  const link = new URL(w.mails[0].text.match(/https:\/\/x\.test\/list\S+/)[0]);
  assert.equal((await c.issueForToken(w.ctx, link.searchParams.get('t'), link.searchParams.get('week'))).sub.id, a);
  assert.doesNotMatch(w.logs.join('\n'), /@|\/list\?/);
});

test('entrega: un aviso de compra perdido se recupera', async () => {
  const w = world();
  const s = w.pay((await w.checkout()).url);
  w.t += DAY;
  await c.deliverWeekly(w.ctx, { week: '2026-W52' });
  assert.equal((await w.sub(s.subscription)).status, 'active');
  assert.equal(w.mails.length, 1);
});

test('correo: tiempo agotado reintenta con la misma clave; sin dirección no sale', async () => {
  const w = world(), mail = { to: 'a@a.test', subject: 's', html: '<p>h</p>', text: 't', key: 'k' };
  // Resend lo aceptó pero la respuesta se perdió siempre.
  const real = w.ctx.fetch;
  w.ctx.fetch = async (...a) => { await real(...a); throw new TypeError('timeout'); };
  assert.equal((await c.sendEmail(w.ctx, mail)).ok, false);
  w.ctx.fetch = real;
  w.t += 3600e3;
  assert.equal((await c.sendEmail(w.ctx, mail)).ok, true);
  assert.equal(w.mails.length, 1);
  assert.equal(new Set(w.calls.map((x) => x.headers['idempotency-key'])).size, 1);
  await c.sendEmail(w.ctx, { ...mail, key: 'k2', unsubscribeUrl: 'https://x.test/unsubscribe?t=1' });
  assert.deepEqual(w.mails.at(-1).headers, { 'List-Unsubscribe': '<https://x.test/unsubscribe?t=1>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  assert.match(w.mails.at(-1).text, /1 Main St/);
  for (const k of ['POSTAL_ADDRESS', 'MAIL_FROM', 'RESEND_API_KEY']) {
    w.ctx.env = { ...env, [k]: '' };
    assert.equal((await c.sendEmail(w.ctx, { ...mail, key: `x${k}` })).ok, false);
  }
  assert.equal(w.mails.length, 2);
});

test('acceso: semanas permitidas, impago y cancelación', async () => {
  const w = world(), { store } = w.ctx;
  for (const k of ['2026-W50', '2026-W51']) await store.put('issues', `support:${k}`, issue(k));
  await store.put('issues', 'revops:2026-W52', { ...issue('2026-W52'), niche: 'revops' });
  const id = await w.buy(), t = token(id);
  await store.put('issues', 'support:2026-W52', issue('2026-W52'));
  const r = await c.issueForToken(w.ctx, t);
  assert.deepEqual(r.issues.map((i) => i.week), ['2026-W52', '2026-W51']);
  assert.equal(r.issue.week, '2026-W52');
  assert.equal((await c.issueForToken(w.ctx, t, '2026-W50')).issue, null);
  assert.equal((await c.issueForToken(w.ctx, t, '../revops:2026-W52')).issue, null);
  for (const bad of [null, 'x', 'x.y', `${t}x`, sign(env.LSE_SECRET, 'unsub', { sub: id }), sign(env.LSE_SECRET, 'list', null)]) assert.equal(await c.issueForToken(w.ctx, bad), null);
  w.subs[id].status = 'past_due';
  await w.event('customer.subscription.updated', { id });
  assert.deepEqual((({ issue: i, issues }) => ({ i, issues }))(await c.issueForToken(w.ctx, t)), { i: null, issues: [] });
  w.subs[id].status = 'canceled';
  await w.event('customer.subscription.deleted', { id });
  assert.equal(await c.issueForToken(w.ctx, t), null);
});

test('devolución: una vez por correo, dentro de 14 días, libera la plaza', async () => {
  const w = world();
  const a = await w.buy('Buyer@a.test');
  w.t += 13 * DAY;
  assert.deepEqual(await c.refundFirstPayment(w.ctx, { id: a }), { ok: true, reason: null });
  assert.deepEqual(await c.refundFirstPayment(w.ctx, { id: a }), { ok: true, reason: null });
  assert.equal(w.refunds.length, 1);
  assert.equal(w.subs[a].status, 'canceled');
  assert.deepEqual(await w.seats(), []);
  const b = await w.buy('buyer@a.test');
  assert.equal((await c.refundFirstPayment(w.ctx, { id: b })).reason, 'used');
  const d = await w.buy('other@a.test');
  w.t += 14 * DAY + 1000;
  assert.equal((await c.refundFirstPayment(w.ctx, { id: d })).reason, 'expired');
  assert.equal((await c.refundFirstPayment(w.ctx, { id: 'sub_no' })).reason, 'not_found');
  assert.equal(w.refunds.length, 1);
  assert.equal(w.subs[b].status, 'active');
});

test('devolución: doble clic devuelve una sola vez', async () => {
  const w = world(), id = await w.buy();
  const r = await Promise.all([1, 2].map(() => c.refundFirstPayment(w.ctx, { id })));
  assert.ok(r.every((x) => x.ok));
  assert.equal(w.calls.filter((x) => x.path === 'refunds').length, 1);
});

test('devolución: cae entre devolver y cancelar; la entrega lo termina', async () => {
  const w = world(), id = await w.buy();
  w.fail = [(k) => k.method === 'DELETE' && 'net'];
  assert.deepEqual(await c.refundFirstPayment(w.ctx, { id }), { ok: false, reason: 'pending' });
  assert.equal(w.refunds.length, 1);
  assert.equal(await c.issueForToken(w.ctx, token(id)), null);
  w.fail = []; w.keys.clear(); w.t += 20 * DAY;
  await c.deliverWeekly(w.ctx, { week: '2027-W02' });
  assert.equal(w.subs[id].status, 'canceled');
  assert.equal(w.refunds.length, 1);
  assert.deepEqual(await w.seats(), []);
});

test('devolución: hecha en Stripe pero sin apuntar no se repite; si falla, se cancela igual', async () => {
  const w = world(), id = await w.buy();
  w.fail = [(k) => k.path === 'refunds' && [400, 'charge_disputed']];
  assert.equal((await c.refundFirstPayment(w.ctx, { id })).reason, 'pending');
  assert.equal(w.subs[id].status, 'canceled');
  w.fail = [];
  w.refunds.push(`pi_${id.replace('sub_', '')}`);
  assert.equal((await c.refundFirstPayment(w.ctx, { id })).ok, true);
  assert.ok((await w.sub(id)).refundedAt);
});

test('CSV: ninguna celda se ejecuta como fórmula', () => {
  const nasty = ['=1+1', '+1', '-1', '@SUM(A1)', '\t=1', '\r=1', '  =1', '=HYPERLINK("http://x","y")'];
  const csv = c.toCsv({ items: nasty.map((company) => ({ company, score: 90, role: 'a "b", c' })) });
  const rows = csv.replace(/\r\n/g, '\u0000').split('\u0000').slice(1, -1);
  assert.equal(rows.length, nasty.length);
  for (const r of rows) assert.match(r, /^"?'/);
  assert.match(csv, /"a ""b"", c"/);
  assert.equal(c.toCsv(null).split('\r\n').length, 2);
});

test('SqliteStore cumple el mismo contrato que el resto de almacenes, también entre dos conexiones', async () => {
  const { SqliteStore } = await import('../src/core/store.mjs');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const dir = mkdtempSync(`${(await import('node:os')).tmpdir()}/lse-`), a = new SqliteStore(`${dir}/x.sqlite`), b = new SqliteStore(`${dir}/x.sqlite`);
  try {
    assert.equal(await a.create('seats', 'n:1', { at: 1 }), true);
    assert.equal(await b.create('seats', 'n:1', { at: 2 }), false);
    await b.put('seats', 'n:2', { at: 3 }); await a.put('seats', 'n%', {}); await a.put('seats', 'm:1', {});
    assert.deepEqual((await a.list('seats', { prefix: 'n:' })).map((r) => [r.id, r.data.at]), [['n:1', 1], ['n:2', 3]]);
    await a.del('seats', 'n:1');
    assert.equal(await b.get('seats', 'n:1'), null);
  } finally { a.db.close(); b.db.close(); rmSync(dir, { recursive: true }); }
});
