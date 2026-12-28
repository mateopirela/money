import assert from 'node:assert/strict';
import test from 'node:test';
import { handleGrowthRequest } from '../../src/growth/routes.mjs';
import { applyGrowthDecisions, growthMetrics } from '../../src/growth/metrics.mjs';
import { runNicheWeek } from '../../src/growth/niches.mjs';
import { partnerReport } from '../../src/growth/partners.mjs';
import { handleRequest } from '../../src/web/app.mjs';
import { collector, item, makeCtx, products } from './helpers.mjs';

const W1 = '2026-12-28'; const W2 = '2027-01-04';
const BASE = 'https://rival.example.com';
const layout = (o) => `<title>${o.title}</title>${o.noindex ? 'NOINDEX' : ''}${JSON.stringify(o.jsonLd || null)}${o.body}`;
const UA = { 'user-agent': 'Mozilla/5.0 (Macintosh) Safari/605' };
const get = async (ctx, path, headers = UA) => { const r = await handleGrowthRequest(ctx, new Request(BASE + path, { headers }), layout); return r && { status: r.status, type: r.headers.get('content-type'), text: await r.text() }; };
const post = async (ctx, path, form) => { const r = await handleGrowthRequest(ctx, new Request(BASE + path, { method: 'POST', body: new URLSearchParams(form) }), layout); return { status: r.status, text: await r.text() }; };

async function published(week2 = true) {
  const ctx = await makeCtx();
  const ads = { status: 'ok', complete: false, items: [{ id: '1', url: 'https://www.facebook.com/ads/library/?id=1', startDate: '2026-06-01T00:00:00Z', title: 'secret ad copy', active: true, format: 'video' }] };
  ctx.deps.collectSnapshot = collector((d, w) => (w === W1 ? products() : [...products().map((p, i) => (i === 0 ? { ...p, price: 10, priceMax: 10 } : p)), item(50, 9, { title: '<script>x</script>', url: 'javascript:alert(1)' })]), { ads });
  await runNicheWeek(ctx);
  if (week2) { ctx.at = new Date(`${W2}T12:30:00Z`); await runNicheWeek(ctx); }
  return ctx;
}

test('informe: cifras, enlaces a la fuente, retirada visible, llamada con origen niche y texto ajeno escapado', async () => {
  const ctx = await published();
  const r = await get(ctx, `/reports/dog-chews/${W2}`);
  assert.equal(r.status, 200);
  for (const s of ['6 price cuts and 6 new products across 6 dog chew brands', 'https://x.com/products/p0', '/reports/corrections', '/free-check?src=niche&amp;ref=dog-chews', '/?src=niche&amp;ref=dog-chews#start', 'facebook.com/ads/library/?id=1', '"@type":"Article"']) assert.ok(r.text.includes(s), s);
  assert.ok(!r.text.includes('<script>x') && !r.text.includes('javascript:') && !r.text.includes('secret ad copy') && !r.text.includes('style='));
});

test('índice, nicho, RSS y rutas que no existen', async () => {
  const ctx = await published();
  for (const p of ['/reports', '/reports/dog-chews']) assert.equal((await get(ctx, p)).status, 200);
  for (const p of ['/reports/feed.xml', '/reports/dog-chews/feed.xml']) {
    const r = await get(ctx, p);
    assert.match(r.type, /rss\+xml/); assert.equal(r.text.match(/<item>/g).length, 2);
  }
  for (const p of ['/reports/nope', '/reports/cat-treats', '/reports/dog-chews/2020-01-06', '/reports/dog-chews/x', '/other']) assert.equal(await get(ctx, p), null, p);
  const empty = await makeCtx();
  assert.match((await get(empty, '/reports')).text, /NOINDEX.*come out on Monday/s);
});

test('retirada: solo con correo de la marca y confirmando; el GET no cambia nada', async () => {
  const ctx = await published();
  const bad = await post(ctx, '/reports/corrections', { domain: 'branda.com', email: 'me@gmail.com', what: 'remove' });
  assert.equal(bad.status, 422);
  await post(ctx, '/reports/corrections', { domain: 'unlisted.com', email: 'me@unlisted.com', what: 'remove' });
  assert.equal(ctx.mails.length, 0);
  await post(ctx, '/reports/corrections', { domain: 'branda.com', email: 'me@branda.com', what: 'remove' });
  const link = new URL(ctx.mails[0].text.match(/https:\S+/)[0]);
  assert.equal((await get(ctx, link.pathname + link.search)).status, 200);
  assert.ok((await get(ctx, `/reports/dog-chews/${W2}`)).text.includes('branda.com'));
  assert.equal((await post(ctx, '/reports/corrections/confirm', { t: link.searchParams.get('t') })).status, 200);
  assert.ok(!(await get(ctx, `/reports/dog-chews/${W2}`)).text.includes('branda.com'));
  assert.equal((await post(ctx, '/reports/corrections/confirm', { t: 'nope' })).status, 410);
  ctx.deps.sendEmail = async () => ({ status: 'dry_run' });
  assert.equal((await post(ctx, '/reports/corrections', { domain: 'brandb.com', email: 'me@brandb.com' })).status, 503);
  assert.equal(ctx.alerts.at(-1).needsOwner, true);
});

