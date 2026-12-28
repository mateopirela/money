const DAY = 86400e3;
export const MIN_ADS = 30, MIN_ADVERTISERS = 12, MAX_PER_ADVERTISER = 3;

/** Se asigna el primer patrón que encaja, leyendo solo el arranque del anuncio (lo que se ve sin pulsar "See more"). */
export const HOOKS = [
  ['offer', 'Leads with an offer', 'A price, discount, bundle or gift comes first.', /\b\d{1,2} ?% ?off|\bsave \$?\d|\bup to \d+ ?%|\bbogo\b|buy (one|1|2|two)\b|free (gift|shipping|sample)|\b(sale|discount)\b|\$\d+ off/i],
  ['question', 'Opens with a question', 'The first sentence asks the reader something.', /^[^.!?\n]{3,140}\?/],
  ['list', 'Numbered list', '“5 reasons”, “3 signs”, “7 ways”.', /\b\d{1,2} (reasons|ways|signs|things|tips|steps|benefits)\b/i],
  ['proof', 'Leads with other buyers', 'Number of customers, reviews, stars or best-seller status.', /\b\d[\d,.]*\+? ?(k|m|million|thousand)?\+? (happy |satisfied )?(customers|reviews|people|women|men|parents|families|owners)|thousands (of|more)|5[- ]star|★|⭐|best[- ]?sell(er|ing)|#1\b/i],
  ['new', 'Announces something new', 'A launch, a restock or a new version.', /\b(introducing|meet the|meet our|now available|just (launched|dropped)|back in stock|say hello|brand new|our new)\b/i],
  ['authority', 'Leads with an expert', 'A doctor, vet, lab or study speaks for the product.', /\b(vets?|veterinarians?|doctors?|dr\.|dermatologists?|clinical(ly)?|scientists?|stud(y|ies) (show|find|found)|nutritionists?|experts?)\b/i],
  ['problem', 'Names the problem', 'A symptom or frustration comes before the product.', /\b(tired of|struggl\w+|sick of|stop \w+ing|fed up|no more|still \w+ing|if your|can[’']t|won[’']t|don[’']t (fix|outgrow|work)|not working|pain|worst|bad (job|breath)|mistakes?|problems?|hard(er)? (to|than)|itch\w*|cough\w*|limping|sore|aching?|dull|breakouts?|frizz\w*|keeps? (coming|licking|scratching))\b/i],
  ['story', 'First-person story', 'Someone tells what happened to them.', /^\W*(i|i[’']m|i[’']ve|my|our (dog|son|daughter|baby|cat))\b|\b(since|when|after|until) i\b/i],
  ['plain', 'Plain product statement', 'Says what the product is or does, with no device.', /[\s\S]/],
];
const text = (ad) => String(ad.body || ad.cards?.find((c) => c.body)?.body || '').trim();
const title = (ad) => String(ad.title || ad.cards?.find((c) => c.title)?.title || '').trim();
export const adText = (ad) => `${title(ad)}\n${text(ad)}\n${(ad.cards || []).map((c) => `${c.title || ''}\n${c.body || ''}`).join('\n')}`;
export const daysActive = (ad, at = Date.now()) => {
  const t = Date.parse(ad.start_date);
  return Number.isFinite(t) && t <= at ? Math.floor((at - t) / DAY) : null;
};
export function adFormat(ad) {
  const video = !!ad.videos?.length || !!ad.cards?.some((c) => c.video) || ad.display_format === 'video';
  const image = !!ad.images?.length || !!ad.cards?.some((c) => c.image && !c.video) || ad.display_format === 'image';
  return video && image ? 'both' : video ? 'video' : image ? 'image' : 'unknown';
}
export function hookOf(ad) {
  const open = (text(ad) || title(ad)).slice(0, 120);
  return HOOKS.find(([, , , re]) => re.test(open))[0];
}
export function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}
const pct = (n, d) => (d ? Math.round((100 * n) / d) : 0);

/** Quita repetidos, lo que no es del nicho y el exceso de un mismo anunciante, que si no decide el resultado. */
export function cleanSample(ads, niche, at = Date.now()) {
  const seen = new Set(), perPage = new Map(), out = [];
  for (const ad of ads) {
    const id = String(ad.ad_archive_id || ''), page = String(ad.page_id || ad.page_name || '');
    const copy = `${page}|${text(ad).toLowerCase().replace(/\W+/g, ' ').slice(0, 160)}`;
    if (!id || !page || seen.has(id) || seen.has(copy) || ad.is_active === false || !text(ad)) continue;
    if (!niche.match.test(adText(ad)) || daysActive(ad, at) === null) continue;
    if ((perPage.get(page) || 0) >= MAX_PER_ADVERTISER) continue;
    seen.add(id).add(copy); perPage.set(page, (perPage.get(page) || 0) + 1);
    out.push(ad);
  }
  return { ads: out, advertisers: perPage.size };
}

/** Solo agregados: ni marcas, ni textos, ni enlaces salen de aquí. */
export function analyse(rawAds, niche, at = Date.now()) {
  const { ads, advertisers } = cleanSample(rawAds, niche, at);
  const n = ads.length;
  const formats = { video: 0, image: 0, both: 0, unknown: 0 }, byFormat = { video: [], image: [] };
  const hooks = new Map(), days = [];
  let offer = 0, guarantee = 0, words = [];
  for (const ad of ads) {
    const f = adFormat(ad), d = daysActive(ad, at), all = adText(ad), h = hookOf(ad);
    formats[f]++; byFormat[f]?.push(d); days.push(d);
    hooks.set(h, [...(hooks.get(h) || []), d]);
    if (HOOKS[0][3].test(all)) offer++;
    if (/guarantee|money[- ]back|refund|risk[- ]free|free returns/i.test(all)) guarantee++;
    words.push(text(ad).split(/\s+/).length);
  }
  const buckets = [['Under 30 days', 0, 30], ['30 to 59 days', 30, 60], ['60 to 119 days', 60, 120], ['120 to 364 days', 120, 365], ['A year or more', 365, Infinity]]
    .map(([label, lo, hi]) => { const c = days.filter((d) => d >= lo && d < hi).length; return { label, count: c, pct: pct(c, n) }; });
  return {
    version: 1, sampledAt: new Date(at).toISOString(), collected: rawAds.length, sample: n, advertisers,
    enough: n >= MIN_ADS && advertisers >= MIN_ADVERTISERS,
    formats: Object.fromEntries(Object.entries(formats).map(([k, c]) => [k, { count: c, pct: pct(c, n) }])),
    medianDays: median(days), medianDaysImage: byFormat.image.length >= 5 ? median(byFormat.image) : null,
    medianDaysVideo: byFormat.video.length >= 5 ? median(byFormat.video) : null,
    longRun: pct(days.filter((d) => d >= 60).length, n), buckets,
    hooks: [...hooks].map(([key, ds]) => ({ key, count: ds.length, pct: pct(ds.length, n), medianDays: ds.length >= 4 ? median(ds) : null }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)),
    offerPct: pct(offer, n), guaranteePct: pct(guarantee, n), medianWords: median(words),
  };
}

/** Frases derivadas de los números, con su límite. Si el dato no da para afirmar algo, no se afirma. */
export function takeaways(r) {
  const out = [], hook = (k) => HOOKS.find((h) => h[0] === k)[1].toLowerCase();
  const { video, image, both } = r.formats;
  if (video.pct >= image.pct + 15) out.push(`Video dominates: ${video.pct}% of the ads use only video and ${image.pct}% use only images. That shows what advertisers choose, not that images do worse. It does mean a good static ad has less company in the feed.`);
  else if (image.pct >= video.pct + 15) out.push(`Static images lead here: ${image.pct}% of the ads use only images, against ${video.pct}% that use only video.`);
  else out.push(`Formats are fairly even: ${video.pct}% only video and ${image.pct}% only images${both.pct ? `, with ${both.pct}% a mix of both` : ''}.`);
  const main = r.hooks.filter((h) => h.key !== 'plain');
  const flat = r.hooks.find((h) => h.key === 'plain');
  if (flat?.pct >= 50) out.push(`${flat.pct}% of the ads open with a plain statement about the product. An ad that opens with a buyer’s real doubt would look different from most of what is running.`);
  if (main[0]?.count >= 4) out.push(`Leaving plain statements aside, the most common way to open is “${hook(main[0].key)}” (${main[0].count} of ${r.sample} ads). If you open the same way, the detail has to come from your own product and reviews to stand out.`);
  const lasting = main.filter((h) => h.medianDays !== null && h.count >= 8).sort((a, b) => b.medianDays - a.medianDays)[0];
  if (lasting && lasting.medianDays > r.medianDays) out.push(`Ads that open with “${hook(lasting.key)}” have been running for a median of ${lasting.medianDays} days, against ${r.medianDays} for the whole sample. Few stores keep paying for months for an ad that loses money, so it is worth a test, but it is a hint and not proof.`);
  if (r.guaranteePct <= 25) out.push(`Only ${r.guaranteePct}% mention a guarantee or refund anywhere in the text. If your store has one, saying it in the image is an easy difference.`);
  return out;
}
