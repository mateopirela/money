import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cancelCustomer, unsubscribeUrl } from '../../src/web/customers.mjs';
import { sha } from '../../src/core/util.mjs';
import { suppress } from '../../src/ops/email.mjs';
import { runTick } from '../../src/ops/tick.mjs';
import { world } from './helpers.mjs';

const subjects = (w, email = 'ann@shop.com') => w.to(email).map((m) => `${m.at.slice(0, 10)} ${m.subject}`);
/** Un ciclo diario a las 13:00 UTC, de `from` a `to` incluidos. */
async function days(w, from, to) {
  for (let d = Date.parse(`${from}T13:00:00Z`); d <= Date.parse(`${to}T13:00:00Z`); d += 86400000) { w.set(d); await runTick(w.ctx); }
}

test('un cliente recorre alta, prueba, pago, impago, baja y borrado', async () => {
  const w = await world({ start: '2026-11-25T10:00:00Z' }); // miércoles
  const id = await w.signup();
  await runTick(w.ctx);
  await runTick(w.ctx);
  assert.deepEqual(subjects(w), ['2026-11-25 Report 2026-11-23']);

  await days(w, '2026-11-26', '2026-12-05');
  assert.deepEqual(subjects(w).slice(1), [
    '2026-11-30 Report 2026-11-30', '2026-12-01 Keep your Monday competitor report', '2026-12-04 Your Monday reports are about to stop',
  ]);
  assert.match(w.to('ann@shop.com')[2].text, /\/checkout\?t=/);
  assert.equal((await w.customer(id)).trialStartWeek, '2026-11-23');

  await w.patch(id, { status: 'active', stripeCustomerId: 'cus_s', stripeSubscriptionId: null }); // paga el sábado
  await days(w, '2026-12-06', '2026-12-14');
  assert.deepEqual(subjects(w).slice(4), ['2026-12-07 Report 2026-12-07', '2026-12-14 Report 2026-12-14']);

  await w.patch(id, { status: 'past_due' });
  await days(w, '2026-12-15', '2027-01-05');
  assert.deepEqual(subjects(w).slice(6), [
    '2026-12-21 Report 2026-12-21', '2026-12-22 Please update your card', '2026-12-28 Report 2026-12-28', '2026-12-29 Your reports are paused',
  ]);

  await cancelCustomer(w.ctx, id, 'too pricey');
  await days(w, '2027-01-06', '2027-04-04');
  assert.deepEqual(subjects(w).slice(10), ['2027-03-06 Want to see what your competitors changed?']);
  assert.equal((await w.customer(id)).email, 'ann@shop.com');
  await days(w, '2027-04-05', '2027-04-06');
  const gone = await w.customer(id);
  assert.equal(gone.status, 'cancelled');
  assert.ok(!JSON.stringify(gone).includes('shop.com'));
  assert.equal(await w.ctx.store.get('customer_emails', sha('ann@shop.com')), null);
  assert.equal((await w.ctx.store.list('reports', { where: { customerId: id } })).length, 0);
});

test('sin pago la prueba caduca y no llegan más informes', async () => {
  const w = await world({ start: '2026-11-25T10:00:00Z' });
  const id = await w.signup();
  await days(w, '2026-11-25', '2026-12-31');
  assert.equal((await w.customer(id)).status, 'expired');
  assert.equal(subjects(w).filter((s) => /Report 20/.test(s)).length, 2);
  assert.equal(w.to('ann@shop.com').length, 4);
});

test('alta en domingo: el segundo informe espera tres días', async () => {
  const w = await world({ start: '2026-11-29T20:00:00Z' });
  await w.signup();
  await runTick(w.ctx);
  await days(w, '2026-11-30', '2026-12-03');
  assert.deepEqual(subjects(w).filter((s) => /Report/.test(s)), ['2026-11-29 Report 2026-11-23', '2026-12-02 Report 2026-11-30']);
});

test('lunes antes de las 12:00 no sale; si se pierde el lunes sale después, una vez', async () => {
  const w = await world({ start: '2026-11-25T10:00:00Z' });
  await w.signup();
  await runTick(w.ctx);
  w.set('2026-11-30T11:59:00Z'); await runTick(w.ctx);
  assert.equal(w.mails.length, 1);
  w.set('2026-12-02T09:00:00Z'); await runTick(w.ctx); await runTick(w.ctx);
  assert.equal(w.mails.length, 2);
});

