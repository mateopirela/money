import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { reset, post, get, drain, world, O, local, stripeEvent, buy, paidSession, fixture } from './helpers.mjs';
import { orderUrl } from '../../src/shop/security.mjs';

beforeEach(reset);
const page = (o) => local(orderUrl(o.id));
/** Cada producto de la tienda con sus propias reseñas: los mismos ids significan textos distintos. */
const catalog = (n) => (a) => {
  const i = (a.excludeHandles || []).length + 1;
  if (i > n) throw Object.assign(new Error('product_not_found'), { code: 'product_not_found', permanent: true });
  const b = fixture(); b.product = { ...b.product, handle: `p${i}`, title: `Product ${i}` };
  b.reviews = b.reviews.map((r) => ({ ...r, url: `https://northpaw.example/products/p${i}` })); return b;
};
async function delivered() { const { o } = await buy('monthly20'); await stripeEvent('checkout.session.completed', paidSession(o)); await drain(); return O.getOrder(o.id); }

test('si un producto no da para 20 anuncios, sigue con otros sin repetir y cada prueba apunta a su producto', async () => {
  world.ads = 8; world.research = catalog(5);
  const o = await delivered(); const { ads } = o.result;
  assert.equal(ads.length, 20); assert.equal(new Set(ads.map((a) => a.id)).size, 20); assert.equal(world.refunds.length, 0);
  assert.deepEqual(world.creativeCalls.map((c) => c.count), [10, 10, 4]); assert.equal(world.creativeCalls[2].avoid.length, 16);
  assert.deepEqual(ads.map((a) => a.evidence[0].url.at(-1)), [...'1'.repeat(8), ...'2'.repeat(8), ...'3'.repeat(4)]);
  assert.equal((await get(`${page(o)}/f/p2-ad01/4x5.png`)).status, 200);
});

test('sin más productos se entrega lo que hay y se reembolsa el resto', async () => {
  world.ads = 8; world.research = catalog(1);
  const o = await delivered();
  assert.equal(o.result.ads.length, 8); assert.deepEqual(world.refunds.map((r) => r.amount), [23940]);
});

test('una revisión por afirmación falsa quita la fuente solo en el producto del anuncio marcado', async () => {
  world.ads = 8; world.research = catalog(5); const o = await delivered();
  world.ads = 0; await post(`${page(o)}/revise`, { ad: 'p2-ad01', reason: 'claim' }); await drain();
  const [first, second] = world.creativeCalls.slice(3).map((c) => c.brief.reviews.some((r) => r.id === 'r1'));
  assert.equal(first, true); assert.equal(second, false);
});
