import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { reset, post, get, drain, world, order, db, O, local, stripeEvent, buy, paidSession, invoice, runOne } from './helpers.mjs';
import { orderUrl } from '../../src/shop/security.mjs';
import { sweep, housekeeping } from '../../src/shop/worker.mjs';
import { reconcileStripe } from '../../src/shop/webhook.mjs';

beforeEach(reset);
const page = (o) => local(orderUrl(o.id));
const five = '5 | a\n5 | b\n4 | c\n4 | d\n5 | e';
const subjects = () => world.mails.map((m) => m.subject);
const boom = (code) => () => { throw Object.assign(new Error(code), { code, permanent: true }); };
async function delivered(plan = 'pack10') { const { o } = await buy(plan); await stripeEvent('checkout.session.completed', paidSession(o)); await drain(); return O.getOrder(o.id); }

test('pago único: sesión correcta, webhook repetido y reordenado produce y entrega una vez', async () => {
  const { r, o } = await buy();
  assert.equal(r.headers.get('location'), 'https://checkout.stripe.com/c/pay/cs_1');
  const c = world.stripe[0]; assert.equal(c.p['line_items[0][price_data][unit_amount]'], '14900'); assert.equal(c.p.mode, 'payment'); assert.equal(c.key, `checkout-${o.id}`);
  assert.equal(o.status, 'pending_confirm'); await drain(); assert.equal(world.creativeCalls.length, 0);
  for (const id of ['evt_a', 'evt_a', 'evt_b']) assert.equal((await stripeEvent('checkout.session.completed', paidSession(o), { id })).status, 200);
  await drain();
  assert.equal(O.getOrder(o.id).status, 'delivered'); assert.equal(world.creativeCalls.length, 1);
  assert.equal(subjects().filter((s) => /ready/.test(s)).length, 1); assert.equal(world.refunds.length, 0); assert.equal(world.referrals, 1);
});

test('webhook: firma falsa, vieja o cobro pendiente no producen nada', async () => {
  const { o } = await buy();
  assert.equal((await stripeEvent('checkout.session.completed', paidSession(o), { secret: 'whsec_other' })).status, 400);
  assert.equal((await stripeEvent('checkout.session.completed', paidSession(o), { at: Date.now() - 600_000 })).status, 400);
  await stripeEvent('checkout.session.completed', paidSession(o, { payment_status: 'unpaid' }));
  assert.equal(O.getOrder(o.id).status, 'pending_confirm');
  await stripeEvent('checkout.session.async_payment_succeeded', paidSession(o));
  assert.equal(O.getOrder(o.id).status, 'paid');
});

test('suscripción: la primera factura no duplica, cada renovación produce una vez y evita titulares repetidos', async () => {
  const { o } = await buy('monthly20');
  await stripeEvent('invoice.paid', invoice(o, 'in_1', 'subscription_create')); await stripeEvent('checkout.session.completed', paidSession(o)); await drain();
  assert.deepEqual(world.creativeCalls.map((c) => c.count), [10, 10]);
  await stripeEvent('invoice.paid', invoice(o, 'in_2', 'subscription_cycle')); await stripeEvent('invoice.paid', invoice(o, 'in_2', 'subscription_cycle')); await drain();
  assert.equal(world.creativeCalls.length, 4); assert.equal(world.creativeCalls[2].avoid.length, 20);
  await stripeEvent('invoice.paid', invoice(o, 'in_3', 'subscription_update')); await stripeEvent('invoice.payment_failed', invoice(o, 'in_4', 'subscription_cycle')); await drain();
  assert.equal(world.creativeCalls.length, 4); assert.ok(subjects().includes('Your monthly payment did not go through'));
  const html = await (await get(page(o))).text(); assert.match(html, /Cancel plan/);
  assert.equal((await post(`${page(o)}/portal`, {})).headers.get('location'), 'https://billing.stripe.com/p/session/x');
  await post(`${page(o)}/cancel`, {}); assert.equal(world.stripe.at(-1).p.cancel_at_period_end, 'true');
  assert.match(await (await get(page(o))).text(), /plan ends when/);
  await stripeEvent('customer.subscription.deleted', { id: 'sub_1', metadata: { order_id: o.id } }); await drain(); assert.ok(subjects().includes('Your monthly plan is canceled'));
});