test('dos ciclos a la vez envían un solo correo, también si falla la reserva del ciclo', async () => {
  const w = await world();
  await w.signup();
  const rs = await Promise.all([runTick(w.ctx), runTick(w.ctx)]);
  assert.deepEqual(rs.map((r) => r.status).sort(), ['busy', 'done']);
  assert.equal(w.mails.length, 1);

  const v = await world();
  await v.signup();
  const real = v.ctx.store.update;
  v.ctx.store.update = (c, id, fn) => (c === 'leases' ? real(c, `${id}-${Math.random()}`, fn) : real(c, id, fn));
  await Promise.all([runTick(v.ctx), runTick(v.ctx)]);
  assert.equal(v.mails.length, 1);
  assert.equal(v.requests.length, 1);
});

test('un cliente que falla no frena a los demás y se reintenta', async () => {
  const w = await world();
  const bad = await w.signup('bad@x.com');
  await w.signup('ok@y.com');
  const build = w.ctx.deps.buildReport;
  w.ctx.deps.buildReport = (ctx, a) => (a.customerId === bad ? Promise.reject(new Error('fallo de bad@x.com')) : build(ctx, a));
  const r = await runTick(w.ctx);
  assert.equal(r.errors, 1);
  assert.equal(w.to('ok@y.com').length, 1);
  assert.ok(!JSON.stringify(w.logs).includes('bad@x.com'), 'sin correos en el registro');
  w.ctx.deps.buildReport = build;
  await runTick(w.ctx);
  assert.equal(w.to('bad@x.com').length, 1);
});

