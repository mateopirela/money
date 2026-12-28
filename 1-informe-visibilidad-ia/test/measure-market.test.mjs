// Con quién se compara, qué se hace con lo dudoso y a dónde se conecta la lectura de webs.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeCtx, seedBusinesses, seedStudy } from './helpers.mjs';
import { get, insert, update } from '../src/db.mjs';
import { normalizeVertical, questionsFor } from '../src/questions.mjs';
import { ensureListings, comparables } from '../src/measure/market.mjs';
import { unlistedNames } from '../src/measure/names.mjs';
import { analyzeStudy } from '../src/measure/analyze.mjs';
import { auditSite } from '../src/measure/audit.mjs';
import { buildReport, renderReport } from '../src/measure/report.mjs';
import { proposeFixes } from '../src/measure/fixes.mjs';
import { pinnedFetch, usesProxy } from '../src/measure/pinned.mjs';
import { safeFetch } from '../src/measure/safefetch.mjs';
import { createContext } from '../src/ops/context.mjs';

const MAPS = 'treg.google.serp.maps', EXTRACT = 'treg.web.extract';
const place = (name, x = {}) => ({ name, place_id: `g-${name}`, city: 'Boise', region: 'Idaho', website: `https://${name.toLowerCase().replace(/\W/g, '')}.example/`, category: 'Dental implants provider', review_count: 90, rating: 4.8, ...x });
const RIVALS = ['Snakebend Oral Surgery', 'Treasure Bench Implants', 'Foothill Perio', 'Owyhee Dental', 'Sawtooth Implant Center'];

test('servicio: una sola forma, con sus preguntas propias', () => {
  for (const v of ['dental implant', ' Dental  Implants ', 'DENTAL IMPLANTS', 'Implants']) assert.equal(normalizeVertical(v), 'dental implants', v);
  assert.equal(normalizeVertical('HVAC Repair'), 'HVAC repair');
  assert.equal(normalizeVertical(undefined), '');
  assert.match(questionsFor({ vertical: 'Dental Implant', city: 'Boise', state: 'ID' })[2], /All-on-4/);
});

test('ciudad nueva: se buscan competidores antes de medir, a cuenta del cliente y sin crear prospectos', async () => {
  const { ctx, calls } = makeCtx({ treg: { [MAPS]: () => ({ places: [place('Boise Bench Clinic'), ...RIVALS.map((n) => place(n))] }) } });
  const own = insert(ctx.db, 'businesses', { place_id: 'g-Boise Bench Clinic', name: 'Boise Bench Clinic', city: 'Boise', state: 'ID', vertical: 'dental implants', raw_json: '{"source":"checkout"}', created_at: 'x' });
  const o = { vertical: 'dental implant', city: 'Boise', state: 'ID', businessId: own, customer: 'cust_1' };
  assert.equal(await ensureListings(ctx, o), 5);
  assert.equal(get(ctx.db, 'SELECT COUNT(*) AS n FROM prospects').n, 0);
  assert.ok(calls.length && calls.every((c) => c.opts.customer === 'cust_1'));
  const n = calls.length;
  assert.equal(await ensureListings(ctx, o), 5);
  assert.equal(calls.length, n); // ya buscada
});

test('pocos resultados: búsqueda amplia, y las fichas de otro servicio también cuentan', async () => {
  const near = ['Meridian', 'Nampa', 'Eagle', 'Boise', 'Kuna'];
  const { ctx } = makeCtx({ treg: { [MAPS]: ({ body }) => ({ places: / near | area|top rated/.test(body.q) ? RIVALS.map((n, i) => place(n, { city: near[i], category: 'Cosmetic dentist' })) : [] }) } });
  insert(ctx.db, 'businesses', { place_id: 'g-Owyhee Dental', name: 'Owyhee Dental', city: 'Boise', state: 'ID', vertical: 'dental implants', created_at: 'x' });
  assert.equal(await ensureListings(ctx, { vertical: 'porcelain veneers', city: 'Boise', state: 'ID', customer: 'cust_1' }), 5);
  assert.equal(comparables(ctx, { vertical: 'Porcelain Veneer', city: 'boise', state: 'ID' }).length, 5);
  assert.equal(get(ctx.db, 'SELECT COUNT(*) AS n FROM prospects').n, 0);
});

