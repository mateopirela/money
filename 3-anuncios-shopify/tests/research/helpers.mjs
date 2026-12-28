import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'research-'));
process.env.RESEARCH_RETRY_MS = '1';
process.env.HTTPS_PROXY ||= 'http://127.0.0.1:9'; process.env.NODE_USE_ENV_PROXY = '1'; // northpaw.example has no DNS; fetch itself is always mocked

export const brief = JSON.parse(readFileSync(new URL('../fixtures/brief.northpaw.json', import.meta.url)));
export const json = (body, headers = {}) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json', ...headers } });
export const html = (body, status = 200) => new Response(body, { status });

/** routes: [[regex or string, response factory]]; anything else is a 404. Returns the list of requested URLs. */
export function mockWeb(t, routes) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = String(input); calls.push(url);
    const hit = routes.find(([m]) => (typeof m === 'string' ? url === m : m.test(url)));
    return hit ? hit[1](url, init) : html('not found', 404);
  });
  return calls;
}

const S = 'https://northpaw.example';
const variant = (price = '34.00', available = true) => ({ price, available });
const item = (handle, title, extra = {}) => ({ id: handle.length * 1000, handle, title, product_type: 'Dog Supplements', variants: [variant()], images: [{ src: 'https://cdn.shopify.com/a.png', width: 1200, height: 1200 }], ...extra });
export const catalog = [
  item('gift-card', 'Gift Card'), item('starter-bundle', 'Starter Bundle'), item('calm-chews', 'Calm Chews', { variants: [variant('30.00', false)] }),
  item('dental-powder', 'Dental Powder'), item('hip-joint-soft-chews', 'Hip & Joint Soft Chews for Dogs'),
];
export const HIP = catalog[4].id;
const home = `<html><head><meta property="og:site_name" content="NorthPaw"><meta name="theme-color" content="#1f4d3a">
<script>Shopify.shop = "northpaw.myshopify.com"; Shopify.currency = {"active":"USD","rate":"1.0"};</script></head><body>cdn.shopify.com jdgm</body></html>`;
const page = `<html><body><header>nav</header><main><h1>Hip</h1><p>Made in the USA in a cGMP certified facility.</p><p>Not eligible for international returns within 30 days.</p></main></body></html>`;
export const judgeme = (reviews) => ({ number_of_reviews: 1284, average_rating: '4.60', reviews: reviews.map((r, i) => ({ body_html: `<p>${r.text}</p>`, rating: r.rating, created_at: `${r.date || '2026-10-01'}T10:00:00Z`, verified_buyer: true, reviewer_name: r.author || `Zed${i}`, transparency_badges: r.badges || [], language: null })) });

export const storeRoutes = ({ reviews = brief.reviews, ads = [] } = {}) => [
  [`${S}/`, () => html(home)],
  [/northpaw\.example\/products\.json/, () => json({ products: catalog })],
  [/northpaw\.example\/meta\.json/, () => json({ name: 'NorthPaw', currency: 'USD', myshopify_domain: 'northpaw.myshopify.com' })],
  [/northpaw\.example\/collections\.json/, () => json({ collections: [{ handle: 'best-sellers' }] })],
  [/collections\/best-sellers\/products\.json/, () => json({ products: ['gift-card', 'starter-bundle', 'calm-chews', 'hip-joint-soft-chews', 'dental-powder'].map((h) => catalog.find((p) => p.handle === h)) })],
  [`${S}/products/hip-joint-soft-chews.js`, () => json({ id: HIP, handle: 'hip-joint-soft-chews', title: 'Hip &amp; Joint Soft Chews for Dogs', type: 'Dog Supplements', vendor: 'NorthPaw',
    description: '<p>No corn, wheat, soy or artificial colors.</p><p>60 soft chews per bag.</p>', images: ['//cdn.shopify.com/pouch.png'], media: [{ media_type: 'image', src: '//cdn.shopify.com/pouch.png', width: 1200, height: 1200 }],
    variants: [{ price: 9900, compare_at_price: null, available: false }, { price: 3400, compare_at_price: 4000, available: true }] })],
  [/northpaw\.example\/products\/[\w-]+$/, () => html(page)],
  [/policies\/refund-policy/, () => html('<main><p>If your dog is not moving happier in 60 days, we refund your first bag. We reserve the right to refuse returns within 60 days.</p></main>')],
  [/policies\/shipping-policy/, () => html('<main><p>Free shipping on US orders over $50.</p><p>Your order will arrive in 5-7 business days.</p><p>Your order will arrive in 1-2 business days.</p></main>')],
  [/judge\.me\/.*page=1&.*product_id=20000/, () => json(judgeme(reviews))],
  [/treg\.to\/call\/treg\.meta-ads/, () => json({ output: { ads } }, { 'x-treg-cost-micro': '1450', 'x-treg-call-id': 'c1' })],
];
