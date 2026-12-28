import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, matcher, numbersBacked } from '../../src/engine/report.mjs';
import { renderReportEmail, renderReportPage } from '../../src/engine/render.mjs';
import { fakeTreg, fx, json, testCtx } from './helpers.mjs';

const W1 = '2026-12-28'; const W2 = '2027-01-04';
const ZP = { domain: 'zestypaws.com', name: 'Zesty Paws' }; const NP = { domain: 'nativepet.com', name: 'Native Pet' };
const args = { customerId: 'cus_1', storeDomain: 'nativepet.com', rivals: [ZP] };
const LINKS = { brand: 'Rival Monday', manageUrl: 'https://r.com/m?a=1&b=2', unsubscribeUrl: 'https://r.com/u', postalAddress: '1 Main St, Austin, TX' };
async function second(over, rivals = [ZP], ctxOver = {}) {
  const ctx = Object.assign(await testCtx(fakeTreg()), ctxOver);
  await ctx.store.put('reports', `cus_1:${W1}`, await buildReport(ctx, { ...args, week: W1 }));
  ctx.clock.at = new Date(`${W2}T18:00:00Z`); ctx.fetch = fakeTreg(over).fetch;
  return { ctx, r: await buildReport(ctx, { ...args, rivals, week: W2 }) };
}
const sale = { shopify: (b) => { if (b.store !== ZP.domain) return null; const d = fx.shopify[ZP.domain](); d.rows.forEach((p, i) => { if (i % 3 === 0) { p.price = (p.price * 0.8).toFixed(2); p.price_max = (p.price_max * 0.8).toFixed(2); } }); return d; } };
const valid = (r) => { const ids = new Set(r.rivals.flatMap((x) => x.changes.map((c) => c.id))); assert.ok(r.actions.length <= 3); for (const a of r.actions) assert.ok(a.changeIds.length && a.changeIds.every((i) => ids.has(i))); };

test('primera semana: línea base útil', async () => {
  const ctx = await testCtx(fakeTreg());
  const r = await buildReport(ctx, { customerId: 'cus_9', storeDomain: ZP.domain, rivals: [NP], week: W1 });
  assert.equal(r.baseline, true); assert.equal(r.quiet, false); assert.equal(r.rivals[0].isFirst, true);
  assert.equal(r.rivals[0].stats.metaAds, '30+'); assert.match(r.rivals[0].positioning.text, /yours \(\$24\.97\)/);
  assert.ok(r.rivals[0].changes.some((c) => c.kind === 'long_running_ad')); assert.ok(r.rivals[0].changes.some((c) => c.kind === 'review_complaint'));
  assert.ok(r.actions.length >= 2); valid(r); assert.ok(r.costUsd > 0);
});
test('semana sin cambios: tranquila, con algo que mirar', async () => {
  const { r } = await second();
  assert.equal(r.quiet, true); assert.equal(r.actions.length, 0); assert.ok(r.watch.text);
  assert.match(renderReportEmail(r, LINKS).text, /ONE THING WORTH WATCHING/);
});
test('rebaja: titular, acción con producto propio y rival nuevo como primera vez', async () => {
  const { r } = await second(sale, [ZP, NP]);
  assert.match(r.headline, /^Zesty Paws: 38 products cut by a median 20%/);
  assert.deepEqual(r.rivals.map((x) => x.isFirst), [false, true]); assert.equal(r.baseline, false);
  assert.match(r.actions[0].why, /your closest match by name|Your closest match by name/); valid(r);
});
test('fuente caída es un hueco, nunca "sin cambios"', async () => {
  const { r } = await second({ shopify: (b) => (b.store === ZP.domain ? json({ error: 'secreto' }, { status: 502 }) : null) });
  assert.equal(r.quiet, true); assert.match(r.rivals[0].gaps.join(), /couldn't read Zesty Paws' store catalog/); assert.match(r.headline, /what we could check/);
  const down = () => json({ topup_url: 'https://treg.to/topup' }, { status: 402, 'x-treg-error': '1' });
  const { r: b } = await second({ shopify: down, meta: down, google: down, trustpilot: down });
  assert.equal(b.quiet, false); assert.equal(b.blind, true); assert.match(b.headline, /couldn't read/);
  assert.doesNotMatch(JSON.stringify(b) + renderReportEmail(b, LINKS).html, /topup|treg/i);
});
test('Claude: se acepta el pulido limpio y se descarta el que inventa cifras o enlaces', async () => {
  const w = (f) => ({ writeWithClaude: async (ctx, { input }) => { const d = JSON.parse(input); return { headline: f(d.headline), actions: d.actions.map((a) => ({ title: f(a.title), why: a.why })) }; } });
  const { r: ok } = await second(sale, [ZP], w((s) => `${s} now`)); assert.match(ok.headline, / now$/);
  for (const bad of [(s) => `${s} and 73 more`, (s) => `${s} in half`, (s) => `${s} https://evil.com`]) {
    const { r } = await second(sale, [ZP], w(bad)); assert.match(r.headline, /worth a look$|median 20%$/); assert.doesNotMatch(JSON.stringify(r.actions), /73|half|evil/);
  }
  assert.equal(numbersBacked('cut 20% to $1,299.50', 'now 1299.5, 20%'), true); assert.equal(numbersBacked('doubled', '20'), false);
});
test('parecidos: respeta público y no cruza tamaños muy distintos', () => {
  const m = matcher(['Probiotic for Cats', 'Hip Joint Chews for Dogs', 'Calming Chews for Dogs', 'Omega Oil for Dogs', 'Dental Powder for Dogs', 'Turkey Broth for Dogs'].map((title, i) => ({ handle: `h${i}`, title, url: 'https://a.com', price: 20, priceMax: 20, available: true, type: '', tags: [] })));
  assert.equal(m('Hip & Joint Bites for Dogs', 25).title, 'Hip Joint Chews for Dogs');
  assert.equal(m('Probiotic Bites for Dogs', 25), null); assert.equal(m('Hip & Joint Bites for Dogs', 90), null); assert.equal(m('Garden Hose', 20), null);
});
test('texto ajeno escapado y enlaces solo https, en correo y página', async () => {
  const { r } = await second(sale);
  const evil = '<img src=x onerror=alert(1)>"';
  Object.assign(r.rivals[0], { name: evil, gaps: [evil] }); Object.assign(r.rivals[0].changes[0], { title: evil, evidence: evil, url: 'javascript:alert(1)' });
  r.rivals[0].changes[0].items[0] = { title: evil, url: 'http://x.com' }; r.headline = `${evil}\r\nBcc: x@y.com`;
  const e = renderReportEmail(r, LINKS); const p = renderReportPage(r, LINKS);
  for (const h of [e.html, p]) { assert.ok(!h.includes('<img')); assert.ok(!h.includes('javascript:')); }
  assert.ok(!/[\r\n]/.test(e.subject)); assert.ok(!/href="http:/.test(p));
  assert.match(e.html, /Unsubscribe/); assert.match(e.html, /1 Main St/); assert.match(e.html, /m\?a=1&amp;b=2/); assert.ok(e.html.length < 100_000);
  for (const [, c] of p.matchAll(/class="([^"]+)"/g)) assert.ok(c.split(' ').every((x) => x.startsWith('rp-')));
});
