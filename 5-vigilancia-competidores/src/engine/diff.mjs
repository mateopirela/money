// Comparación pura: dos Snapshots -> lista de cambios ordenada por importancia para el negocio.
// Junta lo repetido (una rebaja de 40 productos es UN cambio) y calla lo que no se puede afirmar.
import { sha } from '../core/util.mjs';

const DAY = 86400000;
const LONG_RUN_DAYS = 60;
const GROUP_FROM = 3;
const MAX_ITEMS = 40;

// ---------- formato ----------
export const money = (n) => `$${Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const fmtDate = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const median = (xs) => {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1;
  return Math.round((a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) * 100) / 100;
};
const cut = (s, n) => { const c = [...String(s || '')]; return c.length > n ? `${c.slice(0, n - 1).join('').trimEnd()}…` : c.join(''); };
const quote = (s, n = 90) => `“${cut(s, n).replace(/\.$/, '').replace(/[“”"]/g, "'")}”`;
const norm = (s) => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const day = (iso) => String(iso || '').slice(0, 10);
const daysBetween = (a, b) => Math.floor((Date.parse(day(b)) - Date.parse(day(a))) / DAY);

// ---------- productos ----------
const NOISE = /shipping (protection|insurance)|(package|order|delivery|checkout) (protection|insurance)|protection plan|\broute\b.*(protect|insur)|gift card|e-?gift|free gift|gift insert|insert card|\bgwp\b|mystery gift|\bdonation\b|\btest product\b|\bdo not (buy|publish)\b|\(copy\)|^copy of /i;
/** Regalos, seguros de envío, tarjetas y productos a $0: ruido, no estrategia. */
export const isNoiseProduct = (p) => !(p.price > 0) || NOISE.test(`${p.title} ${p.type}`) || NOISE.test(String(p.handle).replaceAll('-', ' '));
const isMerch = (p) => /\b(merch|merchandise|apparel)\b/i.test(`${p.type} ${(p.tags || []).join(' ')}`);
export const isBundle = (p) => /\bbundles?\b|\bkit\b/i.test(`${p.title} ${p.type}`);
/** Para la mediana: lo que la marca vende de verdad, sin merch ni lotes si queda muestra suficiente. */
export function coreProducts(items = []) {
  const real = items.filter((p) => !isNoiseProduct(p));
  const noMerch = real.filter((p) => !isMerch(p));
  const single = noMerch.filter((p) => !isBundle(p));
  return single.length >= 5 ? single : noMerch.length >= 3 ? noMerch : real;
}
const readable = (s) => s?.status === 'ok';
/** Si una muestra tiene mucho menos que la otra, lo probable es una lectura cortada, no un catálogo que se hundió. */
export function catalogsComparable(a, b) {
  if (!readable(a) || !readable(b)) return false;
  const [x, y] = [a.items.length, b.items.length];
  return Math.abs(x - y) <= 20 || Math.min(x, y) / Math.max(x, y) >= 0.6;
}

const pctOf = (from, to) => ((to - from) / from) * 100;
const brief = (p, extra = {}) => ({ title: p.title, url: p.url, price: p.price, ...extra });

function priceMoves(prev, cur) {
  const before = new Map(prev.items.map((p) => [p.handle, p]));
  const out = [];
  for (const p of cur.items) {
    const o = before.get(p.handle);
    if (!o || isNoiseProduct(p) || isNoiseProduct(o)) continue;
    const low = pctOf(o.price, p.price); const high = pctOf(o.priceMax, p.priceMax);
    const useHigh = Math.abs(low) < 1;
    const pct = useHigh ? high : low;
    if (Math.abs(pct) < 1 || !Number.isFinite(pct)) continue;
    // Cambió el número de opciones, o el mínimo se movió sin que se moviera el máximo: puede ser un tamaño nuevo, no una rebaja.
    const options = (o.variants && p.variants && o.variants !== p.variants)
      || (o.price !== o.priceMax && (useHigh ? Math.abs(low) < 0.01 : Math.abs(high) < 0.01));
    out.push({ p, from: useHigh ? o.priceMax : o.price, to: useHigh ? p.priceMax : p.price, pct, options, useHigh });
  }
  return out;
}

function productChanges(prev, cur, mk) {
  if (!readable(prev) || !readable(cur)) return [];
  const out = [];
  const total = Math.max(cur.items.filter((p) => !isNoiseProduct(p)).length, 1);
  const moves = priceMoves(prev, cur);

  for (const [kind, verb, sign] of [['price_drop', 'cut', -1], ['price_rise', 'raised', 1]]) {
    const list = moves.filter((m) => !m.options && Math.sign(m.pct) === sign).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
    if (list.length >= GROUP_FROM) {
      const mid = Math.round(Math.abs(median(list.map((m) => m.pct))));
      const wide = list.length / total >= 0.2;
      const big = list[0];
      out.push(mk(kind, `group:${list.map((m) => m.p.handle).sort().join()}`, {
        severity: sign < 0 ? (mid >= 10 && (list.length >= 5 || wide) ? 3 : 2) : (wide && mid >= 5 ? 3 : 2),
        title: `${list.length} products ${verb} by a median ${Math.max(mid, 1)}%`,
        pct: sign * Math.max(mid, 1), url: big.p.url,
        evidence: `Biggest move: ${big.p.title}, ${money(big.from)} to ${money(big.to)}.`,
        items: list.map((m) => brief(m.p, { before: m.from, after: m.to, pct: Math.round(m.pct) })),
      }));
    } else {
      for (const m of list) {
        const a = Math.abs(m.pct); const r = Math.max(Math.round(a), 1);
        out.push(mk(kind, m.p.handle, {
          severity: a >= 25 ? 3 : a >= 8 ? 2 : 1, title: `${m.p.title} ${verb} ${r}% to ${money(m.to)}`,
          before: m.from, after: m.to, pct: sign * r, url: m.p.url,
          evidence: `${m.useHigh ? 'Largest option: was' : 'Was'} ${money(m.from)}, now ${money(m.to)}.`,
          items: [brief(m.p, { before: m.from, after: m.to, pct: Math.round(m.pct) })],
        }));
      }
    }
  }
  const opts = moves.filter((m) => m.options);
  if (opts.length) {
    const m = opts[0];
    out.push(mk(m.pct < 0 ? 'price_drop' : 'price_rise', `options:${opts.map((x) => x.p.handle).sort().join()}`, {
      severity: 1, url: m.p.url,
      title: opts.length === 1 ? `${m.p.title} now ${m.useHigh ? 'tops out' : 'starts'} at ${money(m.to)} (was ${money(m.from)})` : `${opts.length} products changed their size or price range`,
      ...(opts.length === 1 ? { before: m.from, after: m.to } : {}),
      evidence: `${opts.length === 1 ? '' : `For example, ${m.p.title} now ${m.useHigh ? 'tops out' : 'starts'} at ${money(m.to)} (was ${money(m.from)}). `}This may come from a size being added or removed, not a new price on the same item.`,
      items: opts.map((x) => brief(x.p, { before: x.from, after: x.to, pct: Math.round(x.pct) })),
    }));
  }

  // Existencias: solo productos vistos en las dos muestras.
  const before = new Map(prev.items.map((p) => [p.handle, p]));
  const both = cur.items.filter((p) => before.has(p.handle) && !isNoiseProduct(p) && !isMerch(p));
  const gone = both.filter((p) => !p.available && before.get(p.handle).available);
  const back = both.filter((p) => p.available && !before.get(p.handle).available);
  const stock = (kind, list, one, many, sev) => {
    if (!list.length) return;
    const grouped = list.length >= GROUP_FROM;
    for (const g of grouped ? [list] : list.map((p) => [p])) {
      out.push(mk(kind, g.map((p) => p.handle).sort().join(), {
        severity: grouped && kind === 'out_of_stock' ? Math.min(sev + (g.length >= 5 ? 1 : 0), 3) : sev, url: g[0].url,
        title: grouped ? `${g.length} products ${many}` : `${g[0].title} ${one}`,
        evidence: grouped ? `Including ${g.slice(0, 3).map((p) => p.title).join('; ')}.` : `Listed at ${money(g[0].price)}.`,
        items: g.map((p) => brief(p)),
      }));
    }
  };
  stock('out_of_stock', gone, 'went out of stock', 'went out of stock', 2);
  stock('back_in_stock', back, 'is back in stock', 'came back in stock', 1);

  // Altas y bajas: exigen que la muestra donde "no estaba" sea completa y creíble.
  if (!catalogsComparable(prev, cur)) return out;
  const byTitle = (items) => new Set(items.map((p) => norm(p.title)));
  const uniq = (list) => [...new Map(list.map((p) => [norm(p.title), p])).values()];
  if (prev.complete) {
    const known = byTitle(prev.items);
    const fresh = uniq(cur.items.filter((p) => !before.has(p.handle) && !known.has(norm(p.title)) && !isNoiseProduct(p)));
    const main = fresh.filter((p) => !isMerch(p));
    const sev = (list) => (list.some((p) => !isBundle(p) && !isMerch(p)) ? 2 : 1);
    if (fresh.length >= GROUP_FROM) {
      const lead = main.length ? main : fresh;
      const [lo, hi] = [Math.min(...fresh.map((p) => p.price)), Math.max(...fresh.map((p) => p.price))];
      out.push(mk('new_product', `group:${fresh.map((p) => p.handle).sort().join()}`, {
        severity: main.length >= 5 ? 3 : sev(fresh), title: `${fresh.length} new products listed`, url: lead[0].url,
        evidence: `Including ${lead.slice(0, 3).map((p) => p.title).join('; ')}. Prices ${lo === hi ? `at ${money(lo)}` : `from ${money(lo)} to ${money(hi)}`}.`,
        items: [...lead, ...fresh.filter((p) => !lead.includes(p))].map((p) => brief(p)),
      }));
    } else for (const p of fresh) {
      out.push(mk('new_product', p.handle, { severity: sev([p]), title: `New product: ${p.title}`, after: p.price, url: p.url, evidence: `Listed at ${money(p.price)}${p.priceMax > p.price ? ` to ${money(p.priceMax)}` : ''}.`, items: [brief(p)] }));
    }
  }
  if (prev.complete && cur.complete) {
    const now = new Set(cur.items.map((p) => p.handle)); const known = byTitle(cur.items);
    const lost = uniq(prev.items.filter((p) => !now.has(p.handle) && !known.has(norm(p.title)) && !isNoiseProduct(p) && !isMerch(p)));
    for (const g of lost.length >= GROUP_FROM ? [lost] : lost.map((p) => [p])) {
      out.push(mk('product_removed', g.map((p) => p.handle).sort().join(), {
        severity: g.length >= 5 ? 2 : 1, title: g.length > 1 ? `${g.length} products no longer listed` : `${g[0].title} is no longer listed`,
        url: `https://${g[0].url.split('/')[2]}`, evidence: g.length > 1 ? `Including ${g.slice(0, 3).map((p) => p.title).join('; ')}.` : `Last seen at ${money(g[0].price)}.`,
        items: g.map((p) => brief(p)),
      }));
    }
  }
  return out;
}

// ---------- anuncios ----------
/** Oferta que empuja un texto: { key, label } o null. */
export function offerOf(text) {
  const t = String(text || '');
  if (/\bbogo\b|buy\s*(1|one)\b.{0,12}get\s*(1|one)\b/i.test(t)) return { key: 'bogo', label: 'buy one, get one free' };
  let m = t.match(/(\bup to\s+)?\b(\d{1,2})\s?%\s?off\b/i);
  if (m) return { key: `pct${m[1] ? 'max' : ''}${m[2]}`, label: `${m[1] ? 'up to ' : ''}${m[2]}% off` };
  m = t.match(/(\bup to\s+)?\$(\d{1,3})\s?off\b/i);
  if (m) return { key: `usd${m[1] ? 'max' : ''}${m[2]}`, label: `${m[1] ? 'up to ' : ''}$${m[2]} off` };
  if (/free\s+(full[- ]size\s+)?gifts?\b/i.test(t)) return { key: 'gift', label: 'a free gift with purchase' };
  if (/free shipping/i.test(t)) return { key: 'ship', label: 'free shipping' };
  return null;
}
const words = (s) => new Set(norm(s).split(' ').filter((w) => w.length > 2));
const overlap = (a, b) => { let n = 0; for (const w of a) if (b.has(w)) n++; return n / Math.max(a.size + b.size - n, 1); };

/** Un anuncio lanzado muchas veces cuenta como un mensaje: agrupa por oferta y, sin oferta, por texto parecido. */
export function groupAds(ads) {
  const groups = [];
  for (const ad of ads) {
    const offer = offerOf(ad.title) || offerOf(ad.body);
    const w = words(ad.body || ad.title);
    let g = groups.find((x) => (offer ? x.offer?.key === offer.key : !x.offer && overlap(x.w, w) >= (ad.title && norm(x.ads[0].title) === norm(ad.title) ? 0.3 : 0.6)));
    if (!g) groups.push(g = { offer, w, ads: [], texts: [] });
    g.ads.push(ad);
    if (!g.texts.some((t) => overlap(t, w) >= 0.6)) g.texts.push(w);
  }
  return groups.sort((a, b) => b.ads.length - a.ads.length || (b.offer ? 1 : 0) - (a.offer ? 1 : 0));
}
export const adLabel = (ad) => ad.title || cut(String(ad.body || '').split(/(?<=[.!?])\s/)[0], 90) || 'untitled ad';
const adItems = (ads) => ads.map((a) => ({ title: adLabel(a), url: a.url, startDate: day(a.startDate), format: a.format }));

function metaChanges(prevSrc, cur, since, mk, { newDays = null, allLong = false } = {}) {
  if (!readable(cur)) return [];
  const out = [];
  const live = cur.items.filter((a) => a.active && a.startDate);
  const known = new Set((readable(prevSrc) ? prevSrc.items : []).map((a) => a.id));
  // Nuevo = por fecha de inicio. No estar en la muestra anterior no prueba nada: la muestra es de 30.
  const fresh = live.filter((a) => day(a.startDate) >= day(since) && !known.has(a.id)).sort((a, b) => (a.startDate < b.startDate ? 1 : -1));
  const groups = groupAds(fresh);
  const when = newDays ? `in the last ${newDays} days` : `since ${fmtDate(since)}`;
  const plus = cur.complete ? '' : 'At least ';
  const emit = (g, label, evidence, sev) => out.push(mk('new_ads', g.ads.map((a) => a.id).sort().join(), {
    severity: sev, title: label, url: g.ads[0].url, evidence, items: adItems(g.ads), offer: g.offer?.label, count: g.ads.length,
  }));
  const shown = groups.slice(0, 3);
  for (const [i, g] of shown.entries()) {
    const n = g.ads.length;
    const msg = g.offer ? `pushing ${g.offer.label}` : `saying ${quote(adLabel(g.ads[0]), 70)}`;
    const t = g.texts.length;
    emit(g, `${n === 1 ? 'New Meta ad' : `${plus}${n} new Meta ads`} ${msg}`, `Launched ${when}${n > 1 && t > 1 ? `, in ${t} different versions of the copy` : n > 1 ? ', all versions of the same message' : ''}. ${g.offer || !g.ads[0].body || adLabel(g.ads[0]) === g.ads[0].body ? (g.offer ? `Newest: ${quote(adLabel(g.ads[0]), 90)}.` : '') : `Copy: ${quote(g.ads[0].body, 120)}.`}`.trim(),
      n >= 3 && g.offer ? 3 : n >= 3 || (g.offer && i === 0) ? 2 : 1);
  }
  const rest = groups.slice(3).flatMap((g) => g.ads);
  if (rest.length) emit({ ads: rest }, `${plus}${plural(rest.length, 'more new Meta ad')} with other messages`, `Launched ${when}. For example: ${quote(adLabel(rest[0]), 90)}.`, 1);

  // Anuncios longevos: al cruzar los 60 días (o todos, en la primera semana).
  const at = cur.takenAt;
  const long = live.filter((a) => {
    const age = daysBetween(a.startDate, at);
    return age >= LONG_RUN_DAYS && (allLong || daysBetween(a.startDate, since) < LONG_RUN_DAYS);
  }).sort((a, b) => (a.startDate > b.startDate ? 1 : -1));
  for (const g of groupAds(long).sort((a, b) => (a.ads[0].startDate > b.ads[0].startDate ? 1 : -1)).slice(0, allLong ? 3 : 2)) {
    const a = g.ads[0]; const first = !out.some((c) => c.kind === 'long_running_ad');
    out.push(mk('long_running_ad', g.ads.map((x) => x.id).sort().join(), {
      severity: 2, url: a.url, title: `Meta ad running for ${daysBetween(a.startDate, at)} days: ${quote(adLabel(a), 70)}`,
      evidence: `Live since ${fmtDate(a.startDate)}${g.ads.length > 1 ? `, with ${plural(g.ads.length - 1, 'other ad')} on the same offer or message also past ${LONG_RUN_DAYS} days` : ''}.${first ? " Brands tend to switch off ads that lose money, so this one is probably working. It's a signal, not proof." : ''}`, days: daysBetween(a.startDate, at),
      items: adItems(g.ads), offer: g.offer?.label, count: g.ads.length,
    }));
  }
  return out;
}

export const activeGoogle = (src) => src.items.filter((a) => a.lastShown && daysBetween(a.lastShown, src.takenAt) <= 7);
function googleChanges(prevSrc, cur, since, mk, { newDays = null } = {}) {
  if (!readable(cur)) return [];
  const known = new Set((readable(prevSrc) ? prevSrc.items : []).map((a) => a.id));
  const fresh = cur.items.filter((a) => a.firstShown && day(a.firstShown) >= day(since) && !known.has(a.id));
  if (!fresh.length) return [];
  const by = {};
  for (const a of fresh) by[a.format] = (by[a.format] || 0) + 1;
  const mix = Object.entries(by).sort((a, b) => b[1] - a[1]).map(([f, n]) => `${n} ${f}`).join(', ');
  return [mk('new_google_ads', fresh.map((a) => a.id).sort().join(), {
    severity: fresh.length >= 5 ? 2 : 1, url: fresh.find((a) => a.url)?.url,
    title: `${cur.complete || fresh.length === 1 ? '' : 'At least '}${plural(fresh.length, 'new Google ad')} (${mix})`,
    evidence: `First shown ${newDays ? `in the last ${newDays} days` : `since ${fmtDate(since)}`}, according to Google's Ads Transparency Center.`,
    items: fresh.map((a) => ({ title: `Google ${a.format} ad`, url: a.url, startDate: day(a.firstShown), format: a.format })), count: fresh.length,
  })];
}

// ---------- reseñas ----------
export const THEMES = [
  { key: 'quality', label: 'product quality or safety', re: /\bmou?ld|worm|maggot|\bbugs?\b|expired|out of date|contaminat|\b(got|made \w+|became|been) sick\b|vomit|\brash\b|allergic reaction|\bburn(ed|t|ing)\b|defect|broke\b|broken|fell apart|poor quality|cheaply made/i },
  { key: 'delivery', label: 'late or missing orders', re: /never (arrived|received|came|shipped|got)|(didn.?t|did not|hasn.?t|has not) (show|arrive|come|ship)|not received|\bdelay|weeks? (to|for them to|waiting)|still waiting|lost package|partial order|missing (item|order)|fulfill|wrong (item|order|product)/i },
  { key: 'refund', label: 'refunds', re: /refund|money back|kept my money|chargeback/i },
  { key: 'support', label: 'customer service', re: /customer (service|support|care)|no (response|reply|answer)|(never|not|stops?|won.?t|doesn.?t) respond|unhelpful|\brude\b|(anyone|someone) on the phone|ignored/i },
  { key: 'billing', label: 'subscriptions and billing', re: /subscription|auto.?(ship|renew)|kept charging|charged (me|my|twice)|unauthorized|cancel(l?ed|l?ing)? my|can.?t cancel|payment (failed|issue)/i },
];
const redact = (s) => String(s || '').replace(/\S+@\S+/g, '[email]').replace(/(\+?\d[\d\s().-]{7,}\d)/g, '[number]');

/** La frase de la reseña que habla del tema; si solo lo dice el título, el título. */
const relevant = (r, re) => String(r.text || '').split(/(?<=[.!?])\s+/).find((s) => re.test(s) && s.length > 12) || r.title || r.text;

function reviewChanges(prevSrc, cur, since, mk, { baseline = false } = {}) {
  if (cur?.status !== 'ok') return [];
  const out = [];
  const known = new Set((readable(prevSrc) ? prevSrc.items : []).map((r) => r.id));
  const pool = cur.items.filter((r) => r.date && (baseline ? daysBetween(r.date, cur.takenAt) <= 730 : day(r.date) >= day(since) && !known.has(r.id)));
  const bad = pool.filter((r) => r.rating && r.rating <= 2).sort((a, b) => (a.date < b.date ? 1 : -1));
  // Llegan las últimas 20: si todas son nuevas, puede haber más sin leer.
  const cutOff = !baseline && pool.length === cur.items.length && cur.total > cur.items.length;
  const used = [];
  const themes = THEMES.map((t) => ({ t, list: bad.filter((r) => t.re.test(`${r.title} ${r.text}`)) })).filter((x) => x.list.length).sort((a, b) => b.list.length - a.list.length);
  for (const { t, list } of themes) {
    if (used.length >= 2) break;
    if (baseline && list.length < 2) continue;
    if (used.length && list.every((r) => used.some((u) => u.has(r.id)))) continue; // las mismas quejas con otro nombre
    used.push(new Set(list.map((r) => r.id)));
    const n = list.length;
    out.push(mk('review_complaint', `${t.key}:${list.map((r) => r.id).sort().join()}`, {
      severity: n >= 3 && !baseline ? 3 : n >= 2 || t.key === 'quality' ? 2 : 1, url: list[0].url,
      title: baseline ? `${n} of the latest ${pool.length} reviews complain about ${t.label}` : `${cutOff && n > 1 ? 'At least ' : ''}${plural(n, 'new negative review')} about ${t.label}`,
      evidence: `On Trustpilot${baseline ? `, most recently on ${fmtDate(list[0].date)}` : ''}: ${list.slice(0, 2).map((r) => quote(redact(relevant(r, t.re)), 130)).join(' and ')}.`,
      items: list.map((r) => ({ title: redact(r.title), url: r.url, startDate: day(r.date), rating: r.rating })), count: n, theme: t.label,
    }));
  }
  const p = prevSrc?.trustScore; const c = cur.trustScore;
  if (!baseline && p && c && p - c >= 0.2 && cur.total >= 20) {
    out.push(mk('review_complaint', `score:${c}`, { severity: p - c >= 0.4 ? 3 : 2, before: p, after: c, url: cur.items[0]?.url, title: `Trustpilot score fell from ${p} to ${c}`, evidence: `Based on ${cur.total.toLocaleString('en-US')} reviews.` }));
  }
  return out;
}

// ---------- montaje ----------
const WEIGHT = { price_drop: 9, new_ads: 8, new_product: 7, price_rise: 6, out_of_stock: 5, long_running_ad: 4, review_complaint: 3, new_google_ads: 2, product_removed: 1, back_in_stock: 0 };
export const rank = (a, b) => b.severity - a.severity || WEIGHT[b.kind] - WEIGHT[a.kind] || (b.days || 0) - (a.days || 0) || (b.items?.length || 0) - (a.items?.length || 0) || Math.abs(b.pct || 0) - Math.abs(a.pct || 0);

function maker(cur) {
  return (kind, key, c) => ({
    id: `chg_${sha([cur.domain, cur.week, kind, key].join('|')).slice(0, 14)}`, domain: cur.domain, kind, at: cur.takenAt,
    ...c, title: cut(c.title, 170), url: c.url || `https://${cur.domain}`,
    ...(c.items ? { itemCount: c.items.length, items: c.items.slice(0, MAX_ITEMS) } : {}),
  });
}
const timed = (snap, s) => (snap?.sources?.[s] ? { takenAt: snap.takenAt, ...snap.sources[s] } : null);

/** Cambios entre dos fotos. Sin foto previa devuelve la línea base. */
export function diffSnapshots(prev, cur) {
  if (!prev) return baselineChanges(cur);
  const mk = maker(cur);
  const P = (s) => timed(prev, s); const C = (s) => timed(cur, s);
  const since = (s) => P(s)?.takenAt || prev.takenAt;
  return [
    ...productChanges(P('products'), C('products'), mk),
    ...metaChanges(P('metaAds'), C('metaAds'), since('metaAds'), mk),
    ...googleChanges(P('googleAds'), C('googleAds'), since('googleAds'), mk),
    ...reviewChanges(P('reviews'), C('reviews'), since('reviews'), mk),
  ].sort(rank);
}

/** Primera semana: no hay con qué comparar, pero las fechas de anuncios y reseñas ya cuentan algo. */
export function baselineChanges(cur, newDays = 14) {
  const mk = maker(cur);
  const C = (s) => timed(cur, s);
  const since = new Date(new Date(cur.takenAt).getTime() - newDays * DAY).toISOString();
  return [
    ...metaChanges(null, C('metaAds'), since, mk, { newDays, allLong: true }),
    ...googleChanges(null, C('googleAds'), since, mk, { newDays }),
    ...reviewChanges(null, C('reviews'), since, mk, { baseline: true }),
  ].sort(rank);
}
