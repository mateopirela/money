// Recorrido completo sin intervención humana, con el código real y los servicios externos simulados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../src/ops/demo.mjs';
import { tick } from '../src/ops/scheduler.mjs';
import { createApp } from '../src/web/server.mjs';
import { all, get } from '../src/db.mjs';
import { APP } from '../src/web/fulfill.mjs';

test('de una ciudad vacía a un cliente con su informe y sus arreglos', async (t) => {
  const w = createWorld({ at: '2027-01-12T15:00:00Z' }); // martes, 10:00 en Tampa
  const { ctx, sent } = w;
  const server = createApp(ctx).listen(0);
  t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const run = async (hours, step = 0.25) => { for (let h = 0; h < hours; h += step) { const r = await tick(ctx); for (const [k, v] of Object.entries(r)) if (v instanceof Error) throw new Error(`${k}: ${v.stack}`); w.advance(step); } };

  // 1. Los agentes buscan, miden, eligen, encuentran el correo y escriben.
  await run(4);
  assert.equal(get(ctx.db, "SELECT COUNT(*) AS n FROM probes WHERE status='ok'").n, 60);
  const first = sent.filter((m) => m.headers?.['List-Unsubscribe']);
  assert.ok(first.length >= 1 && first.length <= 3, `rodaje de 3 al día, salieron ${first.length}`);
  assert.equal(new Set(first.map((m) => m.to)).size, first.length);
  assert.match(first[0].text, /1 Example St/);
  assert.ok(!first.some((m) => /tinytooth|palmetto/.test(m.to)));

  // 2. Páginas públicas.
  const cities = await (await fetch(`${url}/cities`)).text();
  assert.match(cities, /dental-implants-tampa-fl/);
  const cityHtml = await (await fetch(`${url}/cities/dental-implants-tampa-fl`)).text();
  assert.match(cityHtml, /Palmetto/);
  assert.doesNotMatch(cityHtml, /Seminole Smile/); // de quien no sale no se dice nada

  // 3. Un prospecto dice que sí y otro pide la baja.
  const [yes, no] = first;
  w.reply(yes, 'Yes, please send it over.');
  if (no) w.reply(no, 'please take me off your list');
  await run(1);
  const answered = sent.find((m) => m.to === yes.to && m.inReplyTo === '<r0@' + yes.to.split('@')[1] + '>');
  const link = answered.text.match(/\/r\/([\w-]{24})/);
  assert.ok(link, 'la respuesta lleva la muestra');
  const sample = await fetch(`${url}/r/${link[1]}`);
  assert.equal(sample.status, 200);
  if (no) assert.equal(get(ctx.db, 'SELECT state FROM prospects WHERE contact_email=?', no.to).state, 'unsubscribed');

  // 4. Paga.
  const prospect = get(ctx.db, 'SELECT p.*, b.name, b.website FROM prospects p JOIN businesses b ON b.id=p.business_id WHERE contact_email=?', yes.to);
  const pay = w.signed({ id: 'evt_1', type: 'checkout.session.completed', created: Math.floor(+ctx.now() / 1000), data: { object: { id: 'cs_1', payment_status: 'paid', amount_total: 39900, currency: 'usd', customer: 'cus_1', subscription: 'sub_1', invoice: 'in_1', customer_details: { email: yes.to, name: 'Dr. Example' }, metadata: { app: APP, plan: 'monthly', name: prospect.name, city: 'Tampa', state: 'FL', website: prospect.website, vertical: 'dental implants', source: 'sample' } } } });
  const hook = () => fetch(`${url}/webhooks/stripe`, { method: 'POST', body: pay.raw, headers: { 'stripe-signature': pay.header, 'content-type': 'application/json' } });
  assert.equal((await hook()).status, 200);
  assert.equal((await hook()).status, 200); // Stripe repite avisos
  assert.equal((await fetch(`${url}/webhooks/stripe`, { method: 'POST', body: pay.raw, headers: { 'stripe-signature': 't=1,v1=00' } })).status, 400);
  await run(1);
  const orders = all(ctx.db, 'SELECT * FROM orders');
  assert.equal(orders.length, 1);
  assert.equal(orders[0].status, 'fulfilled');
  const report = get(ctx.db, 'SELECT * FROM reports WHERE id=?', orders[0].report_id);
  assert.equal(JSON.parse(report.data_json).answers, 200);
  const html = await (await fetch(`${url}/r/${report.token}`)).text();
  assert.match(html, new RegExp(prospect.name.split(' ')[0]));
  const customer = get(ctx.db, "SELECT * FROM customers WHERE plan='monthly'");
  const mail = sent.filter((m) => m.to === yes.to && m.text.includes(report.token));
  assert.equal(mail.length, 1);

  // 5. Su cuenta muestra los arreglos, y a quien ya paga no se le vuelve a vender.
  const account = await (await fetch(`${url}/account/${customer.access_token}`)).text();
  assert.match(account, /fix/i);
  const before = sent.length;
  await run(24 * 9, 1);
  assert.equal(sent.slice(before).filter((m) => m.to === yes.to && m.headers?.['List-Unsubscribe']).length, 0);
  if (no) assert.equal(sent.slice(before).filter((m) => m.to === no.to).length, 0);
  assert.equal(sent.filter((m) => m.to === 'owner@mail.example' && /Resumen semanal/.test(m.subject)).length >= 1, true);
  assert.equal(get(ctx.db, "SELECT COUNT(*) AS n FROM jobs WHERE status='failed'").n, 0);
  assert.ok(ctx.treg.spentUsd() < 1, `gasto ${ctx.treg.spentUsd()}`);
});
