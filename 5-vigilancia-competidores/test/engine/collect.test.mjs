import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSnapshot, collectWithCost, previousSnapshot, verifyMeta } from '../../src/engine/collect.mjs';
import { fakeTreg, fx, json, testCtx } from './helpers.mjs';

const go = (ctx, d = 'nativepet.com', o = {}) => collectSnapshot(ctx, d, { customerId: 'cus_1', ...o });

test('respuestas reales a Snapshot: topes, nota y sin autores', async () => {
  const t = fakeTreg(); const ctx = await testCtx(t);
  const s = (await go(ctx)).sources;
  assert.equal(s.products.items.length, 55); assert.equal(s.products.complete, true);
  assert.equal(s.metaAds.items.length, 30); assert.equal(s.metaAds.complete, false); assert.equal(s.metaAds.pageName, 'Native Pet');
  assert.equal(s.googleAds.complete, false); assert.ok(s.googleAds.items.length < 40, 'fuera los anunciantes ajenos');
  assert.equal(s.reviews.trustScore, 2.5); assert.equal(s.reviews.total, 7);
  assert.ok(!JSON.stringify(s.reviews).includes('author'));
});

test('una foto por semana, también con dos clientes a la vez', async () => {
  const t = fakeTreg(); const ctx = await testCtx(t);
  await Promise.all([go(ctx), go(ctx, 'nativepet.com', { customerId: 'cus_2' })]);
  assert.equal(t.calls.length, 4);
  assert.equal((await collectWithCost(ctx, 'nativepet.com', { customerId: 'cus_1' })).spentUsd, 0);
});

test('fallo es error y no vacío; se reintenta más tarde solo lo que falló, con tope', async () => {
  const t = fakeTreg({ google: () => json({}, { status: 502 }) }); const ctx = await testCtx(t);
  assert.equal((await go(ctx)).sources.googleAds.status, 'error');
  await go(ctx); assert.equal(t.calls.length, 4);
  for (let i = 0; i < 5; i++) { ctx.clock.at = new Date(ctx.clock.at.getTime() + 3600e3); await go(ctx); }
  assert.equal(t.calls.length, 6);
  const keys = t.calls.filter((c) => c.id.includes('google')).map((c) => c.headers['Idempotency-Key']);
  assert.equal(new Set(keys).size, 3);
});

test('tras un corte se repite con la misma clave de idempotencia', async () => {
  const keys = [];
  const t = fakeTreg({ google: (b, i) => { keys.push(i.headers['Idempotency-Key']); throw new Error('reset'); } }); const ctx = await testCtx(t);
  await go(ctx); ctx.clock.at = new Date('2026-12-28T20:00:00Z'); await go(ctx);
  assert.equal(keys.length, 4); assert.equal(new Set(keys).size, 1);
});

test('tienda que no es Shopify queda vacía; un bloqueo queda como error', async () => {
  let ctx = await testCtx(fakeTreg());
  assert.equal((await go(ctx, 'otra.com')).sources.products.status, 'empty');
  ctx = await testCtx(fakeTreg({ shopify: () => ({ rows: [], data: { meta: { warnings: ['answered 403 blocked'] } } }) }));
  assert.equal((await go(ctx, 'otra.com')).sources.products.status, 'error');
});

test('página 2 fallida deja lo leído como incompleto', async () => {
  const rows = Array.from({ length: 250 }, (_, i) => ({ handle: `h${i}`, title: `T${i}`, price: '10', price_max: '10', available: true, url: 'https://otra.com/x' }));
  const ctx = await testCtx(fakeTreg({ shopify: (b) => (b.page === 1 ? { rows } : json({}, { status: 503 })) }));
  const p = (await go(ctx, 'otra.com')).sources.products;
  assert.deepEqual([p.status, p.complete, p.items.length], ['ok', false, 250]);
});

test('buscar por nombre no acepta otra marca con el mismo nombre', async () => {
  const wrong = () => fx.meta['zestypaws.com']();
  const ctx = await testCtx(fakeTreg({ meta: (b) => (b.company_name ? wrong() : null) }));
  const m = (await go(ctx, 'otra.com', { name: 'Zesty' })).sources.metaAds;
  assert.deepEqual([m.status, m.reason, m.items.length], ['error', 'unverified', 0]);
  assert.equal(verifyMeta(wrong().output.ads, 'zestypaws.com', true).items.length, 30);
});

test('la foto previa salta una fuente que falló y usa la anterior', async () => {
  const ctx = await testCtx({});
  const put = (week, sources) => ctx.store.put('snapshots', `a.com:${week}`, { domain: 'a.com', week, takenAt: `${week}T09:00:00Z`, sources });
  await put('2026-12-14', { products: { status: 'ok', complete: true, items: [] } });
  await put('2026-12-21', { products: { status: 'error', items: [] }, reviews: { status: 'ok', items: [] } });
  const p = await previousSnapshot(ctx, 'a.com', '2026-12-21');
  assert.equal(p.sources.products.takenAt, '2026-12-14T09:00:00Z'); assert.equal(p.sources.reviews.takenAt, '2026-12-21T09:00:00Z');
});
