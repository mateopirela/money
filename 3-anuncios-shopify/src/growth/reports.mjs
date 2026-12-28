import { treg } from '../core/treg.mjs';
import { logEvent, now } from '../core/db.mjs';
import { NICHES, nicheBy } from './niches.mjs';
import { analyse } from './analysis.mjs';
import { gdb, kvGet, kvSet, daysAgo } from './store.mjs';

export const REFRESH_DAYS = 28, STALE_DAYS = 75, MAX_CALL_USD = 0.005;
export const GROWTH_DAILY_USD = 0.03;
const key = (slug) => `growth:report:${slug}`;

export function growthSpent(sinceIso = now().slice(0, 10)) {
  return gdb().prepare("SELECT COALESCE(SUM(cost_micro),0) c FROM treg_calls WHERE customer_id LIKE 'growth-%' AND created_at>=?").get(sinceIso).c / 1e6;
}
export const inBudget = (usd = MAX_CALL_USD) => growthSpent() + usd <= GROWTH_DAILY_USD;

export async function searchAds(q, customerId) {
  const r = await treg('treg.meta-ads.library.search', { q, country: 'US' }, { customerId, maxCostUsd: MAX_CALL_USD });
  const ads = r.data?.output?.ads;
  if (!Array.isArray(ads)) throw new Error('ads search: unexpected answer');
  return ads;
}
/** Solo se guardan agregados. Una muestra pequeña no pisa un informe bueno, pero queda anotada. */
export async function refreshReport(slug, search = searchAds) {
  const niche = nicheBy(slug);
  const ads = [];
  for (const q of niche.queries) {
    if (search === searchAds && !inBudget()) break;
    ads.push(...await search(q, 'growth-ideas'));
  }
  const r = analyse(ads, niche);
  const old = kvGet(key(slug));
  kvSet(`growth:tried:${slug}`, now());
  if (r.enough || !old?.enough) kvSet(key(slug), r);
  logEvent('growth.report', slug, { sample: r.sample, advertisers: r.advertisers, published: r.enough });
  return r;
}
/** Un nicho por pasada: el que lleve más tiempo sin intentarse, si ya toca. */
export const nextNiche = () => NICHES.map((n) => ({ slug: n.slug, at: kvGet(`growth:tried:${n.slug}`) || '' }))
  .filter((x) => x.at < daysAgo(REFRESH_DAYS)).sort((a, b) => a.at.localeCompare(b.at))[0]?.slug ?? null;

/** Un informe viejo se retira solo: la página promete datos con fecha reciente. */
export function reportFor(slug) {
  const r = nicheBy(slug) && kvGet(key(slug));
  return r?.enough && r.sampledAt > daysAgo(STALE_DAYS) ? r : null;
}
export const published = () => NICHES.map((n) => ({ niche: n, report: reportFor(n.slug) })).filter((x) => x.report);