test('los compradores guardados no pasan por una ciudad ya buscada', async () => {
  const { ctx, calls } = makeCtx({ treg: { [MAPS]: () => ({ places: [] }) } });
  for (const n of RIVALS) insert(ctx.db, 'businesses', { name: n, city: 'Boise', state: 'ID', vertical: 'dental implants', raw_json: '{"source":"checkout"}', created_at: 'x' });
  await ensureListings(ctx, { vertical: 'dental implants', city: 'Boise', state: 'ID', customer: 'cust_1' });
  assert.ok(calls.length > 0);
});

const LIST = '### 1. Sagebrush Oral Surgery\n4.9 (210 reviews). 12 Main St, Tampa.\n\n### 2. Harbor Implant Center\nGood.\n\n- **Sedation Dentistry**: 4.5 reviews\n- **Bone Grafting**: ask first. (813) 555-0100\n- **Cost and Financing** 4.2';
test('nombres que se repiten fuera de la lista: solo los fiables', () => {
  const { ctx } = makeCtx();
  const known = seedBusinesses(ctx).map((id) => get(ctx.db, 'SELECT * FROM businesses WHERE id=?', id));
  const probes = (text, n = 10) => Array.from({ length: n }, (_, i) => ({ question_idx: i % 3, answer: text }));
  assert.deepEqual(unlistedNames(probes(LIST), known, { city: 'Tampa', state: 'FL' }), [{ name: 'Sagebrush Oral Surgery', answers: 10 }]);
  assert.deepEqual(unlistedNames(probes('1. **Sagebrush Oral Surgery** is great\n2. **Sedation Dentistry** helps\n- **Lantern Family Dentistry** too'), known, { city: 'Tampa', state: 'FL' }).map((x) => x.name), ['Sagebrush Oral Surgery']);
  assert.deepEqual(unlistedNames(probes(LIST, 2), known, { city: 'Tampa', state: 'FL' }), []);
});

test('informe con pocos comparables: lo dice y no afirma que nadie salió', async () => {
  const { ctx } = makeCtx({ treg: { [EXTRACT]: () => ({}) } });
  const ids = seedBusinesses(ctx);
  const { studyId } = seedStudy(ctx, { ids, questions: 3, text: () => LIST });
  const html = renderReport(ctx, await buildReport(ctx, { businessId: ids[0], studyId, kind: 'full' }));
  assert.match(html, /We found only 3 other businesses/);
  assert.match(html, /Sagebrush Oral Surgery, in 30 answers/);
  assert.doesNotMatch(html, /none of them was named|None of the businesses/);
});

test('las respuestas dudosas salen del denominador y, si son muchas, no hay conclusión', async () => {
  const { ctx } = makeCtx({ treg: { [EXTRACT]: () => ({}) } });
  const ids = seedBusinesses(ctx);
  // Gulf Smiles: `doubt` de cada 10 respuestas en duda y 3 claras a favor.
  const run = async (doubt) => {
    const { studyId } = seedStudy(ctx, { ids, questions: 10, text: (n) => (n % 10 < doubt ? 'Gulf Smile is known in town for implants.' : n % 10 > 6 ? '1. **Gulf Smiles** has a good team.' : 'Ask your own dentist for a referral.') });
    const a = analyzeStudy(ctx, studyId).businesses.find((b) => b.business.id === ids[3]);
    const r = await buildReport(ctx, { businessId: ids[3], studyId, kind: 'full' });
    return { a, html: renderReport(ctx, r) };
  };
  const few = await run(1);
  assert.deepEqual([few.a.mentioned, few.a.total, few.a.unsure, few.a.conclusive], [30, 90, 10, true]);
  assert.equal(few.a.byEngine[0].total, 45);
  assert.match(few.html, /30 of 90/);
  assert.match(few.html, /In 10 of the 100 answers we could not tell .* left out of the percentage/);
  assert.doesNotMatch(few.html, /neither way/);
  const many = await run(3);
  assert.equal(many.a.conclusive, false);
  assert.match(many.html, /<h1>This result is <em>not conclusive/);
});