test('menos anuncios de los pagados: reembolso proporcional, una vez, y lo dice el correo', async () => {
  world.ads = 7; const o = await delivered();
  assert.deepEqual(world.refunds.map((r) => r.amount), [4470]);
  assert.match(world.mails.find((m) => /7 ads are ready/.test(m.subject)).text, /we refunded \$44\.70/);
  db().prepare("UPDATE jobs SET status='queued' WHERE kind='order.deliver'").run(); await drain();
  assert.equal(world.refunds.length, 1); assert.equal(subjects().filter((s) => /ready/.test(s)).length, 1);
  assert.match(await (await get(page(o))).text(), /We sent back \$44\.70/);
});

test('Stripe cae al reembolsar: la entrega sale igual y el dinero vuelve después, una vez', async () => {
  world.ads = 5; world.stripeFail = (c) => c.path === '/v1/refunds'; await delivered();
  assert.match(world.mails.find((m) => /ready/.test(m.subject)).text, /we are refunding \$74\.50/);
  world.stripeFail = null; await drain({ skipWaits: true });
  assert.deepEqual(world.refunds.map((r) => r.amount), [7450]); assert.ok(subjects().some((s) => /Refund sent: \$74\.50/.test(s)));
});

test('si se corta la conexión tras reembolsar, el reintento encuentra el reembolso y no lo repite', async () => {
  world.research = boom('not_shopify'); world.crashAfterRefund = true; const o = await delivered();
  await drain({ skipWaits: true });
  assert.deepEqual(world.refunds.map((r) => r.amount), [14900]); assert.equal(O.getOrder(o.id).status, 'refunded');
  assert.equal(subjects().filter((s) => /refunded your order/.test(s)).length, 1);
});

test('fallo total de una suscripción: devuelve todo y cancela para no volver a cobrar', async () => {
  world.research = boom('store_unreachable'); const o = await delivered('monthly20');
  assert.equal(world.refunds[0].payment_intent, 'pi_in_1'); assert.equal(world.refunds[0].amount, 39900);
  assert.ok(world.stripe.some((c) => c.method === 'DELETE' && c.path === '/v1/subscriptions/sub_1')); assert.equal(O.getOrder(o.id).status, 'refunded');
});

test('fallo pasajero: se reintenta y no reembolsa; el tope de gasto espera al día siguiente', async () => {
  let n = 0; world.research = () => { if (n++ < 2) throw new Error('timeout'); return null; };
  const { fixture } = await import('./helpers.mjs'); const orig = world.research; world.research = (a) => orig(a) ?? fixture();
  const { o } = await buy(); await stripeEvent('checkout.session.completed', paidSession(o)); await drain({ skipWaits: true });
  assert.equal(O.getOrder(o.id).status, 'delivered'); assert.equal(world.refunds.length, 0);
  reset(); world.research = () => { throw Object.assign(new Error('cap'), { code: 'local_daily_cap', status: 429 }); };
  const b = (await buy()).o; await stripeEvent('checkout.session.completed', paidSession(b)); await drain();
  const j = db().prepare("SELECT * FROM jobs WHERE kind='order.produce'").get(); assert.equal(j.status, 'queued'); assert.equal(j.attempts, 0); assert.equal(sweep(), 0);
});

