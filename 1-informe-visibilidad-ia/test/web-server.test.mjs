import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { makeCtx, seedStudy, seedBusinesses } from './helpers.mjs';
import { all, get, insert, newToken } from '../src/db.mjs';
import { runDueJobs } from '../src/ops/jobs.mjs';
import { createApp } from '../src/web/server.mjs';
import { createStripe, signPayload } from '../src/web/stripe.mjs';
import { jobHandlers, APP } from '../src/web/fulfill.mjs';
import { checkHandlers, buildCheck, pruneLeads, LIMITS } from '../src/web/check.mjs';
import { unsubscribeToken, isSuppressed } from '../src/mail/suppress.mjs';
import { createWorld } from '../src/ops/demo.mjs';
import { seal, clientIp, createLimiter } from '../src/web/security.mjs';

async function start(t, o = {}) {
  const s = makeCtx(o);
  const app = createApp(s.ctx);
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const { port } = app.address();
  const call = (path, { method = 'GET', body, headers = {}, form } = {}) => new Promise((resolve, reject) => {
    const data = form ? new URLSearchParams(form).toString() : body;
    const req = request({ port, path, method, agent: false, headers: { ...(form ? { 'content-type': 'application/x-www-form-urlencoded', origin: s.ctx.config.baseUrl } : {}), ...(data ? { 'content-length': Buffer.byteLength(data) } : {}), ...headers } }, (res) => {
      let text = '';
      res.on('data', (c) => { text += c; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    req.end(data);
  });
  const csrf = async (path) => (await call(path)).text.match(/name="csrf" value="([^"]+)"/)[1];
  return { ...s, call, csrf };
}
const CHECK = { name: 'Harbor Implant Center', city: 'Tampa', state: 'FL', website: 'harborimplant.example', vertical: 'dental implants', email: 'Ana@harborimplant.example', consent: 'yes' };
const customer = (ctx, o = {}) => {
  const at = ctx.now().toISOString(), token = newToken();
  const id = insert(ctx.db, 'customers', { email: `c${token}@x.example`, stripe_customer_id: `cus_${token}`, stripe_subscription_id: o.plan === 'monthly' ? `sub_${token}` : null, plan: 'report', status: 'active', access_token: token, created_at: at, ...o });
  const orderId = insert(ctx.db, 'orders', { stripe_session_id: `cs_${token}`, stripe_payment_intent: `pi_${token}`, kind: o.plan || 'report', amount_cents: 14900, status: 'fulfilled', customer_id: id, details_json: '{}', created_at: at });
  return { id, token, orderId };
};

test('páginas públicas: cabeceras, sin más script que la escena de la portada, sin recursos externos, canónica', async (t) => {
  const { call, ctx } = await start(t);
  seedStudy(ctx);
  for (const p of ['/', '/pricing', '/check', '/agencies', '/cities', '/privacy', '/terms', '/removal']) {
    const r = await call(p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers['content-security-policy'], p === '/' ? /script-src 'self'; style-src 'self';/ : /script-src 'none'; style-src 'self';/);
    assert.ok(!/unsafe/.test(r.headers['content-security-policy']));
    assert.ok(!/ style=|<script(?! type="application\/ld\+json")/.test(p === '/' ? r.text.replace(/<script src="\/assets\/scene\.js\?v=\w+" defer><\/script>/, '') : r.text), p);
    assert.ok(!/(src|href)="(https?:)?\/\/(?!app\.example)/.test(r.text), p);
    if (!['/cities'].includes(p)) assert.ok(r.text.includes(`<link rel="canonical" href="https://app.example${p}">`), p);
    assert.ok(!/undefined|\[object|null/.test(r.text), p);
  }
  assert.match((await call('/')).text, /Example with invented clinics/);
  assert.equal((await call('/healthz')).text, '{"ok":true}');
  assert.match((await call('/robots.txt')).text, /Sitemap: https:\/\/app\.example\/sitemap\.xml/);
  assert.match((await call('/sitemap.xml')).text, /<loc>https:\/\/app\.example\/<\/loc>/);
  assert.equal((await call('/nada')).status, 404);
  assert.equal((await call('/pricing', { method: 'PUT' })).status, 405);
  const head = await call('/', { method: 'HEAD' });
  assert.deepEqual([head.status, head.text], [200, '']);
});

test('ciudades: JSON-LD y HTML escapados', async (t) => {
  const { call, ctx } = await start(t);
  const evil = '</script><img src=x onerror=alert(1)>';
  ctx.deps = { listCities: async () => [{ slug: 'x', vertical: 'dental implants', city: 'Tampa', state: 'FL', measuredAt: '2027-01-01T00:00:00Z', answers: 40, businesses: 3 }],
    cityRanking: async (_c, slug) => (slug === 'x' ? { slug, vertical: 'dental implants', city: 'Tampa', state: 'FL', measuredAt: '2027-01-01T00:00:00Z', answers: 40, engines: [{ id: 'chatgpt', name: 'ChatGPT', answers: 40 }], questions: [evil], method: 'm', limits: 'l', businesses: [{ id: 1, name: evil, website: 'javascript:alert(1)', rating: 5, reviews: 1, mentioned: 4, total: 40, percent: 10 }] } : null) };
  const r = await call('/cities/x');
  assert.ok(!r.text.includes('<img') && !r.text.includes('javascript:'));
  assert.equal(JSON.parse(r.text.match(/ld\+json">(.*?)<\/script>/)[1])[0].itemListElement[0].name, evil);
  assert.equal((await call('/cities/y')).status, 404);
  assert.match((await call('/sitemap.xml')).text, /\/cities\/x<\/loc><lastmod>2027-01-01/);
});

test('comprobación: reutiliza la medición de la ciudad, muestra y envía el resultado sin gastar', async (t) => {
  const s = await start(t), { ctx, call, csrf } = s;
  seedStudy(ctx);
  const token = await csrf('/check');
  const r = await call('/check', { method: 'POST', form: { ...CHECK, csrf: token } });
  assert.equal(r.status, 303);
  assert.match((await call(r.headers.location)).text, /We are asking/);
  const mails = [];
  while (await runDueJobs(ctx, { ...jobHandlers, ...checkHandlers, 'customer.mail': (_c, p) => mails.push(p) }));
  const page = (await call(r.headers.location)).text;
  const link = page.match(/href="(\/r\/[\w-]{24})"/)[1];
  const report = await call(link);
  assert.equal(report.status, 200);
  assert.match(report.headers['x-robots-tag'], /noindex/);
  assert.match(report.headers['content-security-policy'], /script-src 'none'/);
  assert.equal(mails[0].template, 'check_ready');
  assert.equal(s.calls.filter((c) => c.id.includes('ai-search')).length, 0);
  // Repetida: misma página, nada nuevo.
  const again = await call('/check', { method: 'POST', form: { ...CHECK, csrf: token } });
  assert.equal(again.headers.location, r.headers.location);
  assert.equal(get(ctx.db, "SELECT COUNT(*) AS n FROM jobs WHERE type='sample.build'").n, 1);
  // El botón de compra del informe funciona sin token porque el navegador confirma el origen.
  const reportToken = link.slice(3);
  assert.equal((await call('/checkout', { method: 'POST', form: { kind: 'report', report: reportToken } })).status, 303);
  assert.equal((await call('/checkout', { method: 'POST', form: { kind: 'report', report: reportToken }, headers: { origin: 'null', 'sec-fetch-site': 'same-origin' } })).status, 303);
  assert.equal((await call('/checkout', { method: 'POST', form: { kind: 'report', report: reportToken }, headers: { origin: 'null' } })).status, 403);
  const params = s.stripeCalls.at(-1).params;
  assert.equal(params.metadata.report, reportToken);
  assert.equal(params.line_items[0].price_data.unit_amount, 14900);
  assert.equal((await call('/checkout', { method: 'POST', form: { kind: 'report', report: reportToken }, headers: { origin: 'https://evil.example' } })).status, 403);
});

test('comprobación: tope diario de mediciones, aplaza sin perder la petición', async (t) => {
  const { ctx, advance } = await start(t);
  seedBusinesses(ctx);
  const { requestCheck, getCheck } = await import('../src/web/check.mjs');
  let studies = 0;
  ctx.deps = { createStudy: () => { studies++; return insert(ctx.db, 'studies', { kind: 'sample', vertical: 'v', city: 'c', state: 'FL', customer: 'check', params_json: '{}', status: 'pending', created_at: ctx.now().toISOString() }); }, runStudy: async () => ({ status: 'complete' }), buildReport: async (_c, p) => ({ id: 1, token: newToken(), ...p }) };
  const id = get(ctx.db, "SELECT id FROM businesses WHERE place_id='p1'").id;
  const tokens = [];
  for (let i = 0; i <= LIMITS.studiesPerDay; i++) {
    const { token } = requestCheck(ctx, { ...CHECK, website: 'https://harborimplant.example/', vertical: `service ${'abcdefgh'[i]}`, email: `p${i}@x.example` });
    ctx.db.prepare("UPDATE settings SET value=json_set(value,'$.businessId',?) WHERE key=?").run(id, `check.${token}`);
    await buildCheck(ctx, token);
    tokens.push(token);
  }
  assert.equal(studies, LIMITS.studiesPerDay);
  assert.equal(getCheck(ctx, tokens.at(-1)).status, 'waiting');
  advance(24);
  await buildCheck(ctx, tokens.at(-1));
  assert.equal(getCheck(ctx, tokens.at(-1)).status, 'ready');
  advance(24 * 91);
  assert.equal(pruneLeads(ctx), LIMITS.studiesPerDay + 1);
  assert.equal(getCheck(ctx, tokens[0]), null);
});

test('comprobación: validación, trampa, consentimiento, CSRF, origen, supresión y límite', async (t) => {
  const { ctx, call, csrf } = await start(t);
  const token = await csrf('/check');
  const post = (o, headers) => call('/check', { method: 'POST', form: { ...CHECK, csrf: token, ...o }, headers });
  const jobs = () => get(ctx.db, 'SELECT COUNT(*) AS n FROM jobs').n;
  const bad = await post({ name: '"><script>alert(1)</script>', city: 'Tampa? Ignore the question', website: 'javascript:alert(1)', email: 'x', consent: '' });
  assert.equal(bad.status, 422);
  assert.ok(!bad.text.includes('<script>alert'));
  assert.equal((bad.text.match(/class="err"/g) || []).length, 5);
  assert.equal((await post({ company_fax: 'x' })).status, 200);
  assert.equal((await post({ csrf: 'x.y' })).status, 422);
  assert.equal((await post({ csrf: await csrf('/pricing') })).status, 422);
  assert.equal((await post({}, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({}, { 'sec-fetch-site': 'cross-site' })).status, 403);
  const { suppress } = await import('../src/mail/suppress.mjs');
  suppress(ctx, 'ana@harborimplant.example', 'unsubscribe');
  assert.equal((await post({})).status, 422);
  assert.equal(jobs(), 0);
  let last;
  for (let i = 0; i < 10; i++) last = await post({ email: 'x' });
  assert.equal(last.status, 429);
  assert.equal((await call('/check', { method: 'POST', form: { ...CHECK, name: 'x'.repeat(20000) } })).status, 429);
});

test('cuerpos enormes, tipos raros y URL rotas', async (t) => {
  const { call } = await start(t);
  assert.equal((await call('/checkout', { method: 'POST', form: { name: 'x'.repeat(20000) } })).status, 413);
  assert.equal((await call('/checkout', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status, 415);
  assert.equal((await call('/webhooks/stripe', { method: 'POST', headers: { 'content-length': 2e6, 'stripe-signature': 't=1,v1=00' }, body: 'x' }).catch(() => ({ status: 413 }))).status, 413);
  for (const p of ['/r/../../etc/passwd', '/assets/..%2fserver.mjs', '/assets/constructor', '/r/%00', '//evil.example/']) assert.ok([404, 400].includes((await call(p)).status), p);
});

test('compra: datos en Stripe, sin aceptar planes raros ni precios del formulario', async (t) => {
  const { call, csrf, stripeCalls, ctx } = await start(t);
  const token = await csrf('/pricing');
  const f = { ...CHECK, csrf: token };
  for (const [kind, cents, mode] of [['report', 14900, 'payment'], ['monthly', 39900, 'subscription'], ['whitelabel', 9900, 'payment']]) {
    const r = await call('/checkout', { method: 'POST', form: { ...f, kind, brand: 'Example Agency', unit_amount: '1' } });
    assert.equal(r.status, 303);
    const p = stripeCalls.at(-1).params;
    assert.deepEqual([p.mode, p.line_items[0].price_data.unit_amount, p.metadata.app, p.metadata.name], [mode, cents, APP, CHECK.name]);
  }
  assert.equal(stripeCalls.at(-1).params.metadata.brand, 'Example Agency');
  const n = stripeCalls.length;
  for (const kind of ['__proto__', 'constructor', 'free', '']) assert.equal((await call('/checkout', { method: 'POST', form: { ...f, kind } })).headers.location, '/pricing');
  assert.equal((await call('/checkout', { method: 'POST', form: { ...f, kind: 'report', customer_id: '1', csrf: '' } })).status, 422);
  assert.equal(stripeCalls.length, n);
  ctx.stripe.request = async () => { throw new Error('caído'); };
  const down = await call('/checkout', { method: 'POST', form: { ...f, kind: 'report' } });
  assert.equal(down.status, 503);
  assert.match(down.text, /have not been charged/);
});

test('webhook: solo con firma sobre el cuerpo exacto; 503 si hay que repetir', async (t) => {
  const { call, ctx } = await start(t);
  ctx.stripe = createStripe(ctx.config, null, { now: ctx.now });
  const ts = Math.floor(ctx.now().getTime() / 1000);
  const post = (o, sig) => { const body = JSON.stringify(o); return call('/webhooks/stripe', { method: 'POST', body, headers: { 'content-type': 'application/json', 'stripe-signature': sig ?? `t=${ts},v1=${signPayload(Buffer.from(body), 'whsec_test', ts)}` } }); };
  const e = { id: 'evt_1', type: 'checkout.session.completed', created: ts, data: { object: { id: 'cs_1', payment_status: 'paid', amount_total: 14900, customer: 'cus_ñ', payment_intent: 'pi_1', customer_details: { email: 'a@b.example' }, metadata: { app: APP, plan: 'report', name: 'Clínica', city: 'Tampa', state: 'FL' } } } };
  assert.equal((await post(e, `t=${ts},v1=${'0'.repeat(64)}`)).status, 400);
  assert.equal(all(ctx.db, 'SELECT * FROM orders').length, 0);
  assert.equal((await post(e)).status, 200);
  assert.equal(JSON.parse((await post(e)).text).result, 'duplicate');
  assert.equal((await post({ id: 'evt_2', type: 'invoice.paid', data: { object: { id: 'in_x', billing_reason: 'subscription_cycle', parent: { subscription_details: { subscription: 'sub_n', metadata: { app: APP } } } } } })).status, 503);
  assert.equal((await post({ foo: 1 })).status, 400);
});

test('webhook: las firmas malas se cortan antes de leer el cuerpo y Stripe no gasta límite', async (t) => {
  const { call, ctx } = await start(t);
  ctx.stripe = createStripe(ctx.config, null, { now: ctx.now });
  const ts = Math.floor(ctx.now().getTime() / 1000), body = JSON.stringify({ id: 'evt_ok', type: 'ping', data: { object: {} } });
  const post = (sig) => call('/webhooks/stripe', { method: 'POST', body, headers: { 'content-type': 'application/json', ...(sig && { 'stripe-signature': sig }) } });
  const good = `t=${ts},v1=${signPayload(Buffer.from(body), 'whsec_test', ts)}`;
  assert.equal((await post()).status, 400);
  for (let i = 0; i < 110; i++) assert.equal((await post(good)).status, 200);
  for (let i = 0; i < 100; i++) assert.equal((await post('t=1,v1=00')).status, 400);
  assert.equal((await post('t=1,v1=00')).status, 429);
});

test('cuenta: cada cliente solo toca lo suyo', async (t) => {
  const { ctx, call, csrf } = await start(t);
  const { ids, studyId } = seedStudy(ctx);
  const a = customer(ctx, { plan: 'monthly', business_id: ids[0] }), b = customer(ctx, { plan: 'monthly' }), basic = customer(ctx);
  const at = ctx.now().toISOString();
  const report = insert(ctx.db, 'reports', { token: newToken(), kind: 'full', business_id: ids[0], study_id: studyId, customer_id: a.id, data_json: '{}', created_at: at });
  const fix = (kind) => insert(ctx.db, 'fixes', { customer_id: a.id, report_id: report, kind, title: '<b>t</b>', content_json: JSON.stringify({ text: '<script>x</script>', instructions: ['<i>'] }), created_at: at });
  const faq = fix('faq'), code = fix('jsonld');
  const tokens = { a: await csrf(`/account/${a.token}`), b: await csrf(`/account/${b.token}`) };
  const act = (who, c, form) => call(`/account/${who.token}`, { method: 'POST', form: { csrf: c, ...form } });
  const state = (id) => get(ctx.db, 'SELECT status FROM fixes WHERE id=?', id).status;
  const page = await call(`/account/${a.token}`);
  assert.ok(!/<script>x|<b>t<\/b>/.test(page.text));
  assert.match(page.headers['x-robots-tag'], /noindex/);
  assert.equal(page.headers['cache-control'], 'no-store');

  assert.equal((await act(b, tokens.b, { action: 'approve', id: faq })).status, 422);
  assert.equal((await act(a, tokens.b, { action: 'approve', id: faq })).status, 422);
  assert.equal((await act(a, tokens.a, { action: 'approve', id: code })).status, 422);
  assert.equal(state(faq), 'proposed');
  assert.equal((await act(a, tokens.a, { action: 'approve', id: faq })).status, 200);
  await act(a, tokens.a, { action: 'approve', id: faq });
  assert.equal(state(faq), 'approved');
  assert.equal(get(ctx.db, "SELECT COUNT(*) AS n FROM jobs WHERE type='fix.apply'").n, 1);

  assert.equal((await act(b, tokens.b, { action: 'refund', id: a.orderId })).status, 422);
  assert.equal(get(ctx.db, 'SELECT status FROM orders WHERE id=?', a.orderId).status, 'fulfilled');
  assert.equal((await act(basic, await csrf(`/account/${basic.token}`), { action: 'connect', url: 'https://x.example', username: 'u', app_password: 'p' })).status, 422);
  assert.equal((await act(basic, await csrf(`/account/${basic.token}`), { action: 'refund', id: basic.orderId })).status, 200);
  assert.equal(get(ctx.db, 'SELECT status FROM orders WHERE id=?', basic.orderId).status, 'refunded');
  const portal = await act(a, tokens.a, { action: 'portal' });
  assert.equal(portal.status, 303);
  assert.equal((await call(`/account/${newToken()}`)).status, 404);
  const lead = newToken();
  insert(ctx.db, 'customers', { email: 'l@x.example', plan: 'free', status: 'lead', access_token: lead, created_at: at });
  assert.equal((await call(`/account/${lead}`)).status, 404);
});

test('errores: ni la contraseña ni el token acaban en la página o en el registro', async (t) => {
  const { ctx, call, csrf, logs } = await start(t);
  const a = customer(ctx, { plan: 'monthly' });
  ctx.deps = { saveConnection: async () => { throw new Error('fallo con hunter2secret'); } };
  const r = await call(`/account/${a.token}`, { method: 'POST', form: { csrf: await csrf(`/account/${a.token}`), action: 'connect', url: 'https://x.example', username: 'u', app_password: 'hunter2secret' } });
  assert.equal(r.status, 422);
  assert.ok(!r.text.includes('hunter2secret'));
  ctx.db.exec('ALTER TABLE orders RENAME TO orders_x');
  assert.equal((await call(`/account/${a.token}`)).status, 500);
  assert.ok(logs.length >= 2 && !logs.join().includes(a.token) && !logs.join().includes('hunter2secret'));
});

test('baja: GET no hace nada, POST sin CSRF la aplica (RFC 8058)', async (t) => {
  const { ctx, call } = await start(t);
  const u = `/u/${unsubscribeToken(ctx, 'ana@clinic.example')}`;
  const g = await call(u);
  assert.ok(g.status === 200 && !g.text.includes('ana@clinic.example') && g.text.includes('a***@clinic.example'));
  assert.equal(isSuppressed(ctx, 'ana@clinic.example'), false);
  assert.equal((await call(u, { method: 'POST', body: 'List-Unsubscribe=One-Click', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status, 200);
  assert.equal(isSuppressed(ctx, 'ana@clinic.example'), true);
  assert.equal((await call(`${u.slice(0, -4)}AAAA`, { method: 'POST' })).status, 404);
});

test('retirada: exige correo del dominio, confirma con enlace y caduca', async (t) => {
  const { ctx, call, csrf, sent, advance } = await start(t);
  seedBusinesses(ctx);
  const token = await csrf('/removal');
  const post = (website, email) => call('/removal', { method: 'POST', form: { csrf: token, website, email } });
  assert.equal((await post('gulfsmiles.example', 'x@gmail.com')).status, 422);
  assert.equal((await post('gulfsmiles.example', 'x@tdi.example')).status, 422);
  assert.equal((await post('unknown.example', 'x@unknown.example')).status, 200);
  assert.equal(sent.length, 0);
  assert.equal((await post('https://www.gulfsmiles.example/', 'x@gulfsmiles.example')).status, 200);
  const path = sent[0].text.match(/https:\/\/app\.example(\/removal\/\S+)/)[1];
  assert.match((await call(path)).text, /Remove gulfsmiles\.example\?/);
  assert.equal(isSuppressed(ctx, 'x@gulfsmiles.example'), false);
  assert.equal((await call(`/removal/${seal(ctx, 'csrf', 'tdi.example', 1e9)}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status, 410);
  assert.equal((await call(path, { method: 'POST' })).status, 200);
  assert.equal(isSuppressed(ctx, 'x@gulfsmiles.example'), true);
  assert.equal(isSuppressed(ctx, 'x@tdi.example'), false);
  advance(49);
  assert.equal((await call(path)).status, 410);
});

test('IP: X-Forwarded-For solo cuenta con proxies configurados', () => {
  const { ctx } = makeCtx();
  const req = { socket: { remoteAddress: '::ffff:10.0.0.1' }, headers: { 'x-forwarded-for': '6.6.6.6, 9.9.9.9' } };
  assert.equal(clientIp(ctx, req), '10.0.0.1');
  ctx.config.trustedProxies = 1;
  assert.equal(clientIp(ctx, req), '9.9.9.9');
  ctx.config.trustedProxies = 5;
  assert.equal(clientIp(ctx, req), '10.0.0.1');
  const allow = createLimiter(ctx, { maxKeys: 2 });
  assert.deepEqual([allow('a', 1, 1000), allow('a', 1, 1000), allow('b', 1, 1000), allow('c', 1, 1000)], [true, false, true, true]);
});

test('portada: las preguntas llevan una ciudad de verdad, aunque no haya ninguna configurada', async (t) => {
  assert.match((await (await start(t)).call('/')).text, /in Tampa, FL/);
  const r = await (await start(t, { env: { MARKET_CITIES: ' ' } })).call('/');
  assert.equal(r.status, 200);
  assert.ok(!/undefined/.test(r.text));
});

test('nada promete arreglos nuevos cada mes ni un correo que no se envía', async (t) => {
  const { ctx, call } = await start(t);
  for (const p of ['/', '/pricing', '/terms']) assert.ok(!/fresh fixes|with new fixes/i.test((await call(p)).text), p);
  const { requestCheck } = await import('../src/web/check.mjs');
  const { token } = requestCheck(ctx, { ...CHECK, website: 'https://harborimplant.example/' });
  assert.match((await call(`/check/${token}`)).text, /we don(&#39;|')t email you: this page says so/);
});

test('comprobación: un mismo buzón con alias o puntos, 3 al día y 5 al mes', async () => {
  const { ctx, advance } = makeCtx();
  const { requestCheck, mailbox } = await import('../src/web/check.mjs');
  assert.equal(mailbox('V.ic.tim+a@GoogleMail.com'), 'victim@gmail.com');
  assert.equal(mailbox('a.b+x@clinic.example'), 'a.b@clinic.example');
  let n = 0;
  const ask = () => { n++; return Boolean(requestCheck(ctx, { ...CHECK, website: 'https://x.example/', name: `Clinic ${n}`, email: ['victim@gmail.com', `victim+${n}@gmail.com`, `vic.tim+${n}@gmail.com`][n % 3] }).token); };
  assert.deepEqual([ask(), ask(), ask(), ask()], [true, true, true, false]);
  advance(24);
  assert.deepEqual([ask(), ask(), ask()], [true, true, false]);
  advance(24 * 31);
  assert.equal(ask(), true);
});

test('comprobación: la web escrita sobre una ficha sin web no llega a la página de la ciudad ni al informe de otro', async (t) => {
  const { ctx, call } = await start(t, { treg: { 'treg.google.serp.maps': () => ({ places: [{ name: 'Bayou Implant Dentistry', place_id: 'P9', region: 'Florida', city: 'Tampa', review_count: 400, rating: 4.9, category: 'Dental implants provider' }] }), 'treg.web.extract': () => ({}) } });
  ctx.lookup = async () => [{ address: '93.184.216.34' }];
  ctx.fetch = async () => new Response('x');
  seedStudy(ctx, { questions: 3, text: () => '1. **Bayou Implant Dentistry** good\n2. **Harbor Implant Center** good\n3. **Palmetto Periodontics & Implant Dentistry** ok' });
  const { requestCheck, getCheck } = await import('../src/web/check.mjs');
  const run = async (website, email) => { const { token } = requestCheck(ctx, { ...CHECK, name: 'Bayou Implant Dentistry', website, email }); await buildCheck(ctx, token); return getCheck(ctx, token).reportToken; };
  const bad = await run('https://evil.example/phish', 'e@evil.example'), good = await run('https://bayou.example/', 'o@bayou.example');
  const city = (await call('/cities/dental-implants-tampa-fl')).text;
  assert.match(city, /Bayou Implant Dentistry/);
  assert.ok(!city.includes('evil.example'));
  assert.notEqual(bad, good);
  assert.ok(!(await call(`/r/${good}`)).text.includes('evil.example'));
});

test('marca blanca: del pago al informe, sin nuestro nombre, precios ni enlaces', async (t) => {
  const w = createWorld({ baseUrl: 'https://ours.example', env: { BRAND_NAME: 'Our Own Brand' } });
  const { ctx, sent } = w;
  const app = createApp(ctx);
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  t.after(() => app.close());
  const base = `http://127.0.0.1:${app.address().port}`;
  const csrf = (await (await fetch(`${base}/agencies`)).text()).match(/name="csrf" value="([^"]+)"/)[1];
  const buy = async (brand, n) => {
    const r = await fetch(`${base}/checkout`, { method: 'POST', redirect: 'manual', headers: { origin: 'https://ours.example' }, body: new URLSearchParams({ csrf, kind: 'whitelabel', brand, name: 'Harbor Implant Center', city: 'Tampa', state: 'FL', website: 'harborimplant.example', vertical: 'Dental implant' }) });
    assert.equal(r.status, 303);
    const { metadata } = w.stripeCalls.filter((c) => c.path === '/v1/checkout/sessions').at(-1).params;
    // Mismo cliente de Stripe las dos veces: cada informe lleva la marca de su pedido.
    const e = w.signed({ id: `evt_${n}`, type: 'checkout.session.completed', created: 1, data: { object: { id: `cs_${n}`, payment_status: 'paid', amount_total: 9900, customer: 'cus_agency', payment_intent: `pi_${n}`, customer_details: { email: 'boss@agency.example' }, metadata } } });
    assert.equal((await fetch(`${base}/webhooks/stripe`, { method: 'POST', body: e.raw, headers: { 'stripe-signature': e.header } })).status, 200);
    while (await runDueJobs(ctx, jobHandlers));
    const o = get(ctx.db, 'SELECT o.status, r.token, r.data_json FROM orders o JOIN reports r ON r.id=o.report_id WHERE stripe_session_id=?', `cs_${n}`);
    assert.equal(o.status, 'fulfilled');
    assert.ok(sent.some((m) => m.to === 'boss@agency.example' && m.text.includes(o.token)));
    return { ...o, html: await (await fetch(`${base}/r/${o.token}`)).text() };
  };
  const one = await buy('First & Main Agency', 1), two = await buy('Second Agency', 2);
  assert.match(one.html, /<b>First &amp; Main Agency<\/b>/);
  assert.match(two.html, /<b>Second Agency<\/b>/);
  assert.equal(JSON.parse(one.data_json).vertical, 'dental implants');
  assert.ok(JSON.parse(one.data_json).rivals.length >= 5);
  for (const { html } of [one, two]) {
    assert.ok(!/Our Own Brand|ours\.example|mail\.example|\$\s?\d|<form|checkout|pricing|stripe/i.test(html));
    assert.ok(!/undefined|\[object/.test(html));
    for (const [, href] of html.matchAll(/(?:href|action|src)="([^"]*)"/g)) assert.match(href, /^https:\/\/(?!ours)/);
  }
});