test('informe mensual: servicio del estudio y arreglos nuevos, pendientes o hechos', async () => {
  const { ctx } = makeCtx({ treg: { [EXTRACT]: () => ({}) } });
  const pages = { blocked: true };
  ctx.lookup = async () => [{ address: '93.184.216.34' }];
  ctx.fetch = async (u) => new Response(u.endsWith('robots.txt') ? (pages.blocked ? 'User-agent: OAI-SearchBot\nDisallow: /' : 'User-agent: *\nAllow: /') : `<title>Harbor Implant Center</title><h1>Harbor Implant Center</h1><p>${'We place crowns with care for people in town. '.repeat(20)}</p><p>We offer monthly payment plans for people who want to spread the cost.</p>`);
  const ids = seedBusinesses(ctx);
  const customer = insert(ctx.db, 'customers', { email: 'a@b.example', plan: 'monthly', status: 'active', access_token: 't', created_at: 'x' });
  const month = async () => {
    const { studyId } = seedStudy(ctx, { ids });
    update(ctx.db, 'studies', studyId, { vertical: 'porcelain veneers' });
    const r = await buildReport(ctx, { businessId: ids[0], studyId, kind: 'monthly', customerId: customer });
    return { r, d: JSON.parse(r.data_json), fixes: await proposeFixes(ctx, r.id) };
  };
  const one = await month();
  assert.equal(one.d.audit.facts.vertical, 'porcelain veneers');
  assert.doesNotMatch(JSON.stringify(one.fixes), /dental implants/);
  const faq = one.fixes.find((f) => f.kind === 'faq');
  update(ctx.db, 'fixes', faq.id, { status: 'applied', applied_at: '2027-01-13T00:00:00Z' });
  pages.blocked = false;
  const two = await month();
  const state = Object.fromEntries(two.fixes.map((f) => [f.kind, [f.status, JSON.parse(f.content_json).state]]));
  assert.deepEqual(state.faq, ['applied', 'done']);
  assert.deepEqual(state.gbp, ['proposed', 'pending']);
  assert.equal(two.d.audit.findings.find((f) => f.id === 'no_local_schema').status, 'pending');
  assert.ok(two.d.previous.resolved.some((t) => /ChatGPT search/.test(t)));
  const html = renderReport(ctx, two.r);
  assert.match(html, /Still pending/); assert.match(html, /Done: we found these last time/);
});

test('la web escrita se revisa en el informe pero no pasa a la ficha; el texto de esquema no se contradice', async () => {
  const { ctx } = makeCtx({ treg: { [EXTRACT]: () => ({}) } });
  ctx.lookup = async () => [{ address: '93.184.216.34' }];
  const seen = [];
  ctx.fetch = async (u) => { seen.push(u); return new Response('<h1>Hi</h1>'); };
  const ids = seedBusinesses(ctx);
  update(ctx.db, 'businesses', ids[0], { website: null, domain: null });
  const { studyId } = seedStudy(ctx, { ids });
  const r = await buildReport(ctx, { businessId: ids[0], studyId, kind: 'full', website: 'https://typed.example/' });
  assert.ok(seen.includes('https://typed.example/'));
  assert.equal(get(ctx.db, 'SELECT website FROM businesses WHERE id=?', ids[0]).website, null);
  const f = JSON.parse(r.data_json).audit.findings.find((x) => x.id === 'no_local_schema');
  assert.match(f.evidence, /found no schema\.org data in JSON-LD\.$/);
});

