import test from 'node:test';
import assert from 'node:assert/strict';
import { fresh, ad, OPEN, DAY, req, u } from './helpers.mjs';

fresh();
const { analyse, takeaways, hookOf } = await import('../../src/growth/analysis.mjs');
const { nicheBy } = await import('../../src/growth/niches.mjs');
const { refreshReport, reportFor } = await import('../../src/growth/reports.mjs');
const { growthRoutes, growthSitemap } = await import('../../src/growth/routes.mjs');
const { kvSet } = await import('../../src/growth/store.mjs');
const dogs = nicheBy('dog-supplements');
const many = (n, o = () => ({})) => Array.from({ length: n }, (_, i) => ad(i, o(i)));

test('sample drops duplicates, off-topic ads and caps each advertiser', () => {
  const ads = [...many(5), ad(0), ad(50, { body: 'Leather sofa', link_url: 'https://sofa.com' }), ad(51, { is_active: false }), ...Array.from({ length: 9 }, (_, i) => ad(`z${i}`, { page_id: 'big', body: `Dog treat ${'abcdefghi'[i]}` }))];
  const r = analyse(ads, dogs, OPEN);
  assert.equal(r.sample, 8); assert.equal(r.advertisers, 6); assert.equal(r.enough, false);
});
test('numbers are right and carry no brand or copy', () => {
  const r = analyse(many(40, (i) => (i < 10 ? { display_format: 'video', images: [], videos: ['v'], start_date: new Date(OPEN - 10 * DAY).toISOString() } : {})), dogs, OPEN);
  assert.equal(r.enough, true); assert.equal(r.formats.video.pct, 25); assert.equal(r.medianDays, 90); assert.equal(r.longRun, 75);
  assert.doesNotMatch(JSON.stringify(r), /Shop|shop\d|chews number/);
});
test('a weak hook group is never presented as a finding', () => {
  const r = analyse(many(40, (i) => (i < 5 ? { body: `Is your dog sore today ${i}?`, start_date: new Date(OPEN - 400 * DAY).toISOString() } : {})), dogs, OPEN);
  assert.ok(!takeaways(r).some((t) => /median of 400/.test(t)));
  assert.equal(hookOf(ad(1, { body: 'Get 20% off today' })), 'offer');
});
test('page exists only with a large, recent sample; a bad refresh keeps the good report', async () => {
  const get = (p) => growthRoutes(req('GET'), u(p));
  assert.equal((await get('/ideas/dog-supplements')).status, 404);
  await refreshReport('dog-supplements', async () => many(10));
  assert.equal((await get('/ideas/dog-supplements')).status, 404);
  assert.ok(!growthSitemap().some((x) => /ideas/.test(x.loc)));
  await refreshReport('dog-supplements', async (q) => many(20).map((a) => ({ ...a, ad_archive_id: q + a.ad_archive_id, page_id: q + a.page_id })));
  await refreshReport('dog-supplements', async () => []);
  const r = await get('/ideas/dog-supplements');
  assert.equal(r.status, 200); assert.match(r.body, /80 live US ads/); assert.match(r.body, /application\/ld\+json/); assert.doesNotMatch(r.body, /Shop \d|style="/);
  assert.ok(growthSitemap().some((x) => x.loc.endsWith('/ideas/dog-supplements')));
  assert.match((await get('/ideas/feed.xml')).body, /<item>/);
  kvSet('growth:report:dog-supplements', { ...reportFor('dog-supplements'), sampledAt: new Date(Date.now() - 80 * DAY).toISOString() });
  assert.equal((await get('/ideas/dog-supplements')).status, 404);
  assert.equal((await get('/ideas/nope')).status, 404); assert.equal(await get('/other'), null);
});
