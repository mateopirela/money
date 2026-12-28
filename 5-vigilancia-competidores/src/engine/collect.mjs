// Recolección: convierte las respuestas de treg en un Snapshot limpio.
// Regla de oro: lo que no se pudo leer queda como 'error', y lo que llegó cortado como complete=false.
import { addDays, weekKey } from '../core/util.mjs';
import { tregCall } from './treg.mjs';

export const SOURCES = ['products', 'metaAds', 'googleAds', 'reviews'];
export const META_CAP = 30;
export const GOOGLE_CAP = 40;
const PAGE = 250;
const MAX_PAGES = 4;
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 30 * 60_000;
const COST = { products: 0.002, metaAds: 0.004, googleAds: 0.005, reviews: 0.003 };

/** Texto ajeno: sin caracteres de control ni invisibles, en una línea y con largo máximo. */
export const clean = (s, max = 300) => {
  const t = String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = [...t];
  return chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : t;
};
const https = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.href.slice(0, 1000) : null; } catch { return null; } };
const price = (v) => { const n = Number(v); return v === null || v === undefined || v === '' || !Number.isFinite(n) || n < 0 ? null : n; };
const iso = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(typeof v === 'number' || /^\d{9,11}$/.test(v) ? Number(v) * 1000 : v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

/** "shop.brand.co.uk" -> "brand.co.uk" (aproximación suficiente para comparar marcas). */
export function rootDomain(host) {
  const p = String(host || '').toLowerCase().replace(/^www\./, '').split('.');
  const n = p.length > 2 && p.at(-1).length === 2 && /^(co|com|org|net|gov|edu|ac)$/.test(p.at(-2)) ? 3 : 2;
  return p.slice(-n).join('.');
}
const brandKey = (domain) => rootDomain(domain).split('.')[0].replace(/[^a-z0-9]/g, '');
const nameKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const sameBrand = (name, domain) => {
  const a = nameKey(name); const b = brandKey(domain);
  return a.length >= 3 && b.length >= 3 && (a.includes(b) || (a.length >= 5 && b.includes(a)));
};
function linkRoot(u) {
  try {
    let x = new URL(/^https?:/i.test(u) ? u : `https://${u}`);
    if (/^lm?\.(facebook|instagram)\.com$/.test(x.hostname) && x.searchParams.get('u')) x = new URL(x.searchParams.get('u'));
    return rootDomain(x.hostname);
  } catch { return null; }
}

// ---------- una función por fuente: devuelve la parte del Snapshot ----------
const warningsOf = (d) => (Array.isArray(d?.data?.meta?.warnings) ? d.data.meta.warnings.map(String) : []);
const wasBlocked = (d) => !!(d?.data?.meta?.blocked?.length || d?.data?.meta?.partial);

async function products(call, domain) {
  const seen = new Map();
  let complete = false;
  for (let page = 1; page <= MAX_PAGES; page++) {
    let d;
    try { d = await call('crawl4ai.shopify.store.products', { store: domain, limit: PAGE, page }, `p${page}`); } catch (e) {
      if (page === 1) throw e;
      break; // lo leído vale, pero incompleto
    }
    if (!Array.isArray(d.rows)) return page === 1 ? { status: 'error', complete: false, items: [], reason: 'provider' } : done();
    if (page === 1 && !d.rows.length) {
      const w = warningsOf(d).join(' ');
      // 404 en /products.json: la tienda no es Shopify o lo tiene cerrado. Cualquier otra cosa es un fallo nuestro.
      return !wasBlocked(d) && /answered 4(04|10)\b|\b0 products\b/.test(w)
        ? { status: 'empty', complete: true, items: [], reason: 'not_shopify' }
        : { status: 'error', complete: false, items: [], reason: 'provider' };
    }
    for (const r of d.rows) {
      const handle = clean(r.handle, 200);
      const p = price(r.price);
      if (!handle || p === null || seen.has(handle)) continue;
      seen.set(handle, {
        handle, title: clean(r.title, 160) || handle, url: https(r.url) || `https://${domain}/products/${encodeURIComponent(handle)}`,
        price: p, priceMax: price(r.price_max) ?? p, available: r.available !== false, type: clean(r.product_type, 80),
        tags: (Array.isArray(r.tags) ? r.tags : String(r.tags || '').split(',')).map((t) => clean(t, 60)).filter(Boolean).slice(0, 30),
        variants: Number(r.variants) || 1,
      });
    }
    if (wasBlocked(d)) break;
    if (d.rows.length < PAGE) { complete = true; break; }
  }
  return done();
  function done() { return { status: 'ok', complete, items: [...seen.values()] }; }
}

function mapMeta(a) {
  const card = a.cards?.[0] || {};
  const id = clean(a.ad_archive_id ?? a.adArchiveID ?? a.id, 40);
  const links = [a.link_url, a.link_caption, ...(a.cards || []).map((c) => c.link_url)].filter(Boolean);
  return {
    pageId: String(a.page_id ?? ''), pageUrl: a.page_url || '', pageName: clean(a.page_name, 120), roots: links.map(linkRoot).filter(Boolean),
    item: {
      id, url: https(a.ad_url) || `https://www.facebook.com/ads/library/?id=${encodeURIComponent(id)}`,
      startDate: iso(a.start_date), title: clean(a.title || card.title, 160), body: clean(a.body || card.body, 600),
      cta: clean(a.cta || card.cta, 40), linkUrl: https(a.link_url || card.link_url), format: clean(a.display_format, 20) || 'ad',
      active: a.is_active !== false,
    },
  };
}
/** Solo acepta anuncios de la página que de verdad enlaza a la marca: buscar por nombre trae homónimos. */
export function verifyMeta(ads, domain, byName) {
  const root = rootDomain(domain);
  const rows = ads.map(mapMeta).filter((r) => r.item.id);
  const hit = (r) => r.roots.includes(root);
  const pages = new Map();
  for (const r of rows) pages.set(r.pageId, [...(pages.get(r.pageId) || []), r]);
  let best = null;
  for (const list of pages.values()) {
    const hits = list.filter(hit).length;
    const ok = byName ? hits > 0 && hits >= list.filter((r) => r.roots.length).length / 2
      : hits > 0 || sameBrand(list[0].pageName, domain) || sameBrand(list[0].pageUrl.split('/').filter(Boolean).at(-1), domain);
    if (ok && (!best || hits > best.hits || (hits === best.hits && list.length > best.list.length))) best = { hits, list };
  }
  return best && { pageName: best.list[0].pageName, items: best.list.map((r) => r.item) };
}
async function metaAds(call, domain, name) {
  const id = 'treg.meta-ads.library.advertiser';
  let unverified = false;
  const tries = [[{ company_domain: domain }, false], ...(name ? [[{ company_name: name }, true]] : [])];
  for (const [body, byName] of tries) {
    let d;
    try { d = await call(id, body, byName ? 'name' : 'domain'); } catch (e) {
      if (e.code === 'empty') continue;
      throw e;
    }
    const ads = d.output?.ads;
    if (!Array.isArray(ads)) return { status: 'error', complete: false, items: [], reason: 'provider' };
    if (!ads.length) continue;
    const v = verifyMeta(ads, domain, byName);
    if (!v) { unverified = true; continue; }
    // Solo se conoce el tope de crawl4ai; con otro proveedor no se puede asegurar que esté todo.
    const complete = ads.length < META_CAP && !d.output.next_cursor && d._treg?.served_by === 'crawl4ai.meta-ads.library.advertiser';
    return { status: 'ok', complete, ...v };
  }
  return unverified ? { status: 'error', complete: false, items: [], reason: 'unverified' } : { status: 'empty', complete: true, items: [] };
}

async function googleAds(call, domain) {
  const d = await call('treg.google.ads.transparency', { company_domain: domain }, 'domain');
  const ads = d.output?.ads;
  if (!Array.isArray(ads)) return { status: 'error', complete: false, items: [], reason: 'provider' };
  if (!ads.length) return { status: 'empty', complete: true, items: [] };
  // Afiliados y falsificadores también anuncian hacia el dominio: se queda solo el anunciante de la marca.
  const count = new Map();
  for (const a of ads) { const n = clean(a.advertiser?.name, 120); count.set(n, (count.get(n) || 0) + 1); }
  const matching = [...count.keys()].filter((n) => sameBrand(n, domain));
  const own = new Set(matching.length ? matching : [[...count].sort((a, b) => b[1] - a[1])[0][0]]);
  const items = ads.filter((a) => a.id && own.has(clean(a.advertiser?.name, 120))).map((a) => ({
    id: clean(a.id, 60), url: https(a.details_link), format: clean(a.format, 20) || 'ad',
    firstShown: iso(a.first_shown_datetime), lastShown: iso(a.last_shown_datetime),
  }));
  return { status: 'ok', complete: ads.length < GOOGLE_CAP && !d.output.next_cursor, items };
}

async function reviews(call, domain) {
  for (const host of [domain, `www.${domain}`]) {
    const d = await call('crawl4ai.trustpilot.business.reviews', { domain: host }, host === domain ? 'root' : 'www');
    const w = warningsOf(d).join(' ');
    const m = w.match(/TrustScore ([\d.]+) from ([\d,]+) reviews?/i);
    const score = { trustScore: m ? Number(m[1]) : null, total: m ? Number(m[2].replaceAll(',', '')) : null };
    const rows = Array.isArray(d.rows) ? d.rows : [];
    if (!rows.length) {
      if (/has no page/i.test(w)) { if (host === domain) continue; break; }
      return m || /\b0 reviews\b/.test(w) ? { status: 'empty', ...score, items: [] } : { status: 'error', trustScore: null, total: null, items: [], reason: 'provider' };
    }
    return {
      status: 'ok', ...score,
      items: rows.filter((r) => r.review_id).map((r) => ({ // el autor se descarta a propósito
        id: clean(r.review_id, 60), url: https(r.url), date: iso(r.date), rating: Number(r.rating) || null, title: clean(r.title, 140), text: clean(r.text, 700),
      })),
    };
  }
  return { status: 'empty', trustScore: null, total: null, items: [], reason: 'no_page' };
}

const READ = { products, metaAds, googleAds, reviews };
const blank = (s, reason) => ({ status: 'error', ...(s === 'reviews' ? { trustScore: null, total: null } : { complete: false }), items: [], reason });
/** Fallos que no cuentan como intento: no llegó a preguntarse al proveedor. */
const NOT_ASKED = new Set(['budget', 'balance', 'free_quota']);

function needs(src, now) {
  if (!src) return true;
  if (src.status !== 'error' || src.reason === 'unverified' || src.reason === 'request') return false;
  return src.attempts < MAX_ATTEMPTS && now - new Date(src.takenAt).getTime() >= RETRY_AFTER_MS;
}

const inflight = new WeakMap(); // dos clientes con el mismo rival no pagan dos veces
export async function collectSnapshot(ctx, domain, opts) { return (await collectWithCost(ctx, domain, opts)).snapshot; }

/** Igual que collectSnapshot, pero dice además cuánto costó ESTA llamada (0 si todo estaba guardado). */
export async function collectWithCost(ctx, domain, { customerId, sources = SOURCES, name } = {}) {
  const key = `${domain}:${weekKey(ctx.now())}`;
  if (!inflight.has(ctx.store)) inflight.set(ctx.store, new Map());
  const map = inflight.get(ctx.store);
  const run = (map.get(key) || Promise.resolve()).then(() => collect(ctx, key, domain, { customerId, sources, name }));
  const tail = run.catch(() => {});
  map.set(key, tail);
  try { return await run; } finally { if (map.get(key) === tail) map.delete(key); }
}

async function collect(ctx, key, domain, { customerId, sources, name }) {
  const now = ctx.now();
  const week = weekKey(now);
  const saved = await ctx.store.get('snapshots', key);
  const todo = sources.filter((s) => READ[s] && needs(saved?.sources?.[s], now.getTime()));
  if (!todo.length && saved) return { snapshot: saved, spentUsd: 0 };

  let spentMicro = 0;
  const fresh = Object.fromEntries(await Promise.all(todo.map(async (s) => {
    const last = saved?.sources?.[s];
    const before = last?.attempts || 0;
    // Tras un corte se repite con la misma clave (quizá ya se pagó); tras otro fallo, clave nueva.
    const keyNo = !last ? 0 : (last.keyNo || 0) + (last.reason === 'timeout' ? 0 : 1);
    const call = async (endpoint, body, part) => {
      try {
        const r = await tregCall(ctx, endpoint, body, { customerId, idempotencyKey: `p5-${domain}-${week}-${s}-${part}-${keyNo}`, maxCostUsd: COST[s] });
        spentMicro += Math.round(r.costUsd * 1e6);
        return r.data;
      } catch (e) {
        spentMicro += Math.round((e.costUsd || 0) * 1e6);
        if (e.code === 'empty' && e.data && s !== 'metaAds') return e.data; // vacío con avisos: lo interpreta la fuente
        throw e;
      }
    };
    let part;
    try { part = await READ[s](call, domain, name); } catch (e) {
      if (!e.code) ctx.log('collect_bug', { source: s, message: String(e.message).slice(0, 120) });
      part = e.code === 'empty' && s !== 'products' ? { ...blank(s), status: 'empty', reason: undefined } : blank(s, e.code || 'provider');
    }
    return [s, { ...part, takenAt: now.toISOString(), keyNo, attempts: NOT_ASKED.has(part.reason) ? before : before + 1 }];
  })));

  let snapshot;
  await ctx.store.update('snapshots', key, (doc) => {
    const kept = { ...doc?.sources };
    for (const [s, v] of Object.entries(fresh)) if (v.status !== 'error' || !kept[s] || kept[s].status === 'error') kept[s] = v;
    snapshot = { domain, week, takenAt: doc?.takenAt || now.toISOString(), sources: kept, costUsd: (Math.round((doc?.costUsd || 0) * 1e6) + spentMicro) / 1e6 };
    return snapshot;
  });
  ctx.log('snapshot', { domain, week, costUsd: spentMicro / 1e6, status: Object.fromEntries(Object.entries(fresh).map(([s, v]) => [s, v.reason ? `${v.status}:${v.reason}` : v.status])) });
  return { snapshot, spentUsd: spentMicro / 1e6 };
}

/**
 * Lo último que se supo del dominio hasta `week` incluida, fuente a fuente: si una falló la semana
 * pasada se compara con la anterior, así un hueco no se convierte en cambios perdidos.
 */
export async function previousSnapshot(ctx, domain, week, back = 5) {
  let out = null;
  for (let i = 0; i < back; i++) {
    const s = await ctx.store.get('snapshots', `${domain}:${addDays(week, -7 * i).toISOString().slice(0, 10)}`);
    if (!s) continue;
    out ||= { domain, week: s.week, takenAt: s.takenAt, sources: {} };
    for (const k of SOURCES) {
      const v = s.sources?.[k];
      if (v && v.status !== 'error' && !out.sources[k]) out.sources[k] = { ...v, takenAt: v.takenAt || s.takenAt };
    }
    if (SOURCES.every((k) => out.sources[k])) break;
  }
  return out;
}