test('pocas reseñas: pide un CSV, continúa con él, y a los 14 días sin respuesta devuelve el dinero', async () => {
  const { fixture } = await import('./helpers.mjs');
  world.research = (a) => (a.reviewsCsv ? fixture() : boom('not_enough_reviews')()); const o = await delivered();
  assert.equal(o.status, 'needs_input'); assert.ok(subjects().includes('We need your reviews to continue'));
  const form = (paste, real = 'yes') => { const f = new FormData(); f.set('paste', paste); f.set('real', real); f.set('file', new Blob([''])); return f; };
  assert.equal((await post(`${page(o)}/reviews`, form('5 | one'))).status, 422); assert.equal((await post(`${page(o)}/reviews`, form(five, ''))).status, 422);
  const bad = await post(`${page(o)}/reviews`, form('5 | Great\nno <stars> here\n4 | c\n4 | d\n5 | e')); assert.equal(bad.status, 422);
  const html = await bad.text(); assert.match(html, /Review 2 does not start with its stars.*5 \| She takes/); assert.match(html, /no &#?\w+;stars/); // no se pierde lo pegado
  assert.equal((await post(`${page(o)}/reviews`, form('5 | Great "stuff"\n4 stars | b\n3|c, d\n★ d\n5 | e'.replace('★ d', '1 ★ | d')))).status, 303); await drain();
  assert.equal(world.researchCalls.at(-1).reviewsCsv, 'rating,text\n5,"Great ""stuff"""\n4,"b"\n3,"c, d"\n1,"d"\n5,"e"\n'); assert.equal(O.getOrder(o.id).status, 'delivered');
  reset(); world.research = boom('not_enough_reviews'); const p = await delivered(); O.patchNotes(p.id, { needsInputAt: new Date(Date.now() - 15 * 86400_000).toISOString() });
  housekeeping(); await drain(); assert.equal(O.getOrder(p.id).status, 'refunded'); assert.equal(world.refunds[0].amount, 14900);
});

test('la renovación reutiliza el CSV del mes anterior', async () => {
  const { fixture } = await import('./helpers.mjs'); world.research = (a) => (a.reviewsCsv ? fixture() : boom('not_enough_reviews')());
  const o = await delivered('monthly20'); const f = new FormData(); f.set('paste', five); f.set('real', 'yes');
  await post(`${page(o)}/reviews`, f); await drain(); await stripeEvent('invoice.paid', invoice(o, 'in_2', 'subscription_cycle')); await drain();
  assert.equal(order("external_ref='in_2'").status, 'delivered');
});

test('revisión: una sola, quita la evidencia rechazada, sustituye y devuelve lo que no se pudo reponer', async () => {
  const o = await delivered(); world.ads = 1; const body = new URLSearchParams([['ad', 'ad01'], ['ad', 'ad02'], ['ad', 'nope'], ['reason', 'claim']]);
  assert.equal((await post(`${page(o)}/revise`, body)).status, 303); assert.equal((await post(`${page(o)}/revise`, body)).status, 409); await drain();
  const call = world.creativeCalls.at(-1); assert.equal(call.count, 2); assert.ok(call.avoid.includes('Headline 1.1 <b>'));
  assert.ok(!call.brief.reviews.some((r) => ['r1', 'r2'].includes(r.id))); assert.equal(world.researchCalls.length, 1);
  const now = O.getOrder(o.id); assert.deepEqual(now.result.ads.map((a) => a.id).slice(0, 2), ['rev-ad01', 'ad03']); assert.equal(now.result.ads.length, 9);
  assert.deepEqual(world.refunds.map((r) => r.amount), [1490]);
  assert.equal(await (await get(`${page(o)}/f/rev-ad01/4x5.png`)).text(), 'png-2-ad01');
  assert.match(await (await get(page(o))).text(), /revision for this order has been used/);
});

test('reembolso manual y disputa detienen la producción y cierran las descargas', async () => {
  const { o } = await buy(); await stripeEvent('checkout.session.completed', paidSession(o));
  await stripeEvent('charge.dispute.created', { object: 'dispute', id: 'dp_1', payment_intent: 'pi_1', status: 'needs_response' }); await drain();
  assert.equal(world.creativeCalls.length, 0); assert.equal(world.refunds.length, 0); assert.match(await (await get(page(o))).text(), /on hold/);
  reset(); const b = await delivered(); assert.equal((await get(`${page(b)}/ads.zip`)).status, 200);
  await stripeEvent('charge.refunded', { object: 'charge', id: 'ch_1', payment_intent: 'pi_1', refunded: true }); await drain();
  assert.equal(O.getOrder(b.id).status, 'refunded'); assert.equal((await get(`${page(b)}/ads.zip`)).status, 404); assert.equal(world.refunds.length, 0);
});

test('caída a mitad: el trabajo con el permiso vencido se retoma y un pedido huérfano se reencola', async () => {
  const { o } = await buy(); await stripeEvent('checkout.session.completed', paidSession(o));
  db().prepare("UPDATE jobs SET status='running', attempts=1, locked_until='2000' WHERE kind='order.produce'").run(); O.setStatus(o.id, 'running', ['paid']);
  await drain(); assert.equal(O.getOrder(o.id).status, 'delivered');
  reset(); const b = (await buy()).o; await stripeEvent('checkout.session.completed', paidSession(b)); db().exec("DELETE FROM jobs WHERE kind='order.produce'; UPDATE orders SET updated_at='2000'");
  assert.equal(sweep(), 1); await drain(); assert.equal(O.getOrder(b.id).status, 'delivered');
  reset(); const c = (await buy()).o; await stripeEvent('checkout.session.completed', paidSession(c)); db().exec("UPDATE jobs SET attempts=5, status='running', locked_until='2000' WHERE kind='order.produce'");
  await drain(); assert.equal(O.getOrder(c.id).status, 'refunded');
});

test('ZIP abre bien, neutraliza fórmulas y no deja salir de la carpeta', async () => {
  const o = await delivered(); const f = join(process.env.DATA_DIR, 't.zip'); writeFileSync(f, Buffer.from(await (await get(`${page(o)}/ads.zip`)).arrayBuffer()));
  const list = execFileSync('python3', ['-I', '-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(z.namelist());print(z.read("evidence.csv").decode())', f]).toString();
  assert.match(list, /'ad10-4x5\.png'/); assert.match(list, /She takes these like a treat/);
  for (const p of ['/f/../../../app.db', '/f/ad01/..%2f..%2fapp.db', '/f/ad01/9x16.png', '/f/%2e%2e/4x5.png']) assert.equal((await get(page(o) + p)).status, 404, p);
  assert.equal((await get('/assets/..%2f..%2fserver.mjs')).status, 404); assert.equal((await get('/assets/%2e%2e/server.mjs')).status, 404);
  const r = O.getOrder(o.id).result; r.ads[0].files[0].path = 'app.db'; db().prepare('UPDATE orders SET result_json=? WHERE id=?').run(JSON.stringify(r), o.id);
  assert.equal((await get(`${page(o)}/f/ad01/4x5.png`)).status, 404);
  const p = page(o); assert.equal((await get(p.slice(0, -1) + (p.endsWith('A') ? 'B' : 'A'))).status, 404);
});

test('a los 90 días se borran los archivos y la página lo explica', async () => {
  const o = await delivered(); db().prepare("UPDATE orders SET created_at='2020', result_json=json_set(result_json,'$.producedAt','2020-01-01') WHERE id=?").run(o.id);
  assert.equal(housekeeping().purged, 1); assert.match(await (await get(page(o))).text(), /files have expired/);
});

test('correo caído: el pedido sigue accesible y el correo sale una vez cuando vuelve', async () => {
  world.mailStatus = 500; const o = await delivered(); assert.equal(o.status, 'delivered'); assert.equal((await get(page(o))).status, 200);
  world.mailStatus = 200; await drain({ skipWaits: true }); assert.equal(subjects().filter((s) => /ready/.test(s)).length, 1);
});

test('webhook perdido: la conciliación encuentra el pago', async () => {
  const { o } = await buy(); db().prepare("UPDATE orders SET created_at='2020' WHERE id=?").run(o.id);
  const real = globalThis.fetch; globalThis.fetch = async (u, i) => (String(u).endsWith('/checkout/sessions/cs_1') ? new Response(JSON.stringify(paidSession(o))) : real(u, i));
  try { await reconcileStripe(); } finally { globalThis.fetch = real; }
  assert.equal(O.getOrder(o.id).status, 'paid');
});

test('sin Stripe: el formulario dice que abre pronto y no cobra; precio mal configurado no llega a pagar', async () => {
  process.env.STRIPE_SECRET_KEY = '';
  try { assert.match(await (await get('/order')).text(), /Orders open soon/); assert.equal((await buy()).r.status, 503); } finally { process.env.STRIPE_SECRET_KEY = 'sk_test_x'; }
  const real = globalThis.fetch; globalThis.fetch = async (u, i) => (String(u).endsWith('/v1/checkout/sessions') ? new Response(JSON.stringify({ id: 'cs_9', url: 'https://x', currency: 'usd', amount_total: 100 })) : real(u, i));
  try { assert.equal((await buy()).r.status, 502); } finally { globalThis.fetch = real; }
  assert.equal(await runOne(), false);
});

test('producción exige APP_SECRET', async () => {
  const { appSecret } = await import('../../src/shop/settings.mjs'); const { APP_SECRET, NODE_ENV } = process.env;
  Object.assign(process.env, { APP_SECRET: 'short', NODE_ENV: 'production' });
  try { assert.throws(appSecret, /APP_SECRET/); } finally { Object.assign(process.env, { APP_SECRET, NODE_ENV }); }
});
