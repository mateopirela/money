import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../src/core/store.mjs';
import { sha, sign } from '../src/core/util.mjs';
import { handle } from '../src/web/app.mjs';

const SECRET = 's'.repeat(40), B = 'https://ex.com';
const evil = '<script>alert(1)</script>"\'&';
const row = (i, o = {}) => ({ company: `Fake ${i}`, slug: `f${i}`, ats: 'lever', site: `f${i}.com`, role: 'Support Agent', url: `https://jobs.lever.co/f${i}/1`, publishedAt: '2026-12-26T00:00:00Z', location: 'Austin, TX', remote: false, score: 50, reasons: ['r'], relatedOpenRoles: 1, openRoles: 9, tools: ['Zendesk'], why: 'w', angle: 'a', lookFor: 'Head of Support', ...o });

function setup(sale = { ok: true, reason: null, seatsLeft: 2, avg: 24 }, items = Array.from({ length: 24 }, (_, i) => row(i))) {
  const store = new MemoryStore(), calls = [], mails = [];
  const issue = items.length ? { niche: 'support', week: '2026-W53', items, stats: { boardsScanned: 1200 }, publishedAt: '2026-12-28T00:00:00Z' } : null;
  const sub = { id: 'sub_1', niche: 'support', status: 'active', startedAt: '2026-12-20T00:00:00Z', refundedAt: null };
  return {
    store, calls, mails, log() {}, now: () => new Date('2026-12-28T12:00:00Z'), env: { SITE_URL: B, LSE_SECRET: SECRET, POSTAL_ADDRESS: '1 St' },
    pipeline: { latestIssue: async (c, id) => (id === 'support' ? structuredClone(issue) : null), volume: async () => ({ weeks: 4, avg: sale.avg ?? 0 }) },
    commerce: {
      sellable: async () => sale, startCheckout: async (c, a) => { calls.push(['checkout', a]); return !a.termsAccepted ? { error: 'terms' } : sale.ok ? { url: 'https://checkout.stripe.com/x' } : { error: sale.reason }; },
      issueForToken: async (c, t) => (t === 'good' ? { sub, issue, issues: [{ week: '2026-W53' }] } : null), toCsv: () => 'a,b\r\n',
      portalUrl: async () => 'https://billing.stripe.com/x', refundFirstPayment: async () => { calls.push(['refund']); return { ok: true }; },
      handleStripeWebhook: async (c, raw, s) => { calls.push(['webhook', Buffer.from(raw).toString(), s]); return { status: 200, body: 'ok' }; },
    },
    sendEmail: async (c, m) => { mails.push(m); return { ok: true, skipped: false }; },
  };
}
const UA = { 'user-agent': 'Mozilla/5.0' };
const get = (ctx, p, method = 'GET') => handle(new Request(B + p, { method, headers: UA }), ctx);
const post = (ctx, p, body = {}, headers = { 'sec-fetch-site': 'same-origin' }) => handle(new Request(B + p, { method: 'POST', body: new URLSearchParams(body), headers: { ...UA, ...headers } }), ctx);
const dump = (s) => JSON.stringify([...s.m].map(([c, r]) => [c, [...r].filter(([id]) => !id.startsWith('count:view:'))]).filter(([, r]) => r.length));

test('todas las rutas GET responden, con CSP y sin cambiar nada', async () => {
  const ctx = setup(), id = sha('a@b.com');
  await ctx.store.put('leads', id, { email: 'a@b.com', niche: 'support', status: 'pending', pending: { nonce: 'n', niche: 'support', source: 'x' } });
  const before = dump(ctx.store), t = (p, d) => sign(SECRET, p, d);
  for (const p of ['/', '/n/support', '/n/outbound', `/confirm?token=${t('confirm', { lead: id, nonce: 'n' })}`, `/unsubscribe?token=${t('unsub', { lead: id })}`, '/list?t=good', '/list.csv?t=good', '/account?t=good', '/terms', '/privacy', '/remove', `/remove?token=${t('removal', { domain: 'b.com' })}`, '/sitemap.xml', '/robots.txt', '/healthz']) {
    const r = await get(ctx, p); assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
    assert.doesNotMatch(r.headers.get('content-security-policy'), /unsafe/);
    assert.equal(/script-src 'self'/.test(r.headers.get('content-security-policy')), p === '/', `solo la portada lleva script: ${p}`);
  }
  assert.equal(dump(ctx.store), before); assert.deepEqual(ctx.calls, []); assert.equal(ctx.mails.length, 0);
});

