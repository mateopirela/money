// Presupuesto de treg, trabajos y campaña: que nada se quede colgado ni gaste lo que es de otro.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx, seedStudy } from './helpers.mjs';
import { all, get, insert, update } from '../src/db.mjs';
import { createTreg } from '../src/treg.mjs';
import { loadConfig } from '../src/config.mjs';
import { missing } from '../src/ops/context.mjs';
import { enqueue, runDueJobs } from '../src/ops/jobs.mjs';
import { campaignTick } from '../src/ops/campaign.mjs';
import { handlers } from '../src/ops/scheduler.mjs';
import { createStudy } from '../src/measure/study.mjs';
import { decideExperiment } from '../src/acquire/outreach.mjs';
import { getSetting } from '../src/acquire/util.mjs';

const reply = (status, cost, body = '{}') => new Response(body, { status, headers: cost === undefined ? {} : { 'x-treg-cost-micro': String(cost) } });
function world(env, fetch) {
  const t = makeCtx({ env });
  t.ctx.treg = createTreg({ db: t.ctx.db, config: t.ctx.config, now: t.ctx.now, fetch, sleep: async () => {} });
  t.call = (customer, maxCostUsd = 0.1) => t.ctx.treg.call('x', { body: {}, customer, maxCostUsd });
  /** Llama hasta que el tope lo impida; devuelve cuántas pasaron y con qué código paró. */
  t.drain = async (customer) => { for (let n = 0; ; n++) { try { await t.call(customer); } catch (err) { return [n, err.code]; } } };
  t.order = (customer_id, status) => insert(t.ctx.db, 'orders', { stripe_session_id: `s${Math.random()}`, kind: 'report', amount_cents: 14900, status, customer_id, created_at: t.ctx.now().toISOString() });
  t.buyer = () => insert(t.ctx.db, 'customers', { email: 'a@b.example', plan: 'report', status: 'active', access_token: `t${Math.random()}`, created_at: 'x' });
  return t;
}
const TAMPA = "'[\"dental-implants-tampa-fl\"]'";
const openTampa = (t) => t.ctx.db.prepare(`INSERT INTO settings VALUES ('campaign.opened',${TAMPA})`).run();

test('sin coste conocido cuenta la reserva entera', async () => {
  const t = world({ TREG_TOTAL_BUDGET_USD: '1' }, async () => reply(200));
  assert.equal((await t.call('house')).costMicro, 100_000);
  assert.equal(t.ctx.treg.spentUsd(), 0.1);
  let n = 0;
  const u = world({}, async () => { if (n++ === 0) throw new Error('timeout'); return reply(500, 0); });
  await assert.rejects(u.call('house'));
  assert.equal(u.ctx.treg.spentUsd(), 0.1);
  const v = world({}, async () => reply(500)); // un error con respuesta no se cobra
  await assert.rejects(v.call('house'));
  assert.equal(v.ctx.treg.spentUsd(), 0);
});

test('captación y comprobaciones no tocan el margen de los pedidos, y las comprobaciones tienen tope mensual', async () => {
  const t = world({ TREG_TOTAL_BUDGET_USD: '2', TREG_CUSTOMER_DAILY_BUDGET_USD: '100' }, async () => reply(200, 100_000));
  t.order(t.buyer(), 'paid');
  assert.deepEqual(await t.drain('check'), [15, 'customer_budget']);
  assert.deepEqual(await t.drain('house'), [5, 'total_budget']);
  assert.equal(t.ctx.treg.remainingUsd(), 0);
  const u = world({ TREG_CUSTOMER_DAILY_BUDGET_USD: '100' }, async () => reply(200, 100_000));
  await u.drain('check');
  u.advance(24 * 31);
  assert.equal((await u.drain('check'))[0], 15);
});

test('con la base agotada y varios pedidos pagados y devueltos, el siguiente pedido se mide', async () => {
  const t = world({ TREG_TOTAL_BUDGET_USD: '1', TREG_CUSTOMER_DAILY_BUDGET_USD: '1.5' }, async () => reply(200, 100_000));
  await t.drain('house');
  for (const status of ['refunded', 'failed', 'refunding', 'disputed', 'refunded']) {
    const c = t.buyer(), o = t.order(c, 'paid');
    assert.equal((await t.drain(`cust_${c}`))[0], 15, status);
    update(t.ctx.db, 'orders', o, { status });
  }
  const c = t.buyer();
  t.order(c, 'paid');
  assert.equal((await t.drain(`cust_${c}`))[0], 15);
  await assert.rejects(t.call('house'), { code: 'total_budget' });
  // Varios pedidos el mismo día del mismo cliente: el tope diario vale para cada uno.
  for (let i = 0; i < 3; i++) t.order(c, 'paid');
  assert.equal((await t.drain(`cust_${c}`))[0], 45);
});

test('sin presupuesto, el trabajo espera a mañana sin gastar intentos', async () => {
  const t = makeCtx();
  let code = 'customer_budget', runs = 0;
  const h = { x: async () => { runs++; if (code) throw Object.assign(new Error('tope'), { code }); } };
  enqueue(t.ctx, 'x');
  for (let i = 0; i < 8; i++) { await runDueJobs(t.ctx, h); await runDueJobs(t.ctx, h); t.advance(24); }
  assert.equal(runs, 8);
  assert.deepEqual({ ...get(t.ctx.db, 'SELECT status, attempts FROM jobs') }, { status: 'queued', attempts: 0 });
  code = null;
  await runDueJobs(t.ctx, h);
  assert.equal(get(t.ctx.db, 'SELECT status FROM jobs').status, 'done');
});

