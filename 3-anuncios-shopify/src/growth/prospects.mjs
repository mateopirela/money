import { db, now, newId, logEvent } from '../core/db.mjs';
import { enqueue } from '../core/jobs.mjs';
import { storeDomain } from '../core/net.mjs';
import { treg } from '../core/treg.mjs';
import { adText, daysActive } from './analysis.mjs';
import { nicheBy } from './niches.mjs';
import { searchAds, inBudget } from './reports.mjs';
import { inspectStore } from './contact.mjs';
import { findSignal } from './signal.mjs';
import { daysAgo } from './store.mjs';
import { rootDomain, storeSuppressed, storeOrders, twinContacted } from './domains.mjs';

export const MIN_DAYS = 60, LIKES = { min: 300, max: 150_000 };
const NOT_A_STORE = /(^|\.)(amazon|amzn|walmart|target|chewy|etsy|ebay|alibaba|aliexpress|iherb|sephora|ulta|facebook|fb|instagram|tiktok|youtube|linktr|pricespider|clickfunnels|pagedeck|shopify|myshopify|google|apple|linkedin|temu|shein|kickstarter)\.[a-z.]+$/;
const row = (id) => db().prepare('SELECT * FROM prospects WHERE id=? OR store_domain=?').get(id, id);
export const getProspect = (id) => { const r = row(id); return r && { ...r, signal: r.signal_json ? JSON.parse(r.signal_json) : {} }; };
export function setProspect(id, patch) {
  const p = { ...patch, updated_at: now() };
  if (p.signal) { p.signal_json = JSON.stringify(p.signal); delete p.signal; }
  const k = Object.keys(p);
  db().prepare(`UPDATE prospects SET ${k.map((c) => `${c}=?`).join(',')} WHERE id=?`).run(...k.map((c) => p[c]), id);
}
export function reject(id, reason) {
  setProspect(id, { stage: 'rejected', reject_reason: reason, contact_email: null, signal_json: null });
  logEvent('growth.reject', id, { reason });
  return { id, stage: 'rejected', reason };
}

/** Dominio raíz de una tienda propia en EE. UU., o null: subdominios de campaña (`get.`, `try.`) llevan a la misma tienda. */
export function ownStore(url) {
  let h; try { h = storeDomain(String(url)); } catch { return null; }
  if (NOT_A_STORE.test(h)) return null;
  const parts = h.split('.');
  if (!/^(com|co|shop|store|us|net|org|io|life|health|pet|love|club)$/.test(parts.at(-1))) return null;
  return rootDomain(h);
}