test('rival ilegible: espera un día y luego lo dice, sin anunciar calma', async () => {
  const w = await world({ start: '2026-11-25T10:00:00Z' });
  await w.signup();
  await runTick(w.ctx);
  await w.ctx.store.put('snapshots', 'rival.com:2026-11-30', { sources: { products: { status: 'error' }, reviews: { status: 'error' } } });
  w.set('2026-11-30T13:00:00Z');
  assert.equal((await runTick(w.ctx)).steps.reports.deferred, 1);
  assert.equal(w.mails.length, 1);
  w.set('2026-12-01T13:00:00Z'); await runTick(w.ctx);
  assert.equal(w.mails.length, 2);
  assert.match(w.mails[1].text, /couldn't check rival\.com/i);
  assert.match(w.mails[1].text, /couldn't read any source/);
  assert.doesNotMatch(w.mails[1].text, /quiet/i);
});

test('corte tras enviar y antes de anotar: ni otro correo ni otro gasto', async () => {
  const w = await world();
  const id = await w.signup();
  const real = w.ctx.store.update;
  w.ctx.store.update = (c, i, fn) => (c === 'customers' ? Promise.reject(new Error('corte')) : real(c, i, fn));
  await runTick(w.ctx);
  w.ctx.store.update = real;
  assert.equal(w.mails.length, 1);
  await runTick(w.ctx);
  assert.equal(w.mails.length, 1);
  assert.equal(w.built.length, 1);
  assert.equal((await w.customer(id)).reportsSent, 1);
});

test('sin tiempo no empieza trabajo nuevo y la siguiente ejecución sigue', async () => {
  const w = await world();
  for (let i = 0; i < 9; i++) await w.signup(`c${i}@x.com`);
  const build = w.ctx.deps.buildReport;
  w.ctx.deps.buildReport = (ctx, a) => { w.advance(60_000); return build(ctx, a); };
  const r = await runTick(w.ctx);
  assert.ok(r.pending > 0);
  assert.equal(r.steps.growth.skipped, 'customers_first');
  await runTick(w.ctx); await runTick(w.ctx);
  assert.equal(new Set(w.mails.map((m) => m.to[0])).size, 9);
  assert.equal(w.mails.length, 9);
});

test('saldo bajo: clientes sí, captación no, un aviso al dueño y otro a los 3 días', async () => {
  const w = await world({ start: '2026-11-25T10:00:00Z' });
  await w.signup();
  w.balance = 1.5;
  await days(w, '2026-11-25', '2026-11-28');
  assert.equal(w.growth.length, 0);
  assert.equal(subjects(w).length, 1);
  assert.deepEqual(subjects(w, 'owner@example.com').map((s) => s.slice(0, 10)), ['2026-11-25', '2026-11-28']);
  w.balance = 30;
  await days(w, '2026-11-29', '2026-12-10');
  assert.equal(w.to('owner@example.com').length, 2);
  assert.ok(w.growth.length > 0);
});

test('sin Stripe la prueba espera y se avisa; sin dirección postal no se gasta', async () => {
  const w = await world({ start: '2026-11-25T10:00:00Z', env: { STRIPE_SECRET_KEY: '' } });
  const id = await w.signup();
  await days(w, '2026-11-25', '2026-12-20');
  assert.equal((await w.customer(id)).status, 'trial');
  assert.equal(subjects(w).length, 2);
  assert.match(w.to('owner@example.com')[0].text, /Stripe is not set up/);
  const v = await world({ env: { POSTAL_ADDRESS: '' } });
  await v.signup();
  await runTick(v.ctx);
  assert.equal(v.built.length, 0);
});

test('baja del correo: no se gasta en informes y a quien paga se le dice una vez', async () => {
  const w = await world({ start: '2026-11-25T10:00:00Z' });
  const id = await w.signup();
  await w.patch(id, { status: 'active' });
  w.advance(1000);
  await suppress(w.ctx, 'ann@shop.com', 'unsubscribe');
  await days(w, '2026-11-26', '2026-12-10');
  assert.deepEqual(subjects(w), ['2026-11-26 Your reports are off, but your plan is still active']);
  assert.equal(w.built.length, 0);
});

test('win-back: nunca a quien se dio de baja del correo', async () => {
  const w = await world({ start: '2026-11-25T10:00:00Z' });
  const id = await w.signup();
  await runTick(w.ctx);
  await cancelCustomer(w.ctx, id);
  await suppress(w.ctx, 'ann@shop.com', 'unsubscribe');
  await days(w, '2027-01-20', '2027-02-10');
  assert.equal(w.mails.length, 1);
});

test('limpieza: altas sin confirmar a los 14 días y textos recibidos a los 30', async () => {
  const w = await world({ start: '2026-11-25T10:00:00Z' });
  const id = await w.signup('never@x.com', false);
  await w.ctx.store.put('inbound', 'm1', { status: 'done', action: 'cancel', at: w.ctx.now().toISOString(), from: 'a@b.com', text: 'secreto' });
  await days(w, '2026-12-08', '2026-12-08');
  assert.ok(await w.customer(id));
  await days(w, '2026-12-10', '2026-12-10');
  assert.equal(await w.customer(id), null);
  assert.equal(await w.ctx.store.get('customer_emails', sha('never@x.com')), null);
  await days(w, '2026-12-26', '2026-12-26');
  assert.ok(!JSON.stringify(await w.ctx.store.get('inbound', 'm1')).includes('secreto'));
  assert.ok(unsubscribeUrl(w.ctx, 'a@b.com'));
});

test('un informe atascado la semana anterior no sale junto al nuevo', async () => {
  const w = await world({ start: '2026-11-25T10:00:00Z' });
  const id = await w.signup();
  await runTick(w.ctx);
  await days(w, '2026-11-30', '2026-11-30');
  await w.patch(id, { status: 'active' });
  w.resend = () => ({ status: 403, body: { name: 'restricted_api_key' } });
  await days(w, '2026-12-07', '2026-12-13');
  w.resend = null;
  await days(w, '2026-12-14', '2026-12-15');
  assert.deepEqual(subjects(w).slice(2), ['2026-12-14 Report 2026-12-14']);
});

test('lo que devuelve captación no llega al resumen público salvo cifras', async () => {
  const w = await world({ deps: { runOutreachDay: async () => ({ sent: 2, last: 'jo@prospect.com' }) } });
  assert.deepEqual((await runTick(w.ctx)).steps.growth.outreach, { sent: 2 });
});
