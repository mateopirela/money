import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { aggregate, brandFacts, holdReason, matcher } from '../../src/growth/facts.mjs';
import { hideBrand, NICHE_CAP_USD, nichePages, runNicheWeek } from '../../src/growth/niches.mjs';
import { normDomain } from '../../src/core/util.mjs';
import { collector, item, makeCtx, NICHE, products, snap } from './helpers.mjs';

const W1 = '2026-12-28'; const W2 = '2027-01-04';
const A = NICHE.brands[0];
const facts = (prev, cur) => brandFacts(A, prev && snap(A.domain, W1, prev), snap(A.domain, W2, cur), NICHE, new Date(`${W2}T12:00:00Z`));

test('niches.json: 6 marcas únicas y válidas por nicho, patrones que compilan', () => {
  const { niches } = JSON.parse(readFileSync(new URL('../../src/growth/niches.json', import.meta.url)));
  assert.equal(niches.filter((n) => n.start === 'active').length, 2);
  const all = niches.flatMap((n) => [...n.brands, ...n.peers].map((b) => b.domain));
  assert.equal(new Set(all).size, all.length);
  for (const n of niches) { assert.equal(n.brands.length, 6); matcher(n)({ title: 'x', price: 1 }); }
  for (const d of all) assert.equal(normDomain(d), d);
});

test('cambios: rebajas, subidas y altas; no cuenta opciones nuevas, $0 ni fuera de nicho', () => {
  const prev = products();
  const cur = products().map((p) => ({ ...p }));
  cur[0].price = 10; cur[0].priceMax = 10; // -50 %
  cur[1].price = 25; cur[1].priceMax = 25; // sube
  cur[2].price = 5; // solo se movió el mínimo: puede ser un tamaño nuevo
  Object.assign(cur[3], { price: 9, priceMax: 9, variants: 3 }); // otras opciones
  cur.push(item(90, 30), item(91, 0), item(92, 12, { title: 'Dog mug' }), item(93, 21, { title: 'Chew 4' }));
  const f = facts(prev, cur);
  assert.deepEqual(f.counts, { drops: 1, rises: 1, launches: 1 });
  assert.deepEqual([f.drops[0].from, f.drops[0].to, f.drops[0].pct], [20, 10, -50]);
});

test('no se compara un catálogo cortado, un cambio de moneda ni una semana sin foto', () => {
  assert.equal(facts(products(60), products(20)).compared, false);
  assert.equal(facts(products(), products().map((p) => ({ ...p, price: p.price * 3, priceMax: p.price * 3 }))).compared, false);
  assert.equal(facts(null, products()).compared, false);
  const cut = brandFacts(A, snap(A.domain, W1, products(), { complete: false }), snap(A.domain, W2, [...products(), item(99, 5)]), NICHE, new Date(W2));
  assert.equal(cut.counts.launches, 0);
});

test('guardas: semana pobre, sin comparación o tranquila no se publica', () => {
  const agg = (o) => ({ brands: 6, products: 100, compared: 6, drops: 3, rises: 0, launches: 0, ...o });
  assert.equal(holdReason(agg(), true), null);
  assert.equal(holdReason(agg({ brands: 3 }), false), 'few_brands');
  assert.equal(holdReason(agg({ products: 10 }), false), 'few_products');
  assert.equal(holdReason(agg({ compared: 2 }), true), 'no_comparison');
  assert.equal(holdReason(agg({ drops: 1 }), true), 'quiet_week');
  assert.equal(holdReason(agg({ compared: 0, drops: 0 }), false), null);
});

test('dos semanas seguidas: publica la base, luego los cambios, y no repite', async () => {
  const ctx = await makeCtx();
  ctx.deps.collectSnapshot = collector((d, w) => products().map((p, i) => (w === W2 && i === 0 ? { ...p, price: 10, priceMax: 10 } : p)));
  const one = await runNicheWeek(ctx);
  assert.deepEqual(one.published, ['dog-chews']);
  assert.equal(one.costUsd, 0.012);
  assert.equal(ctx.calls, 6); // el nicho en cola no gasta
  await runNicheWeek(ctx);
  assert.equal(ctx.calls, 6);
  ctx.at = new Date(`${W2}T12:30:00Z`);
  await runNicheWeek(ctx);
  const { report, previousWeek } = await nichePages(ctx, { slug: 'dog-chews', week: W2 });
  assert.equal(report.agg.drops, 6);
  assert.equal(previousWeek, W1);
  assert.equal(report.signals, undefined); // lo interno no sale
  const index = await nichePages(ctx);
  assert.deepEqual(index.paths, ['/reports', '/reports/dog-chews', `/reports/dog-chews/${W2}`, `/reports/dog-chews/${W1}`]);
});

test('una semana fallida se reintenta, con límite de intentos y sin publicar', async () => {
  const ctx = await makeCtx();
  ctx.deps.collectSnapshot = collector((d) => (d < 'brandd' ? products() : null));
  for (let i = 0; i < 6; i++) await runNicheWeek(ctx);
  assert.equal(ctx.calls, 24);
  assert.equal(await nichePages(ctx, { slug: 'dog-chews' }), null);
});

test('el tope de gasto es duro aunque cada marca salga cara', async () => {
  const ctx = await makeCtx();
  ctx.deps.collectSnapshot = collector(() => null, { costUsd: 0.008 });
  let total = 0;
  for (let i = 0; i < 5; i++) { total += (await runNicheWeek(ctx)).costUsd; for (const b of NICHE.brands) await ctx.store.delete('snapshots', `${b.domain}:${W1}`); }
  assert.ok(total <= NICHE_CAP_USD, `gastó ${total}`);
});

test('retirar una marca la quita de los totales, de las lecturas y, si quedan pocas, del aire', async () => {
  const ctx = await makeCtx();
  ctx.deps.collectSnapshot = collector(() => products());
  await runNicheWeek(ctx);
  await hideBrand(ctx, 'branda.com');
  let p = await nichePages(ctx, { slug: 'dog-chews', week: W1 });
  assert.equal(p.report.agg.brands, 5);
  assert.ok(!JSON.stringify(p.report).includes('branda.com'));
  ctx.at = new Date(`${W2}T12:30:00Z`); ctx.calls = 0;
  await runNicheWeek(ctx);
  assert.equal(ctx.calls, 5);
  await hideBrand(ctx, 'brandb.com', W1); await hideBrand(ctx, 'brandc.com', W1);
  p = await nichePages(ctx, { slug: 'dog-chews', week: W1 });
  assert.equal(p, null);
});

test('con las fixtures reales salen cifras creíbles', () => {
  const rows = (f) => JSON.parse(readFileSync(new URL(`../fixtures/shopify-${f}.json`, import.meta.url))).rows
    .map((r) => ({ handle: r.handle, title: r.title, url: r.url, price: Number(r.price), priceMax: Number(r.price_max), available: r.available, type: r.product_type, variants: r.variants }));
  const { niches } = JSON.parse(readFileSync(new URL('../../src/growth/niches.json', import.meta.url)));
  const f = ['nativepet', 'zestypaws'].map((n) => brandFacts({ domain: `${n}.com`, name: n }, null, snap(`${n}.com`, W1, rows(n)), niches[0], new Date(W1)));
  const agg = aggregate(f);
  assert.equal(agg.brands, 2);
  assert.ok(agg.products > 100 && agg.medianPrice > 20 && agg.medianPrice < 60);
});
