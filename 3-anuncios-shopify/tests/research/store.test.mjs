import test from 'node:test';
import assert from 'node:assert/strict';
import { mockWeb, storeRoutes, html, json, brief as fixture, HIP } from './helpers.mjs';
import { db } from '../../src/core/db.mjs';
import { researchStore, sameStoreProductHandle } from '../../src/research/index.mjs';

const run = (extra) => researchStore({ storeUrl: 'northpaw.example', customerId: 'test-1', ...extra });
const rejects = (p, code, permanent) => assert.rejects(p, (e) => { assert.equal(e.code, code); assert.equal(e.permanent, permanent); return true; });
const day = (n) => new Date(Date.now() - n * 86_400_000).toISOString();
const ad = (o) => ({ ad_archive_id: String(Math.random()), page_name: 'Wagwell Labs', body: 'Is your dog slow on the stairs? Our soft chews help.', title: '', display_format: 'image', start_date: day(90), link_url: 'https://wagwell.example/', ...o });

test('full brief: sensible product, literal reviews, no names, fits the contract', async (t) => {
  db().exec('DELETE FROM kv');
  assert.equal(HIP, 20000);
  const reviews = [...fixture.reviews, { text: 'Great chews, my number is 512-555-0134 call me.', rating: 5 }, { text: 'Rover loves these and so do I, says Marigold.', rating: 5, author: 'Marigold P.' }];
  const calls = mockWeb(t, storeRoutes({ reviews, ads: [ad({}), ad({ page_name: 'NorthPaw', body: 'Our own soft chews for dogs.' })] }));
  const b = await run();
  assert.equal(b.product.handle, 'hip-joint-soft-chews'); // not the gift card, the bundle or the sold out one ranked above it
  assert.equal(b.product.title, 'Hip & Joint Soft Chews for Dogs');
  assert.deepEqual([b.product.price, b.product.compareAtPrice], [34, 40]); // of the variant in stock
  assert.equal(b.product.images[0].url, 'https://cdn.shopify.com/pouch.png');
  assert.deepEqual(new Set(b.reviews.map((r) => r.text)), new Set(fixture.reviews.map((r) => r.text)));
  assert.doesNotMatch(JSON.stringify(b), /Zed\d|Marigold|555-0134/);
  assert.deepEqual(b.rating, { value: 4.6, count: 1284, source: 'judgeme' });
  assert.deepEqual(Object.keys(b).sort(), Object.keys(fixture).sort());
  for (const k of ['store', 'product']) assert.deepEqual(Object.keys(b[k]).sort(), Object.keys(fixture[k]).sort());
  assert.deepEqual(Object.keys(b.reviews[0]).sort(), Object.keys(fixture.reviews[0]).sort());
  assert.deepEqual(b.competitorAds.map((a) => a.advertiser), ['Wagwell Labs']);
  assert.deepEqual(b.store.otherProducts, ['Gift Card', 'Starter Bundle', 'Calm Chews', 'Dental Powder']); assert.equal(b.productReviewCount, b.reviews.length);
  assert.equal(b.costUsd, 0.00145);
  assert.ok(!calls.some((u) => u.includes('trustpilot'))); // enough reviews: nothing spent on it

  const facts = b.siteFacts.map((f) => f.text);
  assert.ok(facts.includes('If your dog is not moving happier in 60 days, we refund your first bag.'));
  assert.ok(facts.includes('Made in the USA in a cGMP certified facility.'));
  assert.ok(!facts.some((f) => /reserve the right|international|Your order will arrive/.test(f)), 'legal small print or ambiguous delivery tiers');

  const paid = calls.filter((u) => u.includes('treg.to')).length;
  const again = await run({ productUrl: 'https://northpaw.example/products/hip-joint-soft-chews?variant=1' });
  assert.equal(again.costUsd, 0);
  assert.equal(calls.filter((u) => u.includes('treg.to')).length, paid, 'cached for 24 h');
});

test('competitor failure is a warning', async (t) => {
  db().exec('DELETE FROM kv');
  mockWeb(t, [[/treg\.to/, () => json({ error: 'down' }, {})].map((x, i) => (i ? () => new Response('{"error":"down"}', { status: 503 }) : x)), ...storeRoutes()]);
  const b = await run();
  assert.equal(b.competitorAds.length, 0);
  assert.match(b.warnings.join(), /Competitor ads .* could not be read/);
});

