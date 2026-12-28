import { normalizeStoreUrl, storeDomain } from '../core/net.mjs';
import { get, getJson, researchError, htmlToText, decode, jsonLd, isType, norm } from './util.mjs';
import { detectWidgets, widgetSummary } from './widgets.mjs';

const unreachable = (msg, permanent) => researchError('store_unreachable', msg, permanent);

async function getPage(url) {
  let r;
  try { r = await get(url); } catch (e) {
    if (e.code === 'invalid_url' || e.code === 'blocked_host') throw unreachable('that address is not a public website', true);
    if (e.permanent) throw unreachable(e.code || e.message, true);
    const code = e.cause?.code || e.code || e.name;
    throw unreachable(`could not connect (${code})`, code === 'ENOTFOUND');
  }
  if (r.status === 429 || r.status >= 500) throw unreachable(`the site answered ${r.status}`, false);
  if (r.status === 401 || r.status === 403) throw unreachable(`the site blocks automated visitors (${r.status})`, true);
  return r;
}

export async function openStore(storeUrl) {
  let start;
  try { start = normalizeStoreUrl(String(storeUrl ?? '')); } catch { throw unreachable('that address is not a public website', true); }
  const home = await getPage(`${start.origin}/`);
  const at = new URL(home.url);
  if (/^\/password\b/.test(at.pathname)) throw unreachable('the store is password protected', true);
  const html = home.text();
  const readCatalog = async (base) => { const j = await getJson(`${base}/products.json?limit=250`, { maxBytes: 25_000_000, timeoutMs: 40_000 }); return Array.isArray(j?.products) ? j.products : null; };
  let [catalog, meta] = await Promise.all([readCatalog(at.origin), getJson(`${at.origin}/meta.json`)]);
  const named = Map.groupBy([...html.matchAll(/(?<![\w-])([a-z0-9][a-z0-9-]+\.myshopify\.com)/g)].map((m) => m[1]), (x) => x);
  const shop = meta?.myshopify_domain || html.match(/Shopify\.shop\s*=\s*["']([\w-]+\.myshopify\.com)/)?.[1] || [...named].sort((a, b) => b[1].length - a[1].length)[0]?.[0] || null;
  let api = at.origin;
  if (!catalog && shop) { // headless storefront: the JSON lives only on the original Shopify address
    catalog = await readCatalog(`https://${shop}`);
    if (catalog) { api = `https://${shop}`; meta ??= await getJson(`${api}/meta.json`); }
  }
  if (!catalog && !/cdn\.shopify\.com|\/cdn\/shop\/|\.myshopify\.com|Shopify\.shop/.test(html)) throw researchError('not_shopify', 'no Shopify storefront found at that address');
  const site = jsonLd(html).find((n) => isType(n, 'Organization', 'OnlineStore', 'Store'));
  const metaTag = (name) => decode(html.match(new RegExp(`<meta[^>]*(?:property|name)=["']${name}["'][^>]*content=["']([^"']+)`, 'i'))?.[1] || '');
  const domain = storeDomain(at.origin);
  const logo = [site?.logo].flat()[0];
  let logoUrl = typeof logo === 'string' ? logo : logo?.url || logo?.contentUrl || null;
  try { logoUrl = logoUrl ? new URL(logoUrl, at.origin).href : null; } catch { logoUrl = null; }
  return {
    origin: at.origin, api, html, catalog: catalog || [], shop,
    store: {
      domain, name: (metaTag('og:site_name') || meta?.name || site?.name || domain.split('.')[0]).split(/\s[|–—-]\s/)[0].trim().replace(/\.com$/i, ''),
      currency: html.match(/Shopify\.currency\s*=\s*\{\s*["']active["']\s*:\s*["']([A-Z]{3})/)?.[1] || meta?.currency || 'USD',
      isShopify: true, colors: brandColors(html), logoUrl,
    },
  };
}

const hex = (r, g, b) => `#${[r, g, b].map((v) => Math.min(255, Number(v)).toString(16).padStart(2, '0')).join('')}`;
/** Colours the theme declares as its own (CSS variables, theme-color). Greys are left out. */
export function brandColors(html) {
  const score = new Map();
  const add = (c, w) => {
    const v = c.length === 4 ? `#${[...c.slice(1)].map((x) => x + x).join('')}` : c.toLowerCase();
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
    if (Math.max(r, g, b) - Math.min(r, g, b) < 30 || v === '#1773b0' || v === '#125988') return; // the last two are Shopify's own link blue
    score.set(v, (score.get(v) || 0) + w);
  };
  const theme = html.match(/<meta[^>]*name=["']theme-color["'][^>]*content=["'](#[0-9a-f]{6}|#[0-9a-f]{3})["']/i)?.[1];
  if (theme) add(theme, 6);
  const seen = new Set();
  for (const [, name, value] of html.matchAll(/(--[\w-]*(?:colou?r|accent|primary|button|brand|background|bg)[\w-]*)\s*:\s*([^;}"<]{3,40})/gi)) {
    if (seen.has(name + value) || /yotpo|judge|jdgm|okendo|oke-|loox|klaviyo|shopify|star|error|success|warning|sale/i.test(name)) continue;
    seen.add(name + value);
    const h = value.match(/^#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/i)?.[0];
    const rgb = value.match(/^(?:rgba?\()?\s*(\d{1,3})\s*,?\s+?(\d{1,3})\s*,?\s+?(\d{1,3})\b/) || value.match(/^(?:rgba?\()?\s*(\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})/);
    const w = /accent|primary|brand|button/i.test(name) ? 2 : 1;
    if (h) add(h, w); else if (rgb) add(hex(...rgb.slice(1)), w);
  }
  return [...score].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([c]) => c);
}

const SKIP = /\b(gift ?cards?|e-?gift|gift ?wrap\w*|gift (?:set|box)|free gift|bundles?|samples?|sampler|trial|tester|swatch(?:es)?|(?:shipping|package|order|route|delivery) (?:protection|insurance)|protection plan|warranty|insurance|donation|test|rebill|do not (?:buy|sell)|physical card|marketing materials|wholesale|last chance|final sale|membership|subscription box|advent|mystery|replacement|spare|sticker|add ?on|offer|redirect|build your own|custom(?:ized)?|deposit|tote|shirt|t shirt|tee|hoodie|hat|beanie|e ?book|ebook|poster)\b/;
const words = (p) => norm(`${p.title} ${p.handle}`);
/** `whole` = the store sells little else than what the filter drops (an apparel shop, say). */
const sellable = (p) => !SKIP.test(words(p)) && !/gift.?card|insurance|sample/i.test(p.product_type ?? p.type ?? '')
  && (p.variants || []).some((v) => v.available !== false && Number(v.price) > 0) && (p.images || []).length > 0;

const handlesIn = (html) => [...new Set([...html.matchAll(/\/products\/([^"'?#/\\\s<>&]+)/g)].map((m) => { try { return decodeURIComponent(m[1]).toLowerCase(); } catch { return m[1]; } }))]
  .filter((h) => !/\.(js|json|png|jpe?g|webp|gif|mp4)$/i.test(h));

async function bestSellers({ origin, api, html, catalog }) {
  const list = await getJson(`${api}/collections.json?limit=250`);
  const names = ['best-sellers', 'bestsellers', 'best-seller', 'best-selling', 'best-selling-products', 'top-sellers', 'most-popular', 'customer-favorites'];
  const known = (list?.collections || []).filter((c) => /best.?sell|top.?sell|most.?(popular|loved)|customer.?fav/i.test(c.handle) && !/redirect|bundle|gift|sale\b/i.test(c.handle)).map((c) => c.handle).sort((a, b) => a.length - b.length);
  const tryNames = known.length ? known.slice(0, 2) : list?.collections ? [] : names.slice(0, 3);
  const found = await Promise.all(tryNames.map((h) => getJson(`${api}/collections/${encodeURIComponent(h)}/products.json?limit=30`)));
  const ranked = found.find((f) => f?.products?.length)?.products || [];
  let sorted = [];
  try {
    const r = await get(`${origin}/collections/all?sort_by=best-selling`, { tries: 2 });
    if (r.ok) { const t = r.text(); const i = t.search(/<main\b/i); sorted = handlesIn((i > 0 ? t.slice(i) : t).replace(/<footer[\s\S]*$/i, '')); }
  } catch { /* the other signals are enough */ }
  const map = new Map([...catalog, ...ranked].map((p) => [p.handle.toLowerCase(), p]));
  const tagged = catalog.filter((p) => /best.?seller/i.test([p.tags].flat().join(' '))).map((p) => p.handle.toLowerCase());
  // interleave the real sales ranking and the store's own list, then what the home page pushes
  const own = ranked.map((p) => p.handle.toLowerCase());
  const order = [];
  for (let i = 0; i < 30; i++) order.push(sorted[i], own[i]);
  return { map, handles: [...new Set([...order, ...tagged, ...handlesIn(html), ...map.keys()].filter(Boolean))], signal: sorted.length || own.length };
}

/** The bestseller that people have actually reviewed: sales order first, number of reviews to decide between the top ones. */
export async function pickProduct(ctx, warnings, exclude = []) {
  const { map, handles: ranked, signal } = await bestSellers(ctx);
  const skip = new Set(exclude.map((h) => h.toLowerCase())); const handles = ranked.filter((h) => !skip.has(h));
  const known = handles.map((h) => map.get(h)).filter(Boolean);
  let pool = known.filter(sellable);
  if (!pool.length) pool = known.filter((p) => !/gift ?card|protection|insurance/.test(words(p)) && (p.variants || []).some((v) => v.available !== false && Number(v.price) > 0));
  if (!pool.length) {
    for (const h of handles.slice(0, 8)) { const p = await fetchProduct(ctx, h); if (p && !SKIP.test(words(p))) pool.push(p); if (pool.length === 5) break; }
  }
  if (!pool.length) throw researchError('product_not_found', 'no product in stock could be read from the store');
  if (pool.every((p) => !(p.images || []).length)) throw researchError('no_product_image', 'the store shows no product photos');
  if (!signal) warnings.push('No bestseller list found: the product was chosen by number of reviews.');
  const top = await Promise.all(pool.slice(0, 8).map(async (p, i) => {
    const page = await productPage(ctx, p.handle);
    const seen = ratingFrom(page.html, p)?.count ?? (await widgetSummary(detectWidgets(page.html + ctx.html, ctx.shop), p.id))?.count ?? 0;
    return { handle: p.handle, page, seen, score: Math.log10(1 + Math.min(seen, 5000)) + (1 - i / 8) };
  }));
  top.sort((a, b) => b.score - a.score);
  return { handle: top[0].handle, page: top[0].page };
}

async function productPage({ origin }, handle) {
  const url = `${origin}/products/${encodeURIComponent(handle)}`;
  try { const r = await get(url, { tries: 2 }); return { url, status: r.status, html: r.ok ? r.text() : '' }; } catch { return { url, status: 0, html: '' }; }
}
async function fetchProduct({ api, catalog }, handle) {
  const base = `${api}/products/${encodeURIComponent(handle)}`;
  const js = await getJson(`${base}.js`);
  if (js?.id) return js;
  const listed = catalog.find((p) => p.handle.toLowerCase() === handle.toLowerCase()) || (await getJson(`${base}.json`))?.product;
  return listed ? { ...listed, fromCatalog: true } : null;
}

/** Published rating of THIS product (pages also carry ratings of related products). */
export function ratingFrom(html, product) {
  const nodes = jsonLd(html).filter((n) => isType(n, 'Product', 'ProductGroup', 'IndividualProduct') && n.aggregateRating);
  const mine = nodes.find((n) => norm(n.name) === norm(product.title)) || nodes.find((n) => String(n.url || n['@id'] || '').includes(product.handle)) || (nodes.length === 1 ? nodes[0] : null);
  const a = [mine?.aggregateRating].flat()[0];
  const value = Number(a?.ratingValue); const count = Number(a?.reviewCount ?? a?.ratingCount);
  if (!(value > 0 && value <= 5) || !(count > 0) || Number(a.bestRating ?? 5) !== 5) return null;
  return { value: Math.round(value * 100) / 100, count, source: 'jsonld' };
}

/** Handle of a product link ("x.com/collections/all/products/Blue-Mug?variant=1" → "blue-mug"), or null when it is not one. */
export function sameStoreProductHandle(url) {
  try { const h = normalizeStoreUrl(String(url ?? '')).pathname.match(/\/products\/([^/]+)/)?.[1]; return h ? decodeURIComponent(h).toLowerCase() : null; } catch { return null; }
}
/** Titles of everything else the store sells, so that praise for another product is not printed on this one. */
export const otherProducts = (catalog, product, max = 250) => [...new Set(catalog.filter((p) => p?.title && p.handle !== product.handle).map((p) => decode(p.title).trim()))]
  .filter((t) => t && norm(t) !== norm(product.title)).slice(0, max);

export async function loadProduct(ctx, { productUrl, excludeHandles = [], warnings }) {
  let handle, page;
  if (productUrl) {
    let u;
    try { u = normalizeStoreUrl(productUrl); } catch { throw researchError('product_not_found', 'the product link is not valid'); }
    const host = storeDomain(u.href);
    if (host !== ctx.store.domain && host !== ctx.shop && !host.endsWith(`.${ctx.store.domain}`)) throw researchError('product_not_found', 'the product link belongs to another website');
    handle = u.pathname.match(/\/products\/([^/]+)/)?.[1] || u.pathname.split('/').filter(Boolean).pop();
    if (!handle) throw researchError('product_not_found', 'the link does not point to a product');
    try { handle = decodeURIComponent(handle); } catch { /* keep as typed */ }
    page = await productPage(ctx, handle);
  } else ({ handle, page } = await pickProduct(ctx, warnings, excludeHandles));
  const raw = await fetchProduct(ctx, handle);
  if (!raw) {
    if (page.status === 0 || page.status === 429 || page.status >= 500) throw researchError('store_unreachable', 'the product page did not answer', false);
    throw researchError('product_not_found', 'that product does not exist in the store');
  }
  const cents = raw.fromCatalog ? 1 : 100;
  const variant = (raw.variants || []).find((v) => v.available) || raw.variants?.[0] || {};
  const price = Number(variant.price ?? raw.price) / cents;
  const compare = Number(variant.compare_at_price || 0) / cents;
  const media = raw.media?.filter((m) => m.media_type === 'image') || raw.images || [];
  const images = media.map((m) => {
    const src = typeof m === 'string' ? m : m.src;
    return { url: src?.startsWith('//') ? `https:${src}` : src, width: m.width || 0, height: m.height || 0 };
  }).filter((i) => i.url && (!i.width || i.width >= 400)).slice(0, 8);
  if (!images.length) throw researchError('no_product_image', 'the product has no usable photo');
  const available = (raw.variants || []).some((v) => v.available !== false);
  if (!available) warnings.push('The product is out of stock.');
  const descriptionHtml = raw.description ?? raw.body_html ?? '';
  return {
    id: raw.id, type: raw.type ?? raw.product_type ?? '', vendor: raw.vendor || '', descriptionHtml, page,
    product: {
      url: `${ctx.origin}/products/${encodeURIComponent(raw.handle)}`, handle: raw.handle, title: decode(raw.title).trim(), price,
      compareAtPrice: compare > price ? compare : null, available, description: htmlToText(descriptionHtml).slice(0, 4000), images,
    },
  };
}
