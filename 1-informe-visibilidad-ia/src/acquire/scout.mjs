import { get, insert, update, tx, logEvent } from '../db.mjs';
import { ownDomain, slugify, stateCode, suppressedRow, parse } from './util.mjs';

const ENDPOINT = 'treg.google.serp.maps';
const VERTICALS = {
  'dental implants': {
    queries: ['dental implants in {place}', 'implant dentist {place}', 'periodontist oral surgeon dental implants {place}'],
    allow: /dent(al|ist)|implant|periodont|prosthodont|oral (and maxillofacial )?surgeon/i,
    deny: /laborator|school|supply|insurance|university|college|manufactur|animal|veterin/i,
  },
};
const rulesFor = (vertical) => VERTICALS[vertical.toLowerCase()] || {
  queries: ['{vertical} in {place}', 'best {vertical} {place}'].map((q) => q.replaceAll('{vertical}', vertical)),
  // Sin reglas propias, basta con que la categoría comparta la raíz de alguna palabra del rubro.
  allow: new RegExp(vertical.toLowerCase().split(/\W+/).filter((w) => w.length > 2).map((w) => w.slice(0, Math.max(4, w.length - 3))).join('|') || '$^', 'i'),
  deny: /school|supply|wholesal/i,
};
const AGENCY = {
  queries: ['local SEO agency in {place}', 'dental marketing agency {place}'],
  allow: /marketing|seo|advertis|internet|web ?site|web design/i,
  deny: /print|sign shop|school|call center|telemarket/i,
};

const cityKey = (s) => slugify(String(s || '').replace(/\bsaint\b/i, 'st').replace(/\bfort\b/i, 'ft'));

async function search(ctx, { queries, city, state, tag }) {
  const places = [];
  const day = ctx.now().toISOString().slice(0, 10);
  for (const [i, t] of queries.entries()) {
    const q = t.replaceAll('{place}', `${city}, ${state}`);
    const { data } = await ctx.treg.call(ENDPOINT, {
      body: { q, country: 'us' }, customer: 'house', feature: 'scout', maxCostUsd: 0.005,
      idempotencyKey: `scout-${tag}-${slugify(`${city}-${state}`)}-${i}-${day}`,
    });
    const rows = data?.output?.places ?? data?.places;
    if (Array.isArray(rows)) places.push(...rows);
  }
  return places;
}

/** Filtra y quita repetidos. Devuelve filas limpias y el recuento de descartes por motivo. */
export function cleanPlaces(places, { city, state, allow, deny }) {
  const kept = [], dropped = {}, ids = new Set(), byDomain = new Map();
  const drop = (why) => { dropped[why] = (dropped[why] || 0) + 1; };
  for (const p of places) {
    const name = String(p?.name || '').replace(/\s+/g, ' ').trim();
    if (!name || !p.place_id) { drop('incomplete'); continue; }
    if (ids.has(p.place_id)) { drop('duplicate'); continue; }
    ids.add(p.place_id);
    if (p.business_status && String(p.business_status).toLowerCase() !== 'operational') { drop('closed'); continue; }
    if (cityKey(p.city) !== cityKey(city) || stateCode(p.region) !== stateCode(state)) { drop('out_of_city'); continue; }
    const cats = [p.category, ...(Array.isArray(p.categories) ? p.categories : [])].filter(Boolean).map(String);
    if (deny.test(p.category || '') || !cats.some((c) => allow.test(c) && !deny.test(c))) { drop('category'); continue; }
    const row = {
      place_id: String(p.place_id), name, website: p.website || null, domain: p.website ? ownDomain(p.website) : null, phone: p.phone || null,
      address: p.street || p.address || null, city, state: stateCode(state), rating: Number(p.rating) || null, reviews: Number(p.review_count) || 0,
      raw_json: JSON.stringify({ cid: p.cid ?? null, category: p.category ?? null, categories: cats }),
    };
    const twin = row.domain && byDomain.get(row.domain);
    if (twin) {
      drop('duplicate');
      if (row.reviews > twin.reviews) Object.assign(twin, row);
      continue;
    }
    if (row.domain) byDomain.set(row.domain, row);
    kept.push(row);
  }
  return { kept, dropped };
}

function save(ctx, rows, { vertical, channel, minReviews }) {
  const at = ctx.now().toISOString();
  let businesses = 0, prospects = 0;
  tx(ctx.db, () => {
    for (const r of rows) {
      const old = get(ctx.db, 'SELECT * FROM businesses WHERE place_id=?', r.place_id)
        || (r.domain && get(ctx.db, 'SELECT * FROM businesses WHERE domain=? AND city=? AND vertical=?', r.domain, r.city, vertical));
      let id = old?.id;
      if (old) update(ctx.db, 'businesses', id, { name: r.name, website: r.website || old.website, domain: r.domain || old.domain, phone: r.phone || old.phone, address: r.address || old.address, rating: r.rating ?? old.rating, reviews: r.reviews, place_id: old.place_id || r.place_id, raw_json: JSON.stringify({ ...parse(old.raw_json), ...parse(r.raw_json) }) });
      else { id = insert(ctx.db, 'businesses', { ...r, vertical, created_at: at }); businesses++; }
      // Los de pocas reseñas se guardan para comparar en el estudio, pero no son prospectos.
      if (r.reviews < minReviews || !r.domain) continue;
      if (get(ctx.db, 'SELECT 1 FROM prospects WHERE business_id=?', id) || suppressedRow(ctx, { domain: r.domain, businessId: id })) continue;
      if (get(ctx.db, 'SELECT 1 FROM customers WHERE business_id=?', id)) continue;
      insert(ctx.db, 'prospects', { business_id: id, channel, state: 'new', created_at: at, updated_at: at });
      prospects++;
    }
  });
  return { businesses, prospects };
}

async function scout(ctx, { rules, tag, vertical, channel, city, state, minReviews }) {
  const places = await search(ctx, { queries: rules.queries, city, state, tag });
  const { kept, dropped } = cleanPlaces(places, { city, state, allow: rules.allow, deny: rules.deny });
  const saved = save(ctx, kept, { vertical, channel, minReviews });
  const out = { found: places.length, kept: kept.length, dropped, ...saved };
  logEvent(ctx, 'scout.done', `city:${slugify(`${city}-${state}`)}`, { channel, ...out });
  return out;
}

export function scoutCity(ctx, { vertical, city, state }) {
  return scout(ctx, { rules: rulesFor(vertical), tag: slugify(vertical), vertical, channel: 'clinic', city, state, minReviews: ctx.config.market.minReviews });
}

/** Agencias de SEO local: comprarían el informe con su marca. */
export function scoutAgencies(ctx, { city, state }) {
  return scout(ctx, { rules: AGENCY, tag: 'agency', vertical: 'seo agency', channel: 'agency', city, state, minReviews: 5 });
}
