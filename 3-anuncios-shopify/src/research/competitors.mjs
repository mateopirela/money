import { treg } from '../core/treg.mjs';
import { kvGet, kvSet } from '../core/db.mjs';
import { storeDomain } from '../core/net.mjs';
import { norm, isEnglish } from './util.mjs';

const DAY = 86_400_000;
const GENERIC = new Set('the and for with a an of in to by our your new original classic premium best pro plus max mini ultra kit set pack packs bundle starter variety combo duo trio case size count ct oz lb lbs ml mg g x single regular large small medium natural organic daily formula edition collection product products default type simple physical goods merchandise accessories general other all flavor flavored finished good item items active'.split(' '));

const WHO = /^(dogs?|cats?|pets?|horses?|men|women|kids|baby|babies|toddlers|teens)$/;
/** What a shopper would call this product. `corpus` (description + reviews) decides between the title's words and the store's category. */
function baseQuery({ title, type, storeName, vendor, corpus = '' }) {
  const brand = new Set(norm(`${storeName} ${vendor}`).split(' '));
  const tidy = (s) => norm(String(s).split(/\s[-–—|:(]|[(|,:]/)[0].replace(/[™®©]/g, '')).split(' ').filter((w) => w && !/^\d/.test(w) && !brand.has(w) && !GENERIC.has(w));
  const [, main, , extra = ''] = String(title).match(/^(.*?)(?:\s(with|for)\s(.*))?$/i);
  const core = tidy(main); const what = tidy(extra); const kind = tidy(String(type || '').split(/[>/]/).pop()).slice(-3);
  const options = [];
  if (core.length && /\swith\s/i.test(title) && what.length >= 2 && what.length <= 3) options.push({ q: [...what, core.at(-1)], probe: what }); // "wand with red light therapy"
  const who = WHO.test(what[0] || '') ? [what[0].replace(/^(dog|cat|pet|horse)s$/, '$1')] : [];
  for (const k of [3, 2]) if (core.length >= Math.min(k, 2)) options.push({ q: [...who, ...core.slice(-k)], probe: core.slice(-k) }); // English puts the noun last
  if (kind.length >= 2) options.push({ q: kind, probe: kind.slice(-2) });
  const mixed = [...core.filter((w) => !kind.includes(w)).slice(-2), ...kind];
  if (!options.length) return (mixed.length ? mixed : core).join(' ');
  const text = ` ${norm(corpus)} `;
  const hits = (o) => text.split(` ${o.probe.join(' ')}`).length - 1;
  return options.reduce((best, o) => (hits(o) > hits(best) * 1.5 + 1 ? o : best)).q.join(' ');
}

export function nicheQuery(input) {
  const q = baseQuery(input);
  const text = norm(input.corpus); const total = text.split(' ').length;
  // "Bed" from a dog brand: without the animal the search returns people's beds
  const [who, seen] = [['dog', /\b(?:dogs?|pups?|puppy)\b/g], ['cat', /\b(?:cats?|kitty|kitten)\b/g]].map(([w, re]) => [w, (text.match(re) || []).length]).sort((a, b) => b[1] - a[1])[0];
  return seen > 5 && seen / total > 0.008 && !new RegExp(`\\b(?:${who}|pet|puppy|kitten)`).test(q) ? `${who} ${q || 'products'}` : q;
}

const HOOKS = [
  ['customer quote', (t) => /^["“”']|[-–—] ?[A-Z][a-z]+ [A-Z]\.?$|\b(?:says|said) [A-Z]/.test(t)],
  ['discount or limited offer', (t) => /\d+ ?% off|\bsave (?:up to )?\$?\d|\bbogo\b|buy \d.{0,12}get|\bfree (?:gift|bag|shipping)|\bsale\b|limited time|ends (?:soon|tonight|today)/i.test(t)],
  ['free trial or guarantee', (t) => /risk[- ]free|money[- ]back|guarantee|try (?:it|us|\w+) (?:free|for)/i.test(t)],
  ['numbered list', (t) => /^\W*(?:\d+|three|five|seven|ten) (?:\w+ ){0,2}(?:reasons|signs|ways|things|mistakes|tips|benefits|foods|ingredients)/i.test(t)],
  ['question about the problem', (t) => /\?/.test(t)],
  ['if this is you, then', (t) => /^\W*(?:if (?:you|your)|when (?:you|your)|for (?:anyone|people|those))/i.test(t)],
  ['how many people already bought', (t) => /\d[\d,.]*\s?(?:k|m|\+|million|thousand)?\+? (?:\w+ ){0,2}(?:customers|people|dogs|pets|parents|reviews|women|men|families|sold|bottles)/i.test(t)],
  ['stop or avoid something', (t) => /^\W*(?:stop|don'?t|never|avoid|ditch|say goodbye|quit|tired of|no more)\b/i.test(t)],
  ['comparison with the usual option', (t) => /\bvs\.?\b|unlike|instead of|other (?:brands|products)|better than|alternative/i.test(t)],
  ['expert or science backing', (t) => /doctor|vet(?:s|erinar)|dermatolog|clinical|science|scientif|expert|nutritionist/i.test(t)],
];
const opening = (t) => t.split(/\n/)[0].slice(0, 160).replace(/[’‘]/g, "'");
export const hookOf = (text) => HOOKS.find(([, f]) => f(opening(text)))?.[0] || 'direct benefit statement';

export function patterns(ads) {
  const by = Map.groupBy(ads.filter((a) => a.daysActive >= 60), (a) => hookOf(a.text));
  return [...by].map(([hook, list]) => {
    const d = list.map((a) => a.daysActive).sort((a, b) => a - b); const m = d.length >> 1;
    return { hook, count: list.length, medianDaysActive: d.length % 2 ? d[m] : Math.round((d[m - 1] + d[m]) / 2) };
  }).sort((a, b) => b.count - a.count || b.medianDaysActive - a.medianDaysActive);
}

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const squash = (s) => norm(s).replaceAll(' ', '');
/** `about`: the niche query. Ads that do not talk about that product are search noise. */
export function normalizeAds(rows, { domain = '', name = '', about = '', at = Date.now() } = {}) {
  const words = norm(about).split(' ').filter((w) => w.length > 2).map((w) => w.replace(/s$/, ''));
  const seen = new Set(); const perPage = {};
  return rows.map((a) => {
    const text = [a.body, a.title].map((x) => String(x || '').trim()).find((x) => x && !/\{\{/.test(x)) || '';
    const start = Date.parse(a.start_date); const end = a.end_date ? Date.parse(a.end_date) : at;
    const f = String(a.display_format || '').toLowerCase();
    return { raw: a, advertiser: a.page_name || '', text: text.slice(0, 1200), startDate: Number.isNaN(start) ? '' : new Date(start).toISOString().slice(0, 10),
      daysActive: Number.isNaN(start) ? 0 : Math.max(0, Math.round((Math.min(end, at) - start) / DAY)), format: f === 'video' || f === 'image' ? f : 'dynamic',
      url: a.ad_url || `https://www.facebook.com/ads/library/?id=${a.ad_archive_id}` };
  }).filter(({ raw, advertiser, text }) => {
    const key = `${advertiser}${norm(text).slice(0, 120)}`;
    const own = (domain && (hostOf(raw.link_url) === domain || hostOf(raw.link_url).endsWith(`.${domain}`) || norm(raw.link_caption).includes(norm(domain)))) || (name.length > 2 && squash(advertiser).includes(squash(name)));
    const hay = ` ${norm(`${advertiser} ${raw.body} ${raw.title} ${raw.link_url}`)}`;
    const label = ` ${norm(`${advertiser} ${raw.title} ${raw.link_url}`)}`;
    // the product is named in the title, link or advertiser, or as a phrase in the text; loose words also appear in novels and stories
    const relevant = !words.length || label.includes(` ${words.at(-1)}`) || (words.length > 1 && new RegExp(` ${words.at(-2)}s? ${words.at(-1)}`).test(hay)) || (words.length > 2 && words.every((w) => hay.includes(` ${w}`)));
    if (!text || own || seen.has(key) || !isEnglish(text) || !relevant) return false;
    seen.add(key); perPage[advertiser] = (perPage[advertiser] || 0) + 1;
    return perPage[advertiser] <= 6;
  }).map(({ raw, ...ad }) => ad).sort((a, b) => b.daysActive - a.daysActive);
}

async function cached(key, endpoint, body, customerId) {
  const hit = kvGet(key);
  if (hit && Date.now() - hit.at < DAY) return { rows: hit.rows, costUsd: 0 };
  const r = await treg(endpoint, body, { customerId, maxCostUsd: 0.005, preferFree: false });
  const rows = (r.data?.output?.ads || r.data?.rows || []).map(({ ad_archive_id, ad_url, body: text, title, display_format, start_date, end_date, page_name, link_url, link_caption }) => ({ ad_archive_id, ad_url, body: text, title, display_format, start_date, end_date, page_name, link_url, link_caption }));
  kvSet(key, { at: Date.now(), rows });
  return { rows, costUsd: r.costUsd };
}

/** Never throws: without competitors the ads can still be written. */
export async function competitorAds({ store, title, type, vendor, corpus, competitors = [], customerId, warnings }) {
  const q = nicheQuery({ title, type, storeName: store.name, vendor, corpus });
  const tasks = [];
  for (const c of competitors.map((x) => String(x).trim()).filter(Boolean).slice(0, 3)) {
    let domain = null; try { domain = storeDomain(c); } catch { /* a name, not a domain */ }
    tasks.push(domain
      ? { label: domain, run: () => cached(`research:adv:${domain}`, 'treg.meta-ads.library.advertiser', { company_domain: domain }, customerId) }
      : { label: c, name: c, run: () => cached(`research:ads:${norm(c)}`, 'treg.meta-ads.library.search', { q: c, country: 'US' }, customerId) });
  }
  if (q) tasks.push({ label: q, about: q, run: () => cached(`research:ads:${q}`, 'treg.meta-ads.library.search', { q, country: 'US' }, customerId) });
  let costUsd = 0; const ads = [];
  for (const r of await Promise.all(tasks.map(async (t) => { try { return { ...t, ...(await t.run()) }; } catch (e) { return { ...t, error: e }; } }))) {
    if (r.error) { warnings.push(`Competitor ads for "${r.label}" could not be read (${r.error.code || r.error.message}).`); continue; }
    costUsd += r.costUsd;
    let list = normalizeAds(r.rows, { domain: store.domain, name: store.name, about: r.about });
    if (r.name) list = list.filter((a) => squash(a.advertiser).includes(squash(r.name)));
    if (!list.length) warnings.push(`No live competitor ads found for "${r.label}".`);
    ads.push(...list);
  }
  const unique = [...new Map(ads.map((a) => [a.url, a])).values()].slice(0, 40);
  return { ads: unique, patterns: patterns(unique), costUsd };
}