test('una página citada hostil no bloquea el servidor', async () => {
  for (const x of ['[', 'a.a.a.', 'Lantern Row Dental ']) {
    const { ctx } = makeCtx({ treg: { [EXTRACT]: () => ({}) } });
    ctx.lookup = async () => [{ address: '93.184.216.34' }];
    ctx.fetch = async (u) => new Response(u.includes('blog') ? `<h1>x</h1><p>${x.repeat(100_000 / x.length)}</p>` : 'x');
    const { ids, studyId } = seedStudy(ctx);
    ctx.db.prepare('UPDATE probes SET sources_json=?').run(JSON.stringify([{ url: 'https://blog.example/top', label: 'Top 10 implant dentists' }]));
    const t = performance.now();
    const a = await auditSite(ctx, get(ctx.db, 'SELECT * FROM businesses WHERE id=?', ids[0]), { studyId });
    assert.ok(performance.now() - t < 200, `${x}: ${Math.round(performance.now() - t)} ms`);
    assert.equal(a.facts.cited[0].present, null); // demasiado larga para afirmar que falta
  }
});

// ---------- Conexión a la IP comprobada ----------

const listen = (server) => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port)));

test('la conexión va a la IP validada aunque el DNS cambie, con el nombre en Host', async (t) => {
  const server = http.createServer((req, res) => { res.setHeader('x-host', req.headers.host); res.end('hola'); });
  t.after(() => server.close());
  const port = await listen(server);
  // Este nombre no existe en ningún DNS: solo puede llegar por la dirección dada.
  const r = await pinnedFetch(`http://no-existe.invalid:${port}/`, { addresses: [{ address: '127.0.0.1', family: 4 }] });
  assert.deepEqual([r.status, await r.text(), r.headers.get('x-host')], [200, 'hola', `no-existe.invalid:${port}`]);
});

test('safeFetch en producción consulta el DNS una vez y entrega esas IP a la conexión', async (t) => {
  const { ctx } = makeCtx();
  assert.equal(createContext({ DB_PATH: ':memory:' }).fetch, globalThis.fetch);
  ctx.fetch = globalThis.fetch;
  let asked = 0;
  ctx.lookup = async () => { asked++; return [{ address: asked === 1 ? '93.184.216.34' : '127.0.0.1' }]; };
  let used;
  t.mock.method(https, 'request', (_url, o) => { o.lookup('rebind.example', { all: true }, (_e, list) => { used = list; }); throw new Error('fin'); });
  const old = process.env.NODE_USE_ENV_PROXY;
  delete process.env.NODE_USE_ENV_PROXY;
  t.after(() => { if (old !== undefined) process.env.NODE_USE_ENV_PROXY = old; });
  await assert.rejects(safeFetch(ctx, 'https://rebind.example/'), /fin/);
  assert.deepEqual([used, asked], [[{ address: '93.184.216.34', family: 4 }], 1]);
  assert.equal(usesProxy('https:', { HTTPS_PROXY: 'http://p' }), false);
  assert.equal(usesProxy('https:', { HTTPS_PROXY: 'http://p', NODE_USE_ENV_PROXY: '1' }), true);
});

test('HTTPS con IP fija: exige certificado del nombre pedido', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pin-'));
  let pair;
  try {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'k'), '-out', join(dir, 'c'), '-days', '2', '-subj', '/CN=good.example', '-addext', 'subjectAltName=DNS:good.example'], { stdio: 'ignore' });
    pair = { key: readFileSync(join(dir, 'k')), cert: readFileSync(join(dir, 'c')) };
  } catch { return t.skip('falta openssl'); } finally { rmSync(dir, { recursive: true, force: true }); }
  const server = https.createServer(pair, (req, res) => res.end(req.socket.servername));
  t.after(() => server.close());
  const port = await listen(server), o = { addresses: [{ address: '127.0.0.1', family: 4 }], tls: { ca: pair.cert } };
  assert.equal(await (await pinnedFetch(`https://good.example:${port}/`, o)).text(), 'good.example');
  await assert.rejects(pinnedFetch(`https://bad.example:${port}/`, o), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
  await assert.rejects(pinnedFetch(`https://good.example:${port}/`, { ...o, tls: {} }), /self-signed|unable to verify/);
});
