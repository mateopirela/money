import test from 'node:test';
import assert from 'node:assert/strict';
import { baselineChanges, diffSnapshots } from '../../src/engine/diff.mjs';

const prod = (i, o = {}) => ({ handle: `p${i}`, title: `Item ${i}`, url: `https://a.com/products/p${i}`, price: 20, priceMax: 20, available: true, type: '', tags: [], variants: 1, ...o });
const many = (n, f = () => ({})) => Array.from({ length: n }, (_, i) => prod(i, f(i)));
const snap = (at, sources) => ({ domain: 'a.com', week: at, takenAt: `${at}T10:00:00Z`, sources });
const products = (items, complete = true) => ({ products: { status: 'ok', complete, items } });
const A = '2026-12-21'; const B = '2026-12-28';
const diff = (p, c) => diffSnapshots(snap(A, p), snap(B, c));
const ad = (id, startDate, o = {}) => ({ id, url: `https://f.com/${id}`, startDate: `${startDate}T07:00:00Z`, title: `Title ${id}`, body: '', format: 'video', active: true, ...o });
const meta = (items, complete = false) => ({ metaAds: { status: 'ok', complete, items } });

test('una rebaja de 40 productos es un solo cambio', () => {
  const c = diff(products(many(60)), products(many(60, (i) => (i < 40 ? { price: 16, priceMax: 16 } : {}))));
  assert.equal(c.length, 1); assert.equal(c[0].title, '40 products cut by a median 20%');
  assert.deepEqual([c[0].severity, c[0].pct, c[0].itemCount], [3, -20, 40]);
});
test('ruido: menos de 1%, gratis, protección de envío', () => {
  const p = many(5).concat(prod('g', { title: 'Free Gift', price: 0 }), prod('s', { title: 'Shipping Protection', price: 2, priceMax: 2 }));
  const c = many(5, () => ({ price: 19.9, priceMax: 19.9 })).concat(prod('g', { title: 'Free Gift', price: 5 }), prod('s', { title: 'Shipping Protection', price: 1, priceMax: 1 }), prod('n', { title: 'Order Protection Plan' }));
  assert.deepEqual(diff(products(p), products(c)), []);
});
test('un tamaño nuevo más barato no se anuncia como rebaja', () => {
  const [c] = diff(products([prod(1, { price: 25, priceMax: 70, variants: 3 })]), products([prod(1, { price: 10, priceMax: 70, variants: 4 })]));
  assert.equal(c.severity, 1); assert.match(c.title, /starts at \$10/); assert.doesNotMatch(c.title, /cut/);
});
test('sin muestra completa no hay altas ni bajas; tampoco si el catálogo se desploma', () => {
  assert.deepEqual(diff(products(many(30)), products(many(20), false)), []);
  assert.deepEqual(diff(products(many(20), false), products(many(30))), []);
  assert.deepEqual(diff(products(many(100)), products(many(20))), []);
  assert.equal(diff(products(many(30)), products(many(28)))[0].kind, 'product_removed');
  assert.equal(diff(products(many(30)), products(many(34)))[0].title, '4 new products listed');
});
test('fuente caída: ningún cambio', () => {
  const err = { products: { status: 'error', complete: false, items: [] } };
  assert.deepEqual(diff(products(many(30)), err), []); assert.deepEqual(diff(err, products(many(30))), []);
});
test('producto renombrado de handle no es nuevo', () => {
  assert.deepEqual(diff(products([prod(1)]), products([prod(1, { handle: 'otro' })])), []);
});
test('existencias', () => {
  const c = diff(products(many(4, (i) => ({ available: i !== 0 }))), products(many(4, (i) => ({ available: i !== 1 }))));
  assert.deepEqual(c.map((x) => x.kind), ['out_of_stock', 'back_in_stock']);
});
test('un anuncio es nuevo por su fecha, y los repetidos se juntan', () => {
  const old = ad('old', '2026-11-20');
  const fresh = [1, 2, 3, 4].map((i) => ad(`n${i}`, '2026-12-26', { title: i % 2 ? 'Buy 1, Get 1 Free' : 'BOGO is on' }));
  const c = diff(meta([ad('x', '2026-12-01')]), meta([old, ...fresh]));
  assert.equal(c.length, 1); assert.equal(c[0].title, 'At least 4 new Meta ads pushing buy one, get one free'); assert.equal(c[0].severity, 3);
  assert.equal(diff(meta([]), meta(fresh, true))[0].title, '4 new Meta ads pushing buy one, get one free');
});
test('anuncio longevo solo al cruzar 60 días, y como señal', () => {
  const c = diff(meta([]), meta([ad('a', '2026-10-28'), ad('b', '2026-06-01')]));
  assert.equal(c.length, 1); assert.equal(c[0].kind, 'long_running_ad'); assert.match(c[0].title, /61 days/); assert.match(c[0].evidence, /signal, not proof/);
});
test('quejas nuevas por tema y caída de nota', () => {
  const rv = (id, date, text, rating = 1) => ({ id, url: 'https://t.com', date: `${date}T00:00:00Z`, rating, title: 'x', text });
  const c = diff({ reviews: { status: 'ok', trustScore: 4.5, total: 300, items: [rv('1', '2026-12-01', 'refund please')] } },
    { reviews: { status: 'ok', trustScore: 4, total: 310, items: [rv('1', '2026-12-01', 'refund please'), rv('2', '2026-12-24', 'I never received a refund. Mail me at a@b.com'), rv('3', '2026-12-25', 'No refund yet from them'), rv('4', '2026-12-25', 'refund was fast', 5)] } });
  assert.ok(c.some((x) => x.title === '2 new negative reviews about refunds')); assert.ok(c.some((x) => /fell from 4.5 to 4/.test(x.title)));
});
test('línea base, ids estables y sin repetir', () => {
  const s = snap(B, meta([ad('a', '2026-08-01'), ad('b', '2026-12-24')]));
  const c = baselineChanges(s);
  assert.deepEqual(new Set(c.map((x) => x.kind)), new Set(['long_running_ad', 'new_ads']));
  assert.deepEqual(diffSnapshots(null, s).map((x) => x.id), c.map((x) => x.id));
});
test('"up to 50% off" no se convierte en "50% off"', () => {
  assert.match(diff(meta([]), meta([ad('a', '2026-12-26', { title: 'Get up to 50% OFF today' })]))[0].title, /pushing up to 50% off/);
});
