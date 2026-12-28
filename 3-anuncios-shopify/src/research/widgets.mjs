import { getJson, get, htmlToText, decode } from './util.mjs';

// Every raw review: { text, rating, date, verified, author, lang, incentivized, url }. `author` is only used to drop
// reviews that reveal it; it never leaves this module's callers.
const n = (v) => (v == null || v === '' ? null : Number(v));
const enc = encodeURIComponent;

const PAID = /incentiv|reward|coupon|free_product|earned|promo/i; // review_earned_for_future_purchase and the like
const judgemeHtml = (html) => html.split(/(?=<div class=["']jdgm-rev[ "'])/).filter((c) => /data-review-id=/.test(c)).map((c) => ({
  text: htmlToText(c.match(/jdgm-rev__body["'][^>]*>([\s\S]*?)<\/div>/)?.[1]), rating: n(c.match(/data-score=["'](\d)/)?.[1]), date: c.match(/datetime=["']([^"']+)/)?.[1],
  verified: /data-verified-buyer=["']true/.test(c), author: htmlToText(c.match(/jdgm-rev__author["'][^>]*>([\s\S]*?)<\/span>/)?.[1]),
  lang: c.match(/data-review-language=["']([^"']*)/)?.[1], incentivized: (c.match(/data-badge-type=["']?[\w-]+/g) || []).some((b) => PAID.test(b)) }));

const providers = {
  judgeme: {
    find: (html, shop) => (/judge\.?me|jdgm/i.test(html) && shop ? [shop] : []),
    url: (shop, id, page, low) => `https://judge.me/reviews/reviews_for_widget?url=${shop}&shop_domain=${shop}&platform=shopify&page=${page}&per_page=30&product_id=${id}${low ? '&sort_by=rating&sort_dir=asc' : ''}`,
    async page(...a) {
      const j = await getJson(this.url(...a));
      if (typeof j?.html === 'string') return { count: n(j.total_count) ?? 0, value: null, reviews: judgemeHtml(j.html) }; // shops on the older widget
      return j && { count: n(j.number_of_reviews) ?? 0, value: n(j.average_rating), reviews: (j.reviews || []).map((r) => ({
        text: htmlToText(r.body_html), rating: n(r.rating), date: r.created_at, verified: !!r.verified_buyer, author: r.reviewer_name, lang: r.language,
        incentivized: (r.transparency_badges || []).some((b) => PAID.test(b)) })) };
    },
  },
  okendo: {
    find: (html) => [...html.matchAll(/(?:subscriber_?id)["']?\s*(?:content=|[:=])\s*["']([0-9a-f]{8}-[0-9a-f-]{27})/gi)].map((m) => m[1]),
    async page(sid, id, page, low) {
      const base = `https://api.okendo.io/v1/stores/${sid}/products/shopify-${id}`;
      this.next ??= new Map();
      const key = `${sid}${id}${low}`;
      const path = page > 1 ? this.next.get(key) : null;
      if (page > 1 && !path) return null;
      const [j, agg] = await Promise.all([
        getJson(path ? `https://api.okendo.io/v1${path}` : `${base}/reviews?limit=100${low ? '&orderBy=rating%20asc' : ''}`),
        page === 1 && !low ? getJson(`${base}/review_aggregate`) : null]);
      if (!j) return null;
      if (typeof j.nextUrl === 'string' && j.nextUrl.startsWith('/')) this.next.set(key, j.nextUrl); else this.next.delete(key);
      const a = agg?.reviewAggregate || {};
      const count = n(a.reviewCount) ?? (j.reviews || []).length;
      const total = n(a.reviewRatingValuesTotal);
      return { count, value: n(a.reviewAverageValue) ?? (total && count ? total / count : null), reviews: (j.reviews || []).map((r) => ({
        text: r.body, rating: n(r.rating), date: r.dateCreated, verified: !!(r.reviewer?.isVerified ?? r.isVerified ?? r.reviewer?.verifiedStatus === 'verified-buyer'),
        author: r.reviewer?.displayName, lang: r.languageCode, incentivized: !!r.isIncentivized })) };
    },
  },
  yotpo: {
    find: (html) => [...html.matchAll(/staticw2\.yotpo\.com\/([A-Za-z0-9]{30,50})\/|yotpo[\w-]{0,20}(?:key|store_?id)["']?\s*[:=]\s*["']([A-Za-z0-9]{30,50})["']/gi)].map((m) => m[1] || m[2]),
    async page(key, id, page, low) {
      const j = await getJson(`https://api-cdn.yotpo.com/v1/widget/${key}/products/${id}/reviews.json?per_page=100&page=${page}${low ? '&sort=rating&direction=asc' : ''}`);
      const r = j?.response;
      return r && { count: n(r.bottomline?.total_review) ?? 0, value: n(r.bottomline?.average_score), reviews: (r.reviews || []).filter((x) => !x.deleted).map((x) => ({
        text: decode(x.content), rating: n(x.score), date: x.created_at, verified: !!x.verified_buyer, author: x.user?.display_name, lang: x.language,
        incentivized: !!(x.is_incentivized || x.incentive_type) })) };
    },
  },
  loox: {
    find: (html) => [...html.matchAll(/loox\.io\/widget\/([\w-]{6,20})\//g)].map((m) => m[1]),
    async page(key, id, page, low) {
      let html; try { const r = await get(`https://loox.io/widget/${key}/reviews/${id}?page=${page}${low ? '&sort=lowest_ratings' : ''}`, { tries: 2 }); if (!r.ok) return null; html = r.text(); } catch { return null; }
      const dist = html.match(/data-dist=["']([\d,]+)/)?.[1].split(',').map(Number) || [];
      const count = dist.reduce((a, b) => a + b, 0);
      const reviews = html.split(/(?=<div[^>]*\bdata-id=["'][\w-]+["'][^>]*data-rating=)/).slice(1).map((c) => ({
        text: htmlToText(c.match(/data-testid="review-[^"]*-text"[^>]*>([\s\S]*?)<\/div>/)?.[1]), rating: n(c.match(/data-rating=["'](\d)/)?.[1]),
        date: c.match(/data-time=["'](\d+)/)?.[1], verified: /verified-badge/.test(c), author: htmlToText(c.match(/-title"[^>]*>([\s\S]*?)<\/div>/)?.[1]) }));
      return { count, value: count ? dist.reduce((a, b, i) => a + b * (i + 1), 0) / count : null, reviews };
    },
  },
  stamped: {
    find: (html, shop) => (/stamped/i.test(html) && shop ? [...html.matchAll(/\b(pubkey-\w{20,40})\b/g)].map((m) => `${m[1]}|${shop}`) : []),
    async page(pair, id, page, low) { // minRating=1: otherwise shops that hide low ratings report a false 5.0
      const [key, shop] = pair.split('|');
      const j = await getJson(`https://stamped.io/api/widget/reviews?productId=${id}&apiKey=${key}&storeUrl=${shop}&take=50&page=${page}&minRating=1${low ? '&sortReviews=lowest-rating' : ''}`);
      return j && { count: n(j.total) || 0, value: n(j.rating), reviews: (j.data || []).map((r) => ({
        text: decode(r.reviewMessage), rating: n(r.reviewRating), date: r.dateCreated, verified: r.reviewVerifiedType === 2, author: r.author })) };
    },
  },
};

const clean = (html) => html.replaceAll('\\/', '/').replaceAll('\\"', '"').replaceAll('&quot;', '"');
export function detectWidgets(html, shop) {
  const h = clean(html);
  return Object.entries(providers).flatMap(([name, p]) => [...new Set(p.find(h, shop))].slice(0, 2).map((key) => ({ name, key })));
}
export async function widgetSummary(widgets, id) {
  const all = await Promise.all(widgets.map(async (w) => ({ ...w, r: await providers[w.name].page(w.key, enc(id), 1, false) })));
  const best = all.filter((x) => x.r?.count).sort((a, b) => b.r.count - a.r.count)[0];
  return best ? { count: best.r.count, value: best.r.value, source: best.name, widget: { name: best.name, key: best.key } } : null;
}
/** Newest reviews plus the lowest rated ones: doubts are what the ads have to answer. */
export async function widgetReviews(widgets, id) {
  const main = await widgetSummary(widgets, id);
  if (!main) return null;
  const { name, key } = main.widget; const p = providers[name];
  const pages = [];
  for (const low of [false, true]) {
    for (let i = 1; i <= (low ? 2 : 4); i++) {
      const r = await p.page(key, enc(id), i, low);
      if (!r?.reviews.length) break;
      pages.push(...r.reviews);
      if (pages.length > (low ? 260 : 160)) break;
    }
  }
  return { source: name, count: main.count, value: main.value, reviews: pages };
}
