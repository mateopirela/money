// Con quién se compara: las fichas de Google Maps de esa ciudad y ese servicio.
import { get, all, tx, insert, logEvent } from '../db.mjs';
import { normalizeVertical, verticalKey } from '../questions.mjs';
import { scoutCity, cleanPlaces } from '../acquire/scout.mjs';
import { slugify, stateCode, getSetting, setSetting } from '../acquire/util.mjs';
import { sameBrand } from './match.mjs';

export const MIN_COMPARABLES = 5;
const FRESH_DAYS = 45, DAY = 86_400_000;

const cityKey = (s) => slugify(String(s || '').replace(/\bsaint\b/i, 'st').replace(/\bfort\b/i, 'ft').replace(/\bmount\b/i, 'mt'));
const slot = ({ vertical, city, state }) => `listings.${slugify(verticalKey(vertical))}.${cityKey(city)}.${String(state).toLowerCase()}`;
const parse = (s) => { try { return JSON.parse(s) || {}; } catch { return {}; } };

/** Negocios de la zona. Una ficha guardada para otro servicio también cuenta si salió al buscar este. */
export function localBusinesses(ctx, market) {
  const ids = new Set(getSetting(ctx, slot(market))?.ids || []);
  const city = cityKey(market.city), vertical = verticalKey(market.vertical);
  return all(ctx.db, 'SELECT * FROM businesses WHERE lower(state)=lower(?) ORDER BY id', market.state)
    .filter((b) => ids.has(b.id) || (cityKey(b.city) === city && verticalKey(b.vertical) === vertical));
}

/** Los de la zona y siempre el del estudio. Los de poblaciones vecinas ayudan a no confundir nombres. */
export function knownBusinesses(ctx, study, extraIds = []) {
  const list = localBusinesses(ctx, study);
  const have = new Set(list.map((b) => b.id));
  const vertical = verticalKey(study.vertical);
  const rest = all(ctx.db, 'SELECT * FROM businesses WHERE lower(state)=lower(?) ORDER BY id', study.state).filter((b) => !have.has(b.id) && verticalKey(b.vertical) === vertical);
  for (const b of rest.slice(0, 400)) { list.push(b); have.add(b.id); }
  for (const id of [study.business_id, ...extraIds]) {
    if (id && !have.has(id)) { const b = get(ctx.db, 'SELECT * FROM businesses WHERE id=?', id); if (b) { list.push(b); have.add(id); } }
  }
  return list;
}

/** Competidores con los que se puede comparar a `own` en ese mercado: sin él mismo ni sus otras sedes. */
export function comparables(ctx, market, own) {
  const out = [];
  for (const b of localBusinesses(ctx, market)) if (b.id !== own?.id && !(own && sameBrand(b, own)) && !out.some((o) => sameBrand(o, b))) out.push(b);
  return out;
}

/** Búsqueda amplia: también poblaciones vecinas y cualquier categoría, porque aquí Google ya eligió por la pregunta. */
async function searchWide(ctx, { vertical, city, state }) {
  const places = [];
  for (const [i, q] of [`${vertical} near ${city}, ${state}`, `${vertical} ${city} ${state} area`, `top rated ${vertical} ${city}, ${state}`].entries()) {
    const { data } = await ctx.treg.call('treg.google.serp.maps', { body: { q, country: 'us' }, customer: 'house', feature: 'scout', maxCostUsd: 0.005, idempotencyKey: `wide-${slugify(`${vertical}-${city}-${state}`)}-${i}-${ctx.now().toISOString().slice(0, 10)}` });
    const rows = data?.output?.places ?? data?.places;
    if (Array.isArray(rows)) places.push(...rows);
  }
  const cities = [...new Set(places.filter((p) => stateCode(p?.region) === stateCode(state) && p.city).map((p) => String(p.city)))];
  const kept = cities.flatMap((c) => cleanPlaces(places, { city: c, state, allow: /./, deny: /laborator|school|suppl|insurance|universit|manufactur|wholesal|marketing/i }).kept);
  tx(ctx.db, () => {
    for (const r of kept) {
      if (get(ctx.db, 'SELECT 1 FROM businesses WHERE place_id=?', r.place_id) || (r.domain && get(ctx.db, 'SELECT 1 FROM businesses WHERE domain=? AND lower(city)=lower(?) AND state=?', r.domain, r.city, r.state))) continue;
      insert(ctx.db, 'businesses', { ...r, vertical, created_at: ctx.now().toISOString() });
    }
  });
}

/**
 * Antes de medir: que haya con quién comparar. Gasta a nombre de `customer` y no crea prospectos.
 * Devuelve cuántos comparables quedan, para que el informe lo diga si son pocos.
 */
export async function ensureListings(ctx, { vertical: typed, city, state, businessId, customer }) {
  const market = { vertical: normalizeVertical(typed), city, state };
  const own = businessId && get(ctx.db, 'SELECT * FROM businesses WHERE id=?', businessId);
  const count = () => comparables(ctx, market, own).length;
  // Las filas que solo existen porque alguien pidió un informe no prueban que la ciudad se haya buscado.
  const searched = () => comparables(ctx, market, own).filter((b) => { const r = parse(b.raw_json); return r.source !== 'checkout' || 'cid' in r; }).length;
  const key = slot(market);
  let seen = getSetting(ctx, key);
  if (seen && ctx.now() - new Date(seen.at) > FRESH_DAYS * DAY) seen = { ids: seen.ids };
  if (!seen?.at && searched() >= MIN_COMPARABLES) return count();

  const found = new Set();
  const quiet = {
    ...ctx,
    // scoutCity solo crea prospectos a partir de `minReviews`: con infinito, ninguno.
    config: { ...ctx.config, market: { ...ctx.config.market, minReviews: Infinity } },
    treg: { ...ctx.treg, call: async (id, o) => {
      const r = await ctx.treg.call(id, { ...o, customer });
      for (const p of r.data?.output?.places ?? r.data?.places ?? []) if (p?.place_id) found.add(String(p.place_id));
      return r;
    } },
  };
  const save = (broad) => {
    const ids = new Set(seen?.ids || []);
    for (const p of found) { const b = get(ctx.db, 'SELECT id, state FROM businesses WHERE place_id=?', p); if (b && b.state === stateCode(state)) ids.add(b.id); }
    seen = { at: seen?.at || ctx.now().toISOString(), ids: [...ids], broad };
    setSetting(ctx, key, seen);
  };
  if (!seen?.at) { await scoutCity(quiet, market); save(false); }
  if (count() < MIN_COMPARABLES && !seen.broad) {
    found.clear();
    await searchWide(quiet, market);
    save(true);
  }
  logEvent(ctx, 'listings.ready', null, { ...market, comparables: count(), broad: Boolean(seen.broad) });
  return count();
}
