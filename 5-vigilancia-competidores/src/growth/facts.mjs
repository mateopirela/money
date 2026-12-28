// Cálculo puro de los informes de nicho: de dos fotos de tienda salen los datos de una marca,
// y de los datos de las marcas salen los del nicho. Aquí no se lee ni se guarda nada.
const DAY = 86400000;
const LIST_MAX = 10;
/** Con menos marcas o productos no hay informe: sería ruido presentado como dato. */
export const MIN_BRANDS = 4;
export const MIN_PRODUCTS = 60;
export const MIN_COMPARED = 3;
export const MIN_CHANGES = 3;

export function median(xs) {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1;
  return Math.round((a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2) * 100) / 100;
}
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const cut = (s, n = 90) => { const c = [...String(s || '')]; return c.length > n ? `${c.slice(0, n - 1).join('').trimEnd()}…` : c.join(''); };

/** ¿Es un producto del nicho? Fuera tazas, tarjetas regalo, artículos a $0… */
export function matcher(niche) {
  const inc = niche.include ? new RegExp(niche.include, 'i') : null;
  const exc = niche.exclude ? new RegExp(niche.exclude, 'i') : null;
  return (p) => {
    const s = `${p.title} ${p.type || ''}`;
    return p.price > 0 && (!inc || inc.test(s)) && !(exc && exc.test(s));
  };
}

/** Una lectura cortada o un cambio de moneda parecen rebajas masivas: ante la duda no se compara. */
function comparable(prev, cur, isOurs) {
  if (prev?.status !== 'ok' || cur?.status !== 'ok') return false;
  const [a, b] = [prev.items.filter(isOurs), cur.items.filter(isOurs)];
  if (!a.length || !b.length) return false;
  if (Math.abs(a.length - b.length) > 20 && Math.min(a.length, b.length) / Math.max(a.length, b.length) < 0.6) return false;
  const before = new Map(a.map((p) => [p.handle, p.price]));
  const ratios = b.filter((p) => before.has(p.handle)).map((p) => p.price / before.get(p.handle));
  const r = median(ratios);
  return r !== null && r >= 0.5 && r <= 2;
}

/** Datos de una marca esta semana. prev es la foto de la semana anterior exacta, o null. */
export function brandFacts(brand, prev, cur, niche, now) {
  const isOurs = matcher(niche);
  const src = cur?.sources?.products;
  const items = src?.status === 'ok' ? src.items.filter(isOurs) : [];
  const out = {
    domain: brand.domain, name: brand.name, ok: items.length > 0, complete: !!src?.complete,
    prices: items.map((p) => p.price), outOfStock: items.filter((p) => p.available === false).length,
    compared: false, drops: [], rises: [], launches: [], counts: { drops: 0, rises: 0, launches: 0 },
    ads: adFacts(cur?.sources?.metaAds, now),
  };
  const old = prev?.sources?.products;
  if (!out.ok || !comparable(old, src, isOurs)) return out;
  out.compared = true;

  const before = new Map(old.items.map((p) => [p.handle, p]));
  const moves = [];
  for (const p of items) {
    const o = before.get(p.handle);
    if (!o || !isOurs(o)) continue;
    // Si cambian las opciones o solo se mueve un extremo del precio, puede ser un tamaño nuevo y no una rebaja.
    if (o.variants && p.variants && o.variants !== p.variants) continue;
    const pct = ((p.price - o.price) / o.price) * 100;
    const maxMove = (p.priceMax ?? p.price) - (o.priceMax ?? o.price);
    if (Math.abs(pct) < 1 || Math.sign(maxMove) !== Math.sign(pct)) continue;
    moves.push({ title: cut(p.title), url: p.url, from: o.price, to: p.price, pct: Math.round(pct) || Math.sign(pct) });
  }
  const top = (l) => l.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, LIST_MAX);
  const drops = moves.filter((m) => m.pct < 0); const rises = moves.filter((m) => m.pct > 0);
  // "Nuevo" exige que la muestra anterior estuviera entera.
  const titles = new Set(old.items.map((p) => norm(p.title)));
  const fresh = old.complete ? items.filter((p) => !before.has(p.handle) && !titles.has(norm(p.title))) : [];
  out.launchesKnown = !!old.complete;
  out.counts = { drops: drops.length, rises: rises.length, launches: fresh.length };
  out.drops = top(drops); out.rises = top(rises);
  out.launches = fresh.slice(0, LIST_MAX).map((p) => ({ title: cut(p.title), url: p.url, price: p.price }));
  return out;
}

function adFacts(src, now) {
  if (src?.status === 'empty') return { status: 'none', seen: 0, complete: true, oldest: null };
  if (src?.status !== 'ok') return { status: 'unknown', seen: 0, complete: false, oldest: null };
  const live = src.items.filter((a) => a.active !== false);
  const old = live.filter((a) => a.startDate && a.url).sort((a, b) => (a.startDate < b.startDate ? -1 : 1))[0];
  return {
    status: 'ok', seen: live.length, complete: !!src.complete,
    oldest: old ? { url: old.url, startDate: old.startDate.slice(0, 10), format: old.format || 'ad', days: Math.max(0, Math.floor((now - new Date(old.startDate)) / DAY)) } : null,
  };
}

/** Datos del nicho. Se recalculan al pintar, así retirar una marca también la quita de los totales. */
export function aggregate(brands) {
  const ok = brands.filter((b) => b.ok);
  const compared = ok.filter((b) => b.compared);
  const prices = ok.flatMap((b) => b.prices);
  const flat = (k) => compared.flatMap((b) => b[k].map((x) => ({ ...x, brand: b.name, domain: b.domain })));
  const total = (k) => compared.reduce((n, b) => n + b.counts[k], 0);
  const byPct = (a, b) => Math.abs(b.pct) - Math.abs(a.pct);
  return {
    brands: ok.length, products: prices.length, medianPrice: median(prices),
    outOfStock: ok.reduce((n, b) => n + b.outOfStock, 0),
    compared: compared.length, comparedProducts: compared.reduce((n, b) => n + b.prices.length, 0),
    drops: total('drops'), rises: total('rises'), launches: total('launches'),
    topDrops: flat('drops').sort(byPct).slice(0, LIST_MAX), topRises: flat('rises').sort(byPct).slice(0, LIST_MAX),
    newProducts: compared.flatMap((b) => b.launches.slice(0, 4).map((x) => ({ ...x, brand: b.name }))).slice(0, 12),
    oldestAds: ok.filter((b) => b.ads.oldest).map((b) => ({ ...b.ads.oldest, brand: b.name, complete: b.ads.complete })).sort((a, b) => b.days - a.days),
  };
}

/** Motivo para NO publicar, o null. `hasEarlier`: ya hay algún informe de este nicho. */
export function holdReason(agg, hasEarlier) {
  if (agg.brands < MIN_BRANDS) return 'few_brands';
  if (agg.products < MIN_PRODUCTS) return 'few_products';
  if (!hasEarlier) return null; // el primero es la foto de partida
  if (agg.compared < MIN_COMPARED) return 'no_comparison';
  if (agg.drops + agg.rises + agg.launches < MIN_CHANGES) return 'quiet_week';
  return null;
}