test('páginas firmadas: noindex, sin caché y sin referencia', async () => {
  const r = await get(setup(), '/list?t=good');
  assert.equal(r.headers.get('cache-control'), 'private, no-store'); assert.equal(r.headers.get('referrer-policy'), 'no-referrer'); assert.match(r.headers.get('x-robots-tag'), /noindex/);
  assert.equal((await get(setup(), '/list?t=bad')).status, 404); assert.equal((await get(setup(), '/account')).status, 404);
});

test('un enlace no sirve para otro propósito', async () => {
  const ctx = setup(), id = sha('a@b.com'), lead = { email: 'a@b.com', niche: 'support', status: 'pending', pending: { nonce: 'n', niche: 'support', source: 'x' } };
  await ctx.store.put('leads', id, lead);
  const unsub = sign(SECRET, 'unsub', { lead: id, nonce: 'n', domain: 'b.com' }), conf = sign(SECRET, 'confirm', { lead: id, nonce: 'n' });
  for (const [p, token] of [['/confirm', unsub], ['/remove', unsub], ['/unsubscribe', conf], ['/unsubscribe', 'x.y']]) assert.equal((await post(ctx, p, { token })).status, 404, p);
  assert.deepEqual(await ctx.store.get('leads', id), lead);
  assert.equal((await post(ctx, '/confirm', { token: conf })).status, 200);
  assert.equal((await ctx.store.get('leads', id)).status, 'active');
});

test('baja de un clic desde otro servidor (RFC 8058)', async () => {
  const ctx = setup(), id = sha('a@b.com'); await ctx.store.put('leads', id, { email: 'a@b.com', niche: 'support', status: 'active' });
  const r = await post(ctx, `/unsubscribe?token=${sign(SECRET, 'unsub', { lead: id })}`, { 'List-Unsubscribe': 'One-Click' }, {});
  assert.equal(r.status, 200); assert.equal((await ctx.store.get('leads', id)).status, 'unsubscribed');
});

