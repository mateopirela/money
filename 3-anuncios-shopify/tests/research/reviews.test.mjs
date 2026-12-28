import test from 'node:test';
import assert from 'node:assert/strict';
import { brief, mockWeb, json, html } from './helpers.mjs';
import { cleanReviews, csvReviews } from '../../src/research/reviews.mjs';
import { detectWidgets, widgetReviews } from '../../src/research/widgets.mjs';
import { findObjections } from '../../src/research/objections.mjs';
import { pickFacts } from '../../src/research/facts.mjs';
import { nicheQuery, normalizeAds, patterns, hookOf } from '../../src/research/competitors.mjs';
import { ratingFrom } from '../../src/research/shopify.mjs';

const texts = (list) => cleanReviews(list.map((x) => (typeof x === 'string' ? { text: x, rating: 5 } : x))).map((r) => r.text);

test('cleaning drops whole reviews and never edits the text', () => {
  const ok = 'It doesn’t taste  like fish & my dog asks for it — 10/10!';
  assert.deepEqual(texts([ok, ok.toUpperCase(),
    'Write me at jo@mail.example if you want to know more.', 'Order #48213 never came and I am sad about it.', 'It is great for my dog. - Karen B.',
    'I am so happy with it, my name is Karen Bloom.', { text: 'I told Beatrix that this is the best one.', author: 'Beatrix K.', rating: 5 },
    'Muy buen producto, a mi perro le encanta y lo recomiendo.', 'Mein Hund liebt das und ich bin sehr zufrieden mit dem Produkt.',
    { text: 'This is a very good chew for my dog.', incentivized: true }, 'I received this product for free and it is great.', 'Good stuff', 'Too tight%2C but it is a nice one for me.']), [ok]);
});

test('CSV exports: quoting, other products, unpublished rows', () => {
  const p = { handle: 'chews', id: 7, title: 'Chews', url: 'u' }; const w = [];
  const judgeme = '\uFEFFtitle,body,rating,review_date,curated,reviewer_name,product_handle\r\nHi,"She said ""wow"",\nthen ate it",5,2026-10-02 10:00:00 UTC,ok,Ann,chews\r\nx,Spam text here now,1,,spam,Bob,chews\r\nx,A lovely bowl for cats,5,,ok,Cy,bowl\r\n';
  assert.deepEqual(csvReviews(judgeme, p, w).map((r) => [r.text, r.rating]), [['She said "wow",\nthen ate it', 5]]);
  assert.match(w[0], /1 CSV reviews belong to other products/);
  assert.equal(csvReviews('Review Content;Review Score;Product ID\nVery good for my dog;4;7', p)[0].rating, 4);
  assert.deepEqual(csvReviews('a,b\n1,2', p, w), []);
  assert.match(w.at(-1), /no review text column/);
});

test('widgets are found by their public ids and read', async (t) => {
  const uuid = '00000000-1111-4222-8333-444444444444'; const yot = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCd';
  const names = (h) => detectWidgets(h, 'np.myshopify.com').map((w) => w.name);
  assert.deepEqual(names('<script src="https:\\/\\/loox.io\\/widget\\/Ab-cDeFgHi\\/loox.1.js">'), ['loox']);
  assert.deepEqual(names(`{"okendo":{"subscriberId":"${uuid}"}}`), ['okendo']);
  assert.deepEqual(names(`//staticw2.yotpo.com/${yot}/widget.js`), ['yotpo']);
  assert.deepEqual(names('loadFeatures("okendo","yotpo","loox")'), [], 'a mention is not an install');
  mockWeb(t, [
    [/loox\.io.*page=1/, () => html(`<div data-dist="1,0,0,0,3"></div><div data-id="a1" data-rating='5' class="x"><div data-testid="review-a1-title">Mia P.<span class="verified-badge"></span></div><div data-time='1781112095765'></div><div data-testid="review-a1-text" class="t">Love it &amp; so does he</div></div>`)],
    [/stamped\.io/, (u) => (assert.match(u, /minRating=1/), json({ total: 9, rating: 4.4, data: [] }))],
    [/judge\.me.*page=1/, () => json({ total_count: 2, html: "<div><div class='jdgm-rev x' data-verified-buyer='true' data-review-id='1'><span data-score='2'></span><time datetime='2026-01-02T00:00:00Z'></time><span class='jdgm-rev__author'>Al</span><div class='jdgm-rev__body'><p>Too small for us</p></div></div><div class='jdgm-rev x' data-review-id='2'><span data-score='5'></span><div class='jdgm-rev__body'><p>Nice</p></div><div data-badge-type=review_earned_for_future_purchase></div></div></div>" })],
  ]);
  const loox = await widgetReviews([{ name: 'loox', key: 'Ab-cDeFgHi' }], 1);
  assert.deepEqual([loox.count, loox.value, loox.reviews[0].text, loox.reviews[0].verified], [4, 4, 'Love it & so does he', true]);
  const old = await widgetReviews([{ name: 'judgeme', key: 'np.myshopify.com' }], 1);
  assert.deepEqual(old.reviews.slice(0, 2).map((r) => [r.text, r.rating, r.incentivized]), [['Too small for us', 2, false], ['Nice', 5, true]]);
  assert.equal((await widgetReviews([{ name: 'stamped', key: 'pubkey-1|np.myshopify.com' }], 1)).value, 4.4);
});

