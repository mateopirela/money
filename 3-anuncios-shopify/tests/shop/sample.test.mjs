import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { reset, post, get, drain, world, order, db, O, local } from './helpers.mjs';
import { suppress } from '../../src/core/db.mjs';
import { signToken } from '../../src/shop/security.mjs';

beforeEach(reset);
const ask = (store = 'northpaw.example', email = 'a@northpaw.example', extra = {}) => post('/free', { store, email, ...extra });
const link = (m) => local(m.text.match(/http\S+\/confirm\/\S+/)[0]);
const pageText = async (r) => (await r.text()).replace(/\s+/g, ' ');

test('muestra: formulario → correo → GET no arranca → POST arranca → entrega una sola vez', async () => {
  assert.equal((await ask()).status, 200);
  await drain();
  assert.equal(world.mails.length, 1);
  const l = link(world.mails[0]);
  assert.equal((await get(l)).status, 200);
  assert.equal(order().status, 'pending_confirm');
  const r = await post(l, {});
  assert.equal(r.status, 303);
  await post(l, {});
  await drain();
  const o = order();
  assert.equal(o.status, 'delivered'); assert.equal(o.result.ads.length, 2); assert.equal(world.creativeCalls.length, 1);
  assert.equal(world.mails.filter((m) => /ready/.test(m.subject)).length, 1);
  const page = await pageText(await get(local(r.headers.get('location'))));
  assert.match(page, /She takes these like a treat/); assert.doesNotMatch(page, /Headline 1\.1 <b>/); assert.doesNotMatch(page, /Replace ads you do not want/);
});

test('la respuesta es idéntica exista o no la tienda, y otra persona no recibe la muestra ajena', async () => {
  const first = await pageText(await ask()); await drain(); await post(link(world.mails[0]), {}); await drain();
  const n = world.mails.length;
  assert.equal(await pageText(await ask('www.northpaw.example', 'intruder@evil.example')), first);
  await drain(); assert.equal(world.mails.length, n);
  assert.equal(await pageText(await ask()), first); // la dueña recibe de nuevo su enlace
  await drain(); assert.equal(world.mails.length, n + 1); assert.match(world.mails.at(-1).text, /\/o\//);
  suppress('no@thanks.example', 'unsubscribe');
  assert.equal(await pageText(await ask('other.example', 'no@thanks.example')), first);
  await drain(); assert.equal(world.mails.length, n + 1);
});

test('dos personas piden la misma tienda: solo la primera que confirma la obtiene', async () => {
  await ask('northpaw.example', 'a@a.example'); await ask('northpaw.example', 'b@b.example'); await drain();
  const [a, b] = world.mails.map(link);
  assert.equal((await post(a, {})).status, 303); assert.equal((await post(b, {})).status, 409);
  await drain(); assert.equal(world.researchCalls.length, 1);
});

test('tope diario global: lo que pasa del tope queda para mañana, no se pierde', async () => {
  process.env.SAMPLE_DAILY_CAP = '1';
  for (const s of ['one', 'two']) await ask(`${s}.example`, `x@${s}.example`);
  await drain(); for (const m of [...world.mails]) assert.equal((await post(link(m), {})).status, 303);
  await drain(); assert.equal(world.researchCalls.length, 1);
  assert.ok(db().prepare("SELECT 1 FROM jobs WHERE kind='order.produce' AND status='queued' AND run_after>?").get(new Date().toISOString().slice(0, 10) + 'T23:59'));
});

test('límites, origen ajeno, enlaces falsos o caducados y direcciones internas', async () => {
  assert.equal((await post('/free', { store: 'a.example', email: 'a@a.example' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/free', { store: 'a.example', email: 'a@a.example' }, { origin: 'null' })).status, 403);
  for (const s of ['127.0.0.1', 'localhost', 'http://169.254.169.254/', 'foo.internal', '']) assert.equal((await ask(s)).status, 422, s);
  assert.equal((await post('/free', { x: 'y'.repeat(40_000) })).status, 413);
  await ask(); const o = order();
  assert.equal((await get(`/confirm/${signToken('confirm', o.id, -5)}`)).status, 410);
  assert.equal((await get(`/confirm/${signToken('order', o.id)}`)).status, 404); // un token de otro uso no sirve
  assert.equal((await get(`/o/${signToken('confirm', o.id, 60)}`)).status, 404);
  const same = { 'x-forwarded-for': '9.9.9.9' }; let last;
  for (let i = 0; i < 7; i++) last = await post('/free', { store: `s${i}.example`, email: `u${i}@s.example` }, same);
  assert.equal(last.status, 429);
});

test('sin proveedor de correo la muestra se apaga y lo dice', async () => {
  process.env.RESEND_API_KEY = '';
  try { assert.equal((await ask()).status, 503); assert.match(await (await get('/free')).text(), /open soon/); } finally { process.env.RESEND_API_KEY = 're_x'; }
});

test('muestra interna para un prospecto: se produce y no manda ningún correo', async () => {
  const at = new Date().toISOString();
  db().prepare("INSERT INTO prospects(id,store_domain,stage,created_at,updated_at) VALUES('pr_1','northpaw.example','qualified',?,?)").run(at, at);
  const { enqueue } = await import('../../src/core/jobs.mjs'); enqueue('sample.internal', { prospectId: 'pr_1' }); await drain();
  assert.equal(order().status, 'delivered'); assert.equal(world.mails.length, 0);
  assert.equal(db().prepare("SELECT stage FROM prospects WHERE id='pr_1'").get().stage, 'sampled');
  await ask(); assert.equal(O.domainSamples('northpaw.example')[0].status, 'pending_confirm'); // no gasta la muestra de la dueña
});