test('few reviews: Trustpilot fills in as store reviews; still too few is a permanent error', async (t) => {
  db().exec('DELETE FROM kv');
  const few = fixture.reviews.slice(0, 3);
  const tp = (rows) => [/treg\.to\/call\/crawl4ai\.trustpilot/, () => json({ rows }, { 'x-treg-cost-micro': '1350' })];
  const web = mockWeb(t, [tp([{ author: 'Zoe', text: 'Support answered the same day and sent a new bag.', rating: 5, lang: 'en' }]), ...storeRoutes({ reviews: few })]);
  await rejects(run(), 'not_enough_reviews', true);
  assert.ok(!web.some((u) => u.includes('meta-ads')), 'no money spent on competitors when the brief cannot be made');
  t.mock.restoreAll(); db().exec('DELETE FROM kv');
  const rows = ['Support answered the same day and sent a new bag.', 'The order came on time and the box was fine.', 'They were kind to me when I had a question.'].map((text) => ({ author: 'Zoe', text, rating: 5, lang: 'en', url: 'https://www.trustpilot.com/reviews/1' }));
  mockWeb(t, [tp(rows), ...storeRoutes({ reviews: few })]);
  const b = await run();
  assert.equal(b.reviews.filter((r) => r.source === 'trustpilot' && r.scope === 'store').length, 3);
  assert.equal(b.costUsd, 0.0028); assert.equal(b.productReviewCount, 3);
  t.mock.restoreAll(); db().exec('DELETE FROM kv');
  mockWeb(t, [tp([...rows, ...rows.map((r) => ({ ...r, text: `${r.text} Thank you very much.` }))]), ...storeRoutes({ reviews: [] })]);
  const none = await run(); assert.equal(none.productReviewCount, 0); assert.ok(none.reviews.length >= 5);
  t.mock.restoreAll();
  mockWeb(t, storeRoutes({ reviews: [] }));
  const csv = `title,body,rating,product_handle\n${fixture.reviews.map((r) => `x,"${r.text.replaceAll('"', '""')}",${r.rating},hip-joint-soft-chews`).join('\n')}`;
  assert.equal((await run({ reviewsCsv: csv })).reviews[0].source, 'csv');
});

test('error codes tell apart what will never work from what may work later', async (t) => {
  const only = (r) => { t.mock.restoreAll(); mockWeb(t, r); };
  only([[/example\/$/, () => html('<html>WordPress</html>')]]);
  await rejects(run(), 'not_shopify', true);
  only([[/./, () => html('blocked', 403)]]);
  await rejects(run(), 'store_unreachable', true);
  only([[/./, () => html('busy', 503)]]);
  await rejects(run(), 'store_unreachable', false);
  only([[/./, () => { throw new TypeError('fetch failed'); }]]);
  await rejects(run(), 'store_unreachable', false);
  await rejects(run({ storeUrl: 'http://127.0.0.1/' }), 'store_unreachable', true);
  only(storeRoutes());
  await rejects(run({ productUrl: 'https://northpaw.example/products/nope' }), 'product_not_found', true);
  await rejects(run({ productUrl: 'https://other.example/products/hip-joint-soft-chews' }), 'product_not_found', true);
  only([[/chews\.js$/, () => json({ id: HIP, handle: 'hip-joint-soft-chews', title: 'Hip', images: [], variants: [{ price: 100, available: true }] })], ...storeRoutes()]);
  await rejects(run({ productUrl: 'northpaw.example/products/hip-joint-soft-chews' }), 'no_product_image', true);
});

test('a CSV with ratings gives printable quotes; without ratings it gives none', async (t) => {
  const { buildMenu } = await import('../../src/creative/menu.mjs'); const { createAds } = await import('../../src/creative/index.mjs');
  const csv = (cell) => `body,rating\n${fixture.reviews.map((r) => `"${r.text.replaceAll('"', '""')}",${cell(r)}`).join('\n')}`;
  const quotes = (b) => buildMenu(b).filter((i) => i.kind === 'review');
  mockWeb(t, storeRoutes({ reviews: [] }));
  const plain = await run({ reviewsCsv: csv(() => '') }); assert.ok(plain.reviews.every((r) => r.rating === null)); assert.equal(quotes(plain).length, 0);
  const rated = await run({ reviewsCsv: csv((r) => r.rating) }); assert.ok(quotes(rated).length > 5);
  t.mock.restoreAll();
  const set = await createAds({ brief: { ...rated, siteFacts: [], product: { ...rated.product, images: fixture.product.images } }, count: 2, outDir: `${process.env.DATA_DIR}/ads` });
  assert.ok(set.ads.some((a) => a.claims.some((c) => c.support[0].kind === 'review' && rated.reviews.find((r) => r.id === c.support[0].id)?.source === 'csv')));
});

test('product handle of a link', () => {
  for (const [u, h] of [['https://northpaw.example/products/Blue-Mug?variant=1', 'blue-mug'], ['northpaw.example/collections/all/products/caf%C3%A9#x', 'café'], ['https://northpaw.example/', null], ['https://northpaw.example/products/', null], ['http://127.0.0.1/products/a', null], ['nonsense', null], [undefined, null]]) assert.equal(sameStoreProductHandle(u), h);
});