const at = (id) => brief.reviews.find((r) => r.id === id).text;
test('objections pair a doubt only with someone who settles that same doubt', () => {
  const found = findObjections(brief.reviews, brief.siteFacts);
  const get = (s) => found.find((o) => o.summary.includes(s));
  assert.ok(get('really work').answerReviewIds.includes('r2'));
  assert.deepEqual(get('really work').answerFactIds, ['s1', 's9']);
  assert.deepEqual(get('expensive').answerReviewIds, ['r6'], at('r6'));
  assert.ok(get('refuse').reviewIds.includes('r4') && get('refuse').answerReviewIds[0] === 'r3');
  assert.ok(get('too big').answerReviewIds.includes('r12'));
  assert.deepEqual(get('slow').answerFactIds, ['s3']);
  assert.deepEqual(get('upset stomach').answerReviewIds, ['r14']);
  const doubted = new Set(found.flatMap((o) => o.answerReviewIds));
  for (const id of ['r4', 'r5', 'r7', 'r9', 'r13', 'r16', 'r17']) assert.ok(!doubted.has(id), `${id} is a complaint, not an answer`);
});

test('negations and mixed praise do not count', () => {
  const r = (text, rating, id) => ({ id, text, rating, scope: 'product', verified: true });
  const o = findObjections([r('The taste is awful, sorry.', 1, 'a'), r('Not too sweet at all for me.', 3, 'b'), r('Tastes great but it made me sick.', 4, 'c'), r('I wish it tasted great.', 4, 'd'), r('It tastes great every morning.', 5, 'e')]);
  assert.deepEqual([o[0].reviewIds, o[0].answerReviewIds], [['a'], ['e']]);
  assert.equal(findObjections([r('The dogs were skeptical at first and then ate.', 5, 'a')]).length, 0);
});

test('site facts: never a review, a question or a heading cut short', () => {
  const f = pickFacts([{ url: 'u', text: 'We offer a 30-day money-back guarantee.\nIs it made in the USA?\nI love that it is made with real beef.\nMade in the USA with\nWe don’t guarantee returns within 30 days.\nGreat for sore legs, made with real beef and rice' }],
    [{ text: 'Great for sore legs, made with real beef and rice. Thanks' }]);
  assert.deepEqual(f, [{ id: 's1', text: 'We offer a 30-day money-back guarantee.', url: 'u' }]);
});

test('competitors: query, noise filter, patterns from ads that lasted', () => {
  const q = (title, extra) => nicheQuery({ title, type: '', storeName: 'NorthPaw', vendor: '', ...extra });
  assert.equal(q('NorthPaw Slow Baked Turkey Dog Training Treats (4oz)'), 'dog training treats');
  assert.equal(q('4-in-1 Skincare Wand with Red Light Therapy'), 'red light therapy wand');
  assert.equal(q('Bed', { corpus: 'my dog loves it '.repeat(20) }), 'dog bed');
  assert.equal(q('The Duo', { type: 'Olive Oil' }), 'olive oil');
  const now = Date.parse('2026-12-01'); const row = (page_name, body, start_date, more) => ({ ad_archive_id: body, page_name, body, start_date, display_format: 'dco', ...more });
  const ads = normalizeAds([
    row('A', 'Is this the dog bed for you?', '2026-06-01'), row('A', 'Is this the dog bed for you?', '2026-06-01'), row('B', 'Buy this dog bed and get 20% off', '2026-11-20'),
    row('Novel', 'She went to bed and the dog was gone', '2026-01-01'), row('C', '{{product.brand}}', '2026-01-01', { title: 'Dog bed for the big ones' }), row('NorthPaw Pets', 'Our dog bed is here for you', '2026-01-01'),
    row('D', 'The dog bed that you love', '2026-01-01', { link_url: 'https://www.northpaw.example/x' })], { domain: 'northpaw.example', name: 'NorthPaw', about: 'dog bed', at: now });
  assert.deepEqual(ads.map((a) => [a.advertiser, a.daysActive, a.format]), [['C', 334, 'dynamic'], ['A', 183, 'dynamic'], ['B', 11, 'dynamic']]);
  assert.deepEqual(patterns(ads), [{ hook: 'direct benefit statement', count: 1, medianDaysActive: 334 }, { hook: 'question about the problem', count: 1, medianDaysActive: 183 }]);
  assert.equal(hookOf('DON’T BUY this one'), 'stop or avoid something');
});

test('rating belongs to this product and only if published', () => {
  const ld = (...n) => n.map((x) => `<script type="application/ld+json">${JSON.stringify(x)}</script>`).join('');
  const p = (name, v, c) => ({ '@type': 'Product', name, aggregateRating: { ratingValue: v, reviewCount: c } });
  const me = { title: 'Chews', handle: 'chews' };
  assert.deepEqual(ratingFrom(ld(p('Other', 5, 9), p('Chews', '4.71', '88')), me), { value: 4.71, count: 88, source: 'jsonld' });
  assert.equal(ratingFrom(ld(p('Other', 5, 9), p('Another', 4, 2)), me), null);
  assert.equal(ratingFrom(ld(p('Chews', 0, 0)), me), null);
});