/** Agrupa los anuncios por tienda y aplica los filtros que no cuestan nada. */
export function candidates(ads, niche, at = Date.now()) {
  const by = new Map();
  for (const ad of ads) {
    const domain = ad.is_active !== false && ownStore(ad.link_url);
    if (!domain) continue;
    const c = by.get(domain) || { domain, pageId: ad.page_id, pageName: ad.page_name, likes: 0, oldestDays: 0, texts: [], relevant: false, productUrl: null };
    c.likes = Math.max(c.likes, Number(ad.page_likes) || 0);
    c.oldestDays = Math.max(c.oldestDays, daysActive(ad, at) || 0);
    c.relevant ||= niche.match.test(adText(ad)); c.texts.push(adText(ad).slice(0, 3000));
    const u = String(ad.link_url).split('?')[0]; if (/\/products\/[\w-]+/.test(u) && storeDomain(u) === domain) c.productUrl ||= u;
    by.set(domain, c);
  }
  return [...by.values()].map((c) => ({ ...c, reject: !c.relevant ? 'off_niche' : c.oldestDays < MIN_DAYS ? 'ads_too_recent'
    : c.likes > LIKES.max ? 'too_big' : c.likes < LIKES.min ? 'too_small' : null }));
}
export async function findProspects(slug, { search = searchAds, query } = {}) {
  const niche = nicheBy(slug);
  if (!niche) throw new Error(`unknown niche: ${slug}`);
  const n = db().prepare("SELECT COUNT(*) n FROM events WHERE kind='growth.find' AND ref=?").get(slug).n;
  const q = query || niche.queries[n % niche.queries.length];
  const ads = await search(q, 'growth-find');
  const out = [];
  for (const c of candidates(ads, niche)) {
    if (row(c.domain) || storeSuppressed({ store_domain: c.domain })) continue;
    const id = newId('pro'), { reject: why, domain, ...signal } = c;
    // de lo descartado se guarda solo el dominio y el motivo, para no volver a mirarlo
    db().prepare('INSERT INTO prospects(id,store_domain,niche,stage,score,signal_json,reject_reason,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id, domain, slug, why ? 'rejected' : 'found', signal.oldestDays, why ? null : JSON.stringify(signal), why, now(), now());
    out.push({ id, domain, stage: why ? 'rejected' : 'found', reason: why });
  }
  logEvent('growth.find', slug, { q, ads: ads.length, found: out.filter((x) => !x.reason).length, rejected: out.filter((x) => x.reason).length });
  return out;
}

const live = {
  inspect: inspectStore, search: searchAds,
  research: async (a) => (await import('../research/index.mjs')).researchStore(a),
  verify: async (email) => {
    const r = await treg('treg.people.email.verify', { email }, { customerId: 'growth-verify', maxCostUsd: 0.005 });
    return r.data?._treg?.verification?.verdict || r.data?.output?.status || 'unknown';
  },
};
/** found → qualified: primero lo gratis (web y contacto), después lo que cuesta (anuncios, investigación, verificación). */
export async function qualify(ref, deps = {}) {
  const d = { ...live, ...deps }, p = getProspect(ref);
  if (!p) throw new Error(`unknown prospect: ${ref}`);
  const { id, signal: s } = p;
  if (p.stage !== 'found') return { id, stage: p.stage };
  try {
    const site = await d.inspect(p.store_domain);
    if (site.reject) return reject(id, site.reject);
    const known = { id, store_domain: p.store_domain, signal: { shop: site.storefront?.shop } }; // con su dirección de Shopify puede ser alguien a quien ya conocemos
    if (storeSuppressed(known) || storeOrders(known) || twinContacted(known)) return reject(id, 'already_known');
    if (d.search === searchAds && !inBudget(0.015)) return { id, stage: 'found', reason: 'daily_budget' };
    const own = (await d.search(s.pageName, 'growth-find')).filter((a) => a.is_active !== false && (String(a.page_id) === String(s.pageId) || ownStore(a.link_url) === p.store_domain));
    const texts = [...new Set([...s.texts, ...own.map((a) => adText(a).slice(0, 3000))])];
    const brief = await d.research({ storeUrl: `https://${p.store_domain}`, ...(s.productUrl && { productUrl: s.productUrl }), customerId: 'growth-research' });
    const { signal, reason } = findSignal(brief, texts);
    if (!signal) return reject(id, reason);
    const status = await d.verify(site.email);
    if (status !== 'valid') return reject(id, `email_${String(status).slice(0, 20)}`);
    setProspect(id, { stage: 'qualified', contact_email: site.email, contact_source: site.source, email_status: status, signal: { ...signal, shop: known.signal.shop, oldestDays: s.oldestDays, tries: s.tries } });
    logEvent('growth.qualified', id, { theme: signal.theme, count: signal.count });
    return { id, stage: 'qualified' };
  } catch (e) {
    const tries = (s.tries || 0) + 1;
    if (e.permanent || tries >= 3) return reject(id, `error_${e.code || 'fetch'}`);
    setProspect(id, { signal: { ...s, tries } });
    return { id, stage: 'found', reason: String(e.code || e.message).slice(0, 100) };
  }
}
export function queueSample(id) {
  enqueue('sample.internal', { prospectId: id }, { dedupeKey: `sample:${id}` });
  setProspect(id, { stage: 'sampled' });
}
/** Mira cómo van las muestras y las compras, y borra datos de contacto que ya no hacen falta. */
export function advanceStages() {
  const d = db();
  for (const p of d.prepare("SELECT * FROM prospects WHERE stage='sampled'").all()) {
    const o = d.prepare('SELECT id,status FROM orders WHERE id=? OR external_ref=?').get(p.sample_order_id, `prospect:${p.id}`);
    if (o?.status === 'delivered') setProspect(p.id, { stage: 'ready', sample_order_id: o.id });
    else if (['failed', 'needs_input', 'refunded'].includes(o?.status) || (!o && p.updated_at < daysAgo(5))) reject(p.id, 'sample_failed');
  }
  for (const p of d.prepare("SELECT id FROM prospects WHERE touches>0 AND stage NOT IN ('won','suppressed')").all().filter(({ id }) => storeOrders(getProspect(id), "o.amount_usd>0 AND o.status<>'refunded'"))) {
    setProspect(p.id, { stage: 'won' }); logEvent('growth.won', p.id);
  }
  for (const p of d.prepare("SELECT id FROM prospects WHERE stage='contacted' AND last_touch_at<?").all(daysAgo(21))) setProspect(p.id, { stage: 'lost', reject_reason: 'no_answer' });
  d.prepare("UPDATE prospects SET contact_email=NULL, signal_json=NULL WHERE stage='lost' AND updated_at<?").run(daysAgo(180));
  d.prepare("UPDATE messages SET to_addr='removed', body=NULL WHERE channel='outreach' AND created_at<?").run(daysAgo(400));
}