test('un nombre hostil sale escapado y un enlace javascript: no sale', async () => {
  const bad = { company: evil, role: evil, why: evil, angle: evil, lookFor: evil, location: evil, tools: [evil], reasons: [evil], url: 'javascript:alert(1)', site: 'javascript:alert(1)' };
  const ctx = setup(undefined, [row(0, bad), row(1, bad), row(2, bad)]);
  for (const p of ['/n/support', '/list?t=good']) {
    const html = await (await get(ctx, p)).text();
    assert.ok(!html.includes('<script>alert')); assert.ok(html.includes('&lt;script&gt;')); assert.ok(!/href="javascript/i.test(html));
  }
  assert.ok(!(await (await post(ctx, '/remove', { email: evil, site: evil })).text()).includes('<script>alert'));
});

test('dice la verdadera razón cuando no se puede comprar', async () => {
  for (const [sale, re] of [[{ ok: false, reason: 'volume', seatsLeft: 3, avg: 12 }, /average is 12 companies, and we don&#39;t sell this list below 20/], [{ ok: false, reason: 'seats', seatsLeft: 0, avg: 24 }, /All 3 seats for this list are taken/], [{ ok: false, reason: 'stripe', seatsLeft: 3, avg: 24 }, /Payments are not switched on yet/]]) {
    const ctx = setup(sale), html = await (await get(ctx, '/n/support')).text();
    assert.match(html, re); assert.doesNotMatch(html, /action="\/checkout"/);
    const r = await post(ctx, '/checkout', { niche: 'support', terms: 'yes' }); assert.equal(r.status, 409); assert.match(await r.text(), re);
  }
  const ctx = setup(); assert.match(await (await get(ctx, '/n/support')).text(), /action="\/checkout"/);
  assert.equal((await post(ctx, '/checkout', { niche: 'support' })).status, 400);
  const ok = await post(ctx, '/checkout', { niche: 'support', terms: 'yes', source: 'google' });
  assert.equal(ok.status, 303); assert.equal(ok.headers.get('location'), 'https://checkout.stripe.com/x');
  assert.equal((await ctx.store.list('flags', { prefix: 'count:checkout:support' })).length, 1);
});

test('sin número publicado: lista de espera, noindex y fuera del mapa', async () => {
  const ctx = setup(), html = await (await get(ctx, '/n/outbound')).text();
  assert.match(html, /Join the waitlist/); assert.match(html, /noindex/);
  const map = await (await get(ctx, '/sitemap.xml')).text(); assert.ok(map.includes('/n/support')); assert.ok(!map.includes('/n/outbound'));
});

test('404, 405, origen, tipo y tamaño', async () => {
  const ctx = setup();
  for (const p of ['/nope', '/n/nope', '/constructor', '/n/']) assert.equal((await get(ctx, p)).status, 404, p);
  for (const [m, p, allow] of [['GET', '/checkout', 'POST'], ['GET', '/stripe/webhook', 'POST'], ['PUT', '/', 'GET, HEAD'], ['DELETE', '/remove', 'GET, HEAD, POST']]) { const r = await get(ctx, p, m); assert.equal(r.status, 405, p); assert.equal(r.headers.get('allow'), allow); }
  assert.equal((await post(ctx, '/subscribe', {}, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post(ctx, '/account/refund', { t: 'good' }, { origin: 'https://evil.com' })).status, 403);
  assert.equal((await post(ctx, '/account/refund', { t: 'good' }, {})).status, 403); assert.deepEqual(ctx.calls, []);
  // Navegador real desde una página con no-referrer.
  assert.equal((await post(ctx, '/account/refund', { t: 'good' }, { origin: 'null', 'sec-fetch-site': 'same-origin' })).status, 200);
  assert.equal((await post(ctx, '/subscribe', { email: 'a'.repeat(20000) })).status, 413);
  const h = await get(ctx, '/', 'HEAD'); assert.equal(h.status, 200); assert.equal(await h.text(), '');
});

test('el aviso de Stripe llega sin tocar y sin comprobar origen', async () => {
  const ctx = setup(), raw = '{"id": "evt_1",  "x":"é"}';
  const r = await handle(new Request(`${B}/stripe/webhook`, { method: 'POST', body: raw, headers: { 'stripe-signature': 't=1,v1=a' } }), ctx);
  assert.equal(r.status, 200); assert.deepEqual(ctx.calls, [['webhook', raw, 't=1,v1=a']]);
});

test('las visitas se cuentan sin datos del visitante y sin bots', async () => {
  const ctx = setup(); await get(ctx, '/n/support?utm_source=linkedin'); await handle(new Request(`${B}/n/support`, { headers: { 'user-agent': 'Googlebot' } }), ctx);
  assert.deepEqual(await ctx.store.list('flags'), [{ id: 'count:view:support:2026-12-28:linkedin', data: { n: 1 } }]);
});

test('si el correo no sale, la web no dice que mires el buzón', async () => {
  const ctx = setup(); ctx.sendEmail = async () => ({ ok: false, skipped: true, reason: 'RESEND_API_KEY missing' });
  const r = await post(ctx, '/subscribe', { email: 'a@b.com', niche: 'support' });
  assert.equal(r.status, 503); assert.doesNotMatch(await r.text(), /Check your inbox/);
});

test('formularios: tope por visitante sin guardar su IP, y otro visitante sigue pudiendo', async () => {
  const ctx = setup(), from = (ip) => post(ctx, '/checkout', { niche: 'support', terms: 'yes' }, { 'sec-fetch-site': 'same-origin', 'x-real-ip': ip });
  for (let i = 0; i < 10; i++) assert.equal((await from('203.0.113.7')).status, 303);
  assert.equal((await from('203.0.113.7')).status, 429);
  assert.equal((await from('203.0.113.8')).status, 303);
  for (let i = 0; i < 10; i++) assert.equal((await from(`2001:db8::${i + 1}`)).status, 303);
  assert.equal((await from('2001:db8:0:0:9::1')).status, 429, 'el mismo /64 es el mismo visitante');
  assert.equal((await from('2001:db8:0:1::1')).status, 303);
  assert.doesNotMatch(dump(ctx.store), /203\.0\.113/);
});