test('/ads-clients: $149 solo con código válido, que viaja al alta', async () => {
  const ctx = await makeCtx();
  const ok = await get(ctx, '/ads-clients?code=ads-7k2');
  assert.ok(ok.text.includes('$149') && ok.text.includes('src=ads-client&amp;ref=ADS-7K2&amp;code=ADS-7K2'));
  const no = await get(ctx, '/ads-clients?code=<b>x');
  assert.ok(!no.text.includes('$149') && no.text.includes("isn't valid") && !no.text.includes('<b>x'));
});

test('/partners: código una vez, repetido va por correo, sin prometer pagos', async () => {
  const ctx = await makeCtx();
  const page = await get(ctx, '/partners');
  assert.match(page.text, /isn't active yet/);
  const r = await post(ctx, '/partners', { email: 'Ana@Agency.com', site: 'agency.com' });
  const code = r.text.match(/p-[0-9a-f]{10}/)[0];
  const again = await post(ctx, '/partners', { email: 'ana@agency.com', site: 'agency.com' });
  assert.ok(!again.text.includes(code) && ctx.mails[0].text.includes(code));
  assert.equal((await post(ctx, '/partners', { email: 'x', site: '' })).status, 422);
  await ctx.store.put('customers', 'c1', { source: { channel: 'partner', ref: code }, status: 'active', createdAt: ctx.now().toISOString() });
  assert.deepEqual(await partnerReport(ctx), [{ code, site: 'agency.com', payouts: 'manual_off', signups: 1, paying: 1 }]);
});

test('embudo: visitas humanas, altas por canal y coste por alta', async () => {
  const ctx = await published();
  await get(ctx, '/reports/dog-chews'); await get(ctx, '/reports/dog-chews');
  await get(ctx, '/reports/dog-chews', { 'user-agent': 'Googlebot/2.1' }); await get(ctx, '/reports/dog-chews', {});
  const at = ctx.now().toISOString();
  await ctx.store.put('customers', 'c1', { source: { channel: 'niche', ref: 'dog-chews' }, status: 'active', confirmedAt: at, createdAt: at });
  await ctx.store.put('customers', 'c2', { source: { channel: 'niche', ref: 'dog-chews' }, status: 'pending', confirmedAt: null, createdAt: at });
  await ctx.store.put('events', 'e1', { type: 'free_check', at, channel: 'niche', data: {} });
  await ctx.store.put('tregCalls', 't1', { customerId: 'niche', at, costMicro: 12000 });
  const m = await growthMetrics(ctx, 30);
  assert.deepEqual({ ...m.channels.niche, refs: undefined }, { visits: 2, freeChecks: 1, signups: 2, confirmed: 1, paid: 1, refs: undefined });
  assert.equal(m.treg.perSignupUsd, 0.006);
});

test('decisiones: sin visitas en 6 semanas se pausa y entra el siguiente; con visitas no', async () => {
  const setup = async (visit) => {
    const ctx = await published();
    for (let i = 1; i < 5; i++) await ctx.store.put('nicheReports', `dog-chews:x${i}`, { slug: 'dog-chews', week: `x${i}`, brands: [] });
    ctx.at = new Date('2027-02-15T12:00:00Z');
    if (visit) await ctx.store.put('events', 'v', { type: 'growth_visit', at: ctx.now().toISOString(), channel: 'niche', data: { ref: 'dog-chews', count: 1 } });
    await applyGrowthDecisions(ctx);
    return [(await ctx.store.get('niches', 'dog-chews')).status, (await ctx.store.get('niches', 'cat-treats')).status];
  };
  assert.deepEqual(await setup(false), ['paused', 'active']);
  assert.deepEqual(await setup(true), ['active', 'queued']);
});

test('integrado en la web real: cabeceras, mapa del sitio y rechazo de formularios de otro sitio', async () => {
  const ctx = await published();
  const r = await handleRequest(ctx, new Request(`${BASE}/reports/dog-chews/${W2}`, { headers: UA }));
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-security-policy'), /style-src 'self'/);
  assert.match(await (await handleRequest(ctx, new Request(`${BASE}/sitemap.xml`))).text(), new RegExp(`/reports/dog-chews/${W2}`));
  assert.equal((await handleRequest(ctx, new Request(`${BASE}/partners`, { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' }, body: new URLSearchParams({ email: 'a@b.com', site: 'b.com' }) }))).status, 403);
});
