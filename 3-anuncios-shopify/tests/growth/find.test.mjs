import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fresh, ad, OPEN, DAY } from './helpers.mjs';

fresh();
const { robotsAllows, roleEmails, inspectStore } = await import('../../src/growth/contact.mjs');
const { candidates, findProspects, qualify, getProspect, ownStore } = await import('../../src/growth/prospects.mjs');
const { findSignal } = await import('../../src/growth/signal.mjs');
const { nicheBy } = await import('../../src/growth/niches.mjs');
const { suppress } = await import('../../src/core/db.mjs');
const brief = JSON.parse(readFileSync(new URL('../fixtures/brief.northpaw.json', import.meta.url)));
const HEAD = '<script src="https://cdn.shopify.com/a.js"></script><script>Shopify.currency = {"active":"USD","rate":"1.0"};Shopify.country = "US";</script>';
const site = (pages, robots = '') => async (url) => { const p = new URL(url).pathname, b = p === '/robots.txt' ? robots : pages[p]; return { ok: b !== undefined, status: b === undefined ? 404 : 200, text: () => b ?? '' }; };

test('candidate filters: own US store, 60+ days, small to mid', () => {
  const c = candidates([ad(1), ad(2, { link_url: 'https://www.amazon.com/x' }), ad(3, { start_date: new Date(OPEN - 20 * DAY).toISOString() }), ad(4, { page_likes: 900000 }), ad(5, { link_url: 'https://get.shop5.com/x' })], nicheBy('dog-supplements'), OPEN);
  assert.deepEqual(c.map((x) => [x.domain, x.reject]), [['shop1.com', null], ['shop3.com', 'ads_too_recent'], ['shop4.com', 'too_big'], ['shop5.com', null]]);
  assert.equal(ownStore('https://shop.ca'), null); assert.equal(ownStore('http://127.0.0.1'), null);
});
test('robots.txt: longest rule wins', () => {
  const r = 'User-agent: *\nDisallow: /policies/\nAllow: /policies/contact-information$\nDisallow: /*?q=';
  assert.equal(robotsAllows(r, '/policies/privacy'), false); assert.equal(robotsAllows(r, '/policies/contact-information'), true);
  assert.equal(robotsAllows(r, '/s?q=1'), false); assert.equal(robotsAllows('User-agent: *\nDisallow: /', '/'), false); assert.equal(robotsAllows('User-agent: x\nDisallow: /', '/'), true);
});
test('only role addresses on the store domain; personal, foreign and hidden ones are ignored', () => {
  assert.deepEqual(roleEmails('<a href="mailto:support@s.com?x=1">a</a> jane@s.com hello@s.com info@other.com privacy@s.com <span data-cfemail="ab12">x</span>', 's.com'), ['hello@s.com', 'support@s.com']);
});
test('store inspection respects robots, no-solicitation notices and US focus', async () => {
  const get = (p, r) => inspectStore('s.com', { get: site(p, r) });
  assert.equal((await get({ '/': HEAD }, 'User-agent: *\nDisallow: /')).reject, 'robots_disallow');
  assert.equal((await get({ '/': '<html>' })).reject, 'not_shopify');
  assert.equal((await get({ '/': HEAD.replace('USD', 'CAD') })).reject, 'not_us_facing');
  assert.equal((await get({ '/': HEAD, '/pages/contact': 'hello@s.com. No solicitation please.' })).reject, 'no_solicitation_notice');
  assert.equal((await get({ '/': HEAD, '/pages/contact': 'We do not accept unsolicited pitches. hello@s.com' })).reject, 'no_solicitation_notice');
  assert.equal((await get({ '/': HEAD, '/pages/contact': 'hello@s.com' }, 'User-agent: *\nDisallow: /pages/')).reject, 'no_published_role_email');
  const ok = await get({ '/': HEAD, '/pages/contact': 'hello@s.com' }); assert.equal(ok.email, 'hello@s.com'); assert.match(ok.source, /pages\/contact$/);
});
test('signal: literal quotes, and dropped when any live ad covers the theme', () => {
  const { signal } = findSignal(brief, ['Soft chews with green-lipped mussel']);
  const all = JSON.stringify([brief.reviews, brief.siteFacts]);
  assert.ok(signal.count >= 3); assert.ok(all.includes(signal.doubt.quote)); assert.ok(all.includes(signal.answer.quote)); assert.notEqual(signal.doubt.id, signal.answer.id);
  assert.ok(findSignal(brief, ['Results in 4 weeks, worth the price. Picky dogs love the taste. Fast shipping, easy, real quality, any size, tested.']).reason);
  assert.equal(findSignal(brief, []).reason, 'no_live_ads_read');
});
test('qualify: only a `valid` address passes, and paid steps wait for the free ones', async () => {
  suppress('shop9.com', 'optout');
  const found = await findProspects('dog-supplements', { search: async () => [1, 2, 3, 9].map((i) => ad(i, { start_date: '2025-01-01T00:00:00Z' })) });
  assert.equal(found.length, 3);
  let paid = 0;
  const deps = (v, reject) => ({ inspect: async (d) => (reject ? { reject } : { email: `hello@${d}`, source: `https://${d}` }), search: async () => { paid++; return []; }, research: async () => { paid++; return brief; }, verify: async () => v });
  assert.equal((await qualify(found[0].domain, deps('valid', 'not_shopify'))).reason, 'not_shopify'); assert.equal(getProspect(found[0].id).stage, 'rejected'); assert.equal(paid, 0);
  assert.equal((await qualify(found[1].id, deps('catch_all'))).reason, 'email_catch_all'); assert.equal(getProspect(found[1].id).contact_email, null);
  assert.equal((await qualify(found[2].id, deps('valid'))).stage, 'qualified');
  assert.equal((await findProspects('dog-supplements', { search: async () => [ad(1)] })).length, 0);
});