test('un estudio de ciudad detenido por el tope diario se retoma al día siguiente', async () => {
  const t = world({ TREG_CUSTOMER_DAILY_BUDGET_USD: '0.02' }, async () => reply(200, 2000, '{"output":{"markdown":"Harbor Implant Center in Tampa is fine for this."}}'));
  const id = createStudy(t.ctx, { kind: 'city', vertical: 'dental implants', city: 'Tampa', state: 'FL', customer: 'house', reps: 3 });
  enqueue(t.ctx, 'study.run', { studyId: id }, { dedupeKey: `study:${id}` });
  for (let i = 0; i < 25; i++) { await runDueJobs(t.ctx, handlers); t.advance(24); }
  assert.ok(get(t.ctx.db, 'SELECT completed_at FROM studies').completed_at);
});

test('un estudio a medias sin trabajo vivo no deja la campaña midiendo para siempre', async () => {
  const t = makeCtx({ env: { MARKET_CITIES: 'Tampa,FL' }, treg: { 'treg.google.serp.maps': () => ({ output: { places: [] } }) } });
  t.ctx.treg.remainingUsd = () => 5;
  openTampa(t);
  const id = createStudy(t.ctx, { kind: 'city', vertical: 'dental implants', city: 'Tampa', state: 'FL', customer: 'house', reps: 3 });
  update(t.ctx.db, 'studies', id, { status: 'partial' });
  enqueue(t.ctx, 'study.run', { studyId: id }, { dedupeKey: `study:${id}` });
  t.advance(25);
  assert.equal(await campaignTick(t.ctx), 'measuring');
  t.ctx.db.prepare("UPDATE jobs SET status='failed'").run();
  assert.equal(await campaignTick(t.ctx), 'opened');
});

function crowd(t, states) {
  const at = t.ctx.now().toISOString();
  return states.map((state, i) => {
    const touched = state === 'exhausted';
    const p = insert(t.ctx.db, 'prospects', { business_id: insert(t.ctx.db, 'businesses', { name: `B${i}`, created_at: at }), channel: 'clinic', state, touches: touched ? 3 : 0, created_at: at, updated_at: at });
    if (touched) insert(t.ctx.db, 'messages', { prospect_id: p, direction: 'out', kind: 'outreach', status: 'sent', created_at: at });
    return p;
  });
}
const mix = [...Array(40).fill('exhausted'), ...Array(20).fill('no_contact')];

test('quien no tiene contacto no ocupa sitio: se abre otra ciudad', async () => {
  const t = makeCtx({ env: { MARKET_CITIES: 'Tampa,FL;Orlando,FL' }, treg: { 'treg.google.serp.maps': () => ({ output: { places: [] } }) } });
  t.ctx.treg.remainingUsd = () => 5;
  seedStudy(t.ctx);
  openTampa(t);
  crowd(t, mix);
  assert.equal(await campaignTick(t.ctx), 'opened');
  assert.equal(getSetting(t.ctx, 'campaign.opened').length, 2);
  assert.equal(decideExperiment(t.ctx).open, true);
});

test('sin más ciudades ni contactos, el experimento se decide con los que hay', async () => {
  const t = makeCtx({ env: { MARKET_CITIES: 'Tampa,FL' } });
  t.ctx.treg.remainingUsd = () => 5;
  seedStudy(t.ctx);
  openTampa(t);
  crowd(t, mix);
  t.advance(24 * 11);
  assert.equal(decideExperiment(t.ctx).open, true);
  assert.equal(await campaignTick(t.ctx), 'all_open');
  assert.equal(decideExperiment(t.ctx).decision, 'stop');
});

test('un prospecto cuya búsqueda de contacto murió deja su sitio a uno que esperaba', async () => {
  const t = makeCtx({ env: { MARKET_CITIES: 'Tampa,FL', OUTREACH_MAX_PROSPECTS: '1' } });
  t.ctx.treg.remainingUsd = () => 5;
  const { ids } = seedStudy(t.ctx);
  openTampa(t);
  const [dead] = crowd(t, ['qualified']);
  const waiting = insert(t.ctx.db, 'prospects', { business_id: ids[0], channel: 'clinic', state: 'new', created_at: 'x', updated_at: 'x' });
  enqueue(t.ctx, 'prospect.contact', { prospectId: dead }, { dedupeKey: `contact:${dead}` });
  t.ctx.db.prepare("UPDATE jobs SET status='failed'").run();
  await campaignTick(t.ctx);
  assert.deepEqual(all(t.ctx.db, 'SELECT id, state FROM prospects ORDER BY id').map((p) => p.state), ['no_contact', 'qualified']);
  assert.ok(get(t.ctx.db, "SELECT 1 FROM jobs WHERE dedupe_key=? AND status='queued'", `contact:${waiting}`));
});

test('avisa de lo que falta: IMAP para captar y los proxies en producción', () => {
  const names = (env) => missing(loadConfig(env)).map((g) => `${g.part}:${g.name}`);
  const bare = names({ BASE_URL: 'https://app.example' });
  assert.ok(bare.includes('captación:IMAP_URL') && bare.includes('web pública:TRUSTED_PROXIES'));
  assert.ok(!names({ BASE_URL: 'https://app.example', TRUSTED_PROXIES: '1' }).some((n) => /PROXIES/.test(n)));
  assert.ok(!names({}).some((n) => /PROXIES/.test(n)));
});
