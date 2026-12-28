import { treg } from '../core/treg.mjs';
import { kvGet, kvSet } from '../core/db.mjs';
import { htmlToText, norm, isoDate, isEnglish, jsonLd, isType } from './util.mjs';

const DAY = 86_400_000;
const PII = [
  /[\w.+-]+@[\w-]+\.\w/, /(?:https?:\/\/|www\.)\S/i, /(?<!\w)@\w{3,}/,
  /(?<!\d)(?:\+?\d{1,2}[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}(?!\d)/, // phone
  /\border\b[^.!?\n]{0,20}?#?\s?[A-Z]{0,4}-?\d{4,}/i, /#\s?[A-Z]{0,4}\d{4,}/, /(?<![\d,.$])\d{6,}(?![\d,.])/, // order or tracking numbers
  /\b\d{1,5} [A-Z]\w+ (?:St|Street|Ave|Avenue|Rd|Road|Blvd|Lane|Ln|Drive|Dr)\b/,
  /\b(?:my name is|this is|i am|i'm) [A-Z][a-z]+ [A-Z][a-z]+/, /(?:^|\n|[.!?] ?)\s*[-–—~]\s*[A-Z][a-z]+(?: [A-Z][a-z.]*)?\s*$/,
  /\b(?:sincerely|regards|thanks|thank you|cheers),?\s*\n?\s*[A-Z][a-z]+(?: [A-Z][a-z.]*)?[.!]?\s*$/,
];
const INCENTIVIZED = /\b(?:in exchange for|for (?:my|an|a) (?:honest|unbiased) (?:review|opinion)|(?:received|got|sent|given) (?:this|it|these|the product|a)[^.!?]{0,30}(?:for free|free of charge|complimentary)|free product|gifted (?:by|to me)|(?:as|was) (?:part of|collected as part of) a promotion|#ad\b|influenster|sweepstakes)/i;
export const hasPii = (text, author) => {
  if (PII.some((re) => re.test(text))) return true;
  // two characters or more of the reviewer's own name, written as a name inside the text
  return String(author || '').split(/\s+/).filter((w) => /^\p{Lu}[\p{L}'-]{2,}$/u.test(w)).some((w) => new RegExp(`(?<!\\p{L})${w.replace(/[^\p{L}]/gu, '.')}(?!\\p{L})`, 'u').test(text));
};

/** Text is kept exactly as published or the review is dropped: it is quoted in ads. */
export function cleanReviews(raw, { limit = 200 } = {}) {
  const seen = new Set(); const out = [];
  for (const r of raw) {
    const text = String(r.text ?? '').replace(/\r\n?/g, '\n').trim();
    const key = norm(text).slice(0, 140);
    if (text.length < 15 || text.length > 2500 || norm(text).split(' ').length < 4 || seen.has(key)) continue;
    if (/%(?:2C|20|0A|27)|&#\d|\uFFFD|Ã./i.test(text)) continue; // broken by an import: cannot be quoted
    if (r.incentivized || INCENTIVIZED.test(text) || hasPii(text, r.author)) continue;
    if ((r.lang && !/^en/i.test(r.lang)) || !isEnglish(text)) continue;
    seen.add(key);
    const rating = r.rating >= 1 && r.rating <= 5 ? Math.round(r.rating) : null;
    out.push({ text, rating, date: isoDate(r.date), verified: !!r.verified, source: r.source, scope: r.scope, url: r.url });
  }
  if (out.length <= limit) return out;
  // keep every doubt we can (they are few), then the first ones by source order
  const low = out.filter((r) => r.rating && r.rating <= 3).slice(0, Math.floor(limit * 0.4));
  const keep = new Set([...low, ...out.filter((r) => !low.includes(r)).slice(0, limit - low.length)]);
  return out.filter((r) => keep.has(r));
}

export function jsonLdReviews(html, url) {
  return jsonLd(html).filter((n) => isType(n, 'Product', 'ProductGroup')).flatMap((n) => [n.review || n.reviews || []].flat()).filter((r) => r && typeof r === 'object').map((r) => ({
    text: htmlToText(r.reviewBody ?? r.description ?? ''), rating: Number([r.reviewRating].flat()[0]?.ratingValue) || null, date: r.datePublished,
    author: typeof r.author === 'string' ? r.author : r.author?.name, verified: false, source: 'jsonld', scope: 'product', url }));
}

export async function trustpilotReviews(domain, { customerId, limit = 40 }) {
  const key = `research:trustpilot:${domain}`;
  const hit = kvGet(key);
  if (hit && Date.now() - hit.at < DAY) return { reviews: hit.reviews, costUsd: 0 };
  const r = await treg('crawl4ai.trustpilot.business.reviews', { domain, limit }, { customerId, maxCostUsd: 0.005, preferFree: false });
  const rows = r.data.rows || r.data.output?.reviews || r.data.data?.rows || [];
  const reviews = rows.map((x) => ({ text: x.text, rating: Number(x.rating) || null, date: x.date, lang: x.lang, verified: !!x.verified, author: x.author, source: 'trustpilot', scope: 'store', url: x.url || '' }));
  // names are needed only for the PII filter: what is cached has already been through it
  const safe = reviews.filter((x) => x.text && !hasPii(x.text, x.author)).map(({ author, ...x }) => x);
  kvSet(key, { at: Date.now(), reviews: safe });
  return { reviews: safe, costUsd: r.costUsd };
}

export function parseCsv(input) {
  const s = String(input).replace(/^\uFEFF/, '');
  const head = s.slice(0, s.search(/\r|\n|$/));
  const sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0];
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; }
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}
const COLS = {
  text: ['body', 'review body', 'review content', 'review text', 'review message', 'reviewmessage', 'review', 'content', 'comment', 'message', 'text', 'feedback'],
  rating: ['rating', 'review score', 'review rating', 'reviewrating', 'score', 'stars', 'star rating'],
  date: ['review date', 'created at', 'review creation date', 'date', 'datecreated', 'date created', 'reviewdate', 'submitted at'],
  author: ['reviewer name', 'reviewer display name', 'display name', 'author', 'nickname', 'customer name', 'full name', 'name', 'reviewer'],
  verified: ['verified', 'verified buyer', 'verified purchase', 'reviewer type', 'is verified'],
  status: ['curated', 'published', 'status', 'review status', 'state'],
  handle: ['product handle', 'handle', 'product url'], productId: ['product id', 'productid', 'shopify product id'], productTitle: ['product title', 'product name', 'product'],
  incentivized: ['incentivized', 'is incentivized', 'incentivised'],
};
/** Exports of Judge.me, Loox, Yotpo, Okendo, Stamped or any sheet with a review column. */
export function csvReviews(csv, product, warnings = []) {
  const [head, ...rows] = parseCsv(csv);
  const names = (head || []).map(norm);
  const col = Object.fromEntries(Object.entries(COLS).map(([k, list]) => [k, list.map((x) => names.indexOf(x)).find((i) => i >= 0) ?? -1]));
  if (col.text < 0) { warnings.push('The CSV has no review text column (expected "review", "body" or "content").'); return []; }
  const at = (r, k) => (col[k] < 0 ? '' : (r[col[k]] ?? '').trim());
  const hasProduct = col.handle >= 0 || col.productId >= 0 || col.productTitle >= 0;
  const matches = (r) => (at(r, 'handle') && at(r, 'handle').toLowerCase().split('/').pop().split('?')[0] === product.handle.toLowerCase())
    || (at(r, 'productId') && at(r, 'productId') === String(product.id)) || (at(r, 'productTitle') && norm(at(r, 'productTitle')) === norm(product.title));
  const live = rows.filter((r) => !/^(false|no|0|hidden|spam|unpublished|rejected|pending|deleted|archived)$/i.test(at(r, 'status')));
  // blank product cells are taken as "this product"; other products' reviews would put false words on this one
  const own = hasProduct ? live.filter((r) => matches(r) || !(at(r, 'handle') || at(r, 'productId') || at(r, 'productTitle'))) : live;
  if (own.length < live.length) warnings.push(`${live.length - own.length} CSV reviews belong to other products and were left out.`);
  return own.map((r) => ({
    text: /<\/?(p|br|div)\b/i.test(at(r, 'text')) ? htmlToText(at(r, 'text')) : at(r, 'text'), rating: Number(at(r, 'rating')) || null, date: at(r, 'date'), author: at(r, 'author'),
    verified: /^(true|yes|1|verified.*)$/i.test(at(r, 'verified')), incentivized: /^(true|yes|1)$/i.test(at(r, 'incentivized')), source: 'csv', scope: 'product', url: product.url }));
}
