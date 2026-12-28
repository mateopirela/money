/**
 * checkAd(ad, brief): the automatic replacement for human review. Default deny.
 * Visible text = validated claims + the closed list in neutral.mjs. Whatever is left over rejects the ad.
 */
import { norm, normSource, sentences } from './text.mjs';
import { policyIssues, nameIssues, otherProductIssues } from './policy.mjs';
import { aboutProduct, anchorIssues } from './anchor.mjs';
import { styleIssues, headlineIssues } from './style.mjs';
import { answersQuestion, CTAS, QUESTIONS, allowedQuestions, neutralSet, storeForms } from './neutral.mjs';

export const CONCEPTS = ['objection', 'testimonial', 'offer', 'comparison', 'facts'];
export const LIMITS = { headline: 130, body: 420, cta: 40, primaryText: 900, metaHeadline: 60, fact: 150 };
const SERVICE = /\b(ship\w*|deliver\w*|arriv\w*|customer (service|support|care)|support team|refund\w*|returns?|order(ed|ing|s)? (came|was|process|online)|packag\w+|website)\b/i;

const FLIP_NEXT = /^["'(]*(but|however|although|though|tho|except|unfortunately|sadly|until|unless|not\b|never|wrong|nope|jk|just kidding|yeah right|no way|no longer|only (problem|issue|downside|complaint|thing)|that said|having said|still|yet|then|or so|at least|if only|too bad|turns out|update|edit|that('s| is| was) what|said (no|the)|i (wish|thought|was wrong))\b/i;
const FLIP_PREV = /\b(they|ads?|people|everyone|reviews?|website|company|box|label|others?|friends?) (all )?(say|says|said|claims?|claimed|promis\w+|states?|told)\b|\b(i|we) (was told|thought|expected|hoped|wish(ed)?|wanted to (say|love))\b|\b(supposed to|if only|i can'?t say|i'd be lying|would (love|like) to (say|write))\b[^.!?]*[.!?:]?$/i;
const TURNED = /\b(caught fire|shrank|shrunk|faded|(it|mine|one|they) died|bled|zero stars?|(one|1|two|2) stars?|junk|garbage|lies|stopped working|broke\b|broken|fell apart|returned (it|them|this)|sent (it|them) back|(asked|want(ed)?) .{0,20}(refund|money back)|update ?:|edit ?:|changed my mind|wouldn'?t (buy|recommend)|would not (buy|recommend)|don'?t (buy|recommend|waste)|do not (buy|recommend)|never again|waste of|disappoint\w*|threw (it|them) (out|away))/i;
const HEARSAY = /\b(i|we) (thought|expected|hoped|assumed|was told|were told|wish(ed)?|wanted)\b|\bsupposed to\b|\b(they|it|company|ads?) (claims?|says?|promis\w+)\b/i;
const CONTRAST = /\b(but|and (it|she|he|they|now)|turns out|glad|so)\b/i;
const LEAVES_OUT = /\b(but|not|no|nor|never|until|unless|if|except|however|though|although|only|wish\w*|would|could|should|hardly|barely|when|after|before|without|than|or|sadly|unfortunately|at first|used to|while|because|for|with|almost|nearly|too)\b|n't\b/i;
/** What follows a quote must back it up in its own words. A sentence we do not understand counts against it: "It works great. For about two days." */
const BACKS_UP = /\b(love[sd]?|loving|lovely|great|perfect\w*|amazing|excellent|best|favou?rite|soft\w*|eas(y|ily|ier)|fresh|delicious|yum\w*|comfortable|comfy|cozy|beautiful\w*|gorgeous|cute|happy|happier|happily|glad|worth|sturdy|durable|quick\w*|recommend\w*|impressed|obsessed|devours?|incredible|fantastic|wonderful|awesome|terrific|outstanding|superb|exceptional|finally|zero|helpful|convenient|nice\w*|good|thank(s| you)|pleased|satisfied|enjoys?|well made|high quality|10\/10|(five|5) stars?|(buy|buying|order|ordering|purchase|purchasing|reorder\w*|back) (\w+ ){0,3}(again|more|another)|no (mess|crumbs|fillers?|corn|sticking|complaints)|wow|can't (go wrong|get enough|say enough|beat))\b/i;
const UNDERCUTS = /\b(not|no longer|never|nor|nothing|hardly|barely|but|however|although|though|except|unless|until|if|wish\w*|hope\w*|would|could|should|unfortunately|sadly|too(?=\s+[a-z])|only|used to|supposed|old|older|former|previous\w*|original|instead|other|another|first|last one|said|says|thought|expected|claims?|yet|zero stars?|(one|two|three|1|2|3) stars?|bad|poor\w*|worse|worst|awful|terrible|horrible|hate\w*|disappoint\w*|broke\w*|break\w*|tore|torn|ripp\w+|shr[aiu]nk\w*|fad(e|es|ed|ing)|died|dead|fell|leak\w*|crack\w*|peel\w*|stain\w*|smell(s|ed|y)?|fire|bled|hurt\w*|sick|itch\w*|return\w*|refund\w*|replace\w*|lie[sd]?|lying|joke|garbage|trash|junk|bin|landfill|elsewhere|explod\w*|luck|threw|throw\w*|great way to|scam|waste|problem\w*|issue\w*|complain(t|ed)?|downside|missing|wrong|slow\w*|late|expensive|pricey|cheap(ly)?|sandpaper|for about|for (a|one|two) (few )?(days?|weeks?))\b|(?<!ca)n't\b/i;
const OTHER_ITEM = /\b(two|three|several|both|other|another) (items?|things?|products?)\b|\b(also|too|as well)\b|\bfrom here\b|\b(junk|garbage|trash|scam|awful|terrible|horrible|worst|disappoint\w*)\b/i;
const backsUp = (s, brief) => BACKS_UP.test(s) && (s.split(' ').length <= 3 || aboutProduct(s, brief)) && !UNDERCUTS.test(s.replace(/\bno (complaints|issues|problems)\b|\b(would|will) (definitely |highly |absolutely )?(buy|order|recommend|purchase)\b(?! if)/gi, 'great'));
const CONDITION_NEXT = /\b(ended|expired|lining|trim|sold separately|exclu\w+|terms|conditions?|subscri\w+|only|must|requires?|except|unless|if|does not|not (valid|available|included)|minimum|applies|apply|orders? (over|above)|select(ed)?)\b/i;
const REST_OF_RAW = /[^\x20-\x7e\u00a1-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac\u2122\n]/u;

const money = (n, currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(n);
export const priceLabel = (n, currency) => money(n, currency).replace(/\.00$/, '');
const sameUpToEnd = (a, b) => { const f = (s) => norm(s).replace(/[.!]+$/, ''); const x = f(a), y = f(b); return x === y || (x.slice(1) === y.slice(1) && x[0].toLowerCase() === y[0].toLowerCase()); };

/** Texts we may print about price: display → literal quote in productSource(). */
export function priceTexts({ product: p, store }) {
  const m = new Map(); if (!(p.price > 0) || !p.available) return m;
  const now = `price: ${p.price.toFixed(2)}`;
  const add = (t, q) => m.set(norm(t), q);
  for (const l of new Set([priceLabel(p.price, store.currency), money(p.price, store.currency)])) { add(l, now); add(`Now ${l}`, now); }
  if (p.compareAtPrice > p.price) {
    const was = `price: ${p.price.toFixed(2)}, compareAtPrice: ${p.compareAtPrice.toFixed(2)}`;
    const w = priceLabel(p.compareAtPrice, store.currency), n = priceLabel(p.price, store.currency), d = Math.round((p.compareAtPrice - p.price) * 100) / 100;
    add(`Was ${w}`, was); add(w, was); add(`Was ${w}, now ${n}`, was); add(`Save ${priceLabel(d, store.currency)}`, was); add(`${priceLabel(d, store.currency)} off`, was);
    const pct = Math.floor((d / p.compareAtPrice) * 100); if (pct >= 5) { add(`Save ${pct}%`, was); add(`${pct}% off`, was); }
  }
  return m;
}
export const productSource = ({ product: p }) => `${p.title}\n${p.description || ''}\nprice: ${Number(p.price || 0).toFixed(2)}${p.compareAtPrice ? `, compareAtPrice: ${Number(p.compareAtPrice).toFixed(2)}` : ''}`;

/** Texts we may print about the published rating: display → literal quote in ratingSource(). */
export function ratingTexts({ rating: r }) {
  const m = new Map(); if (!r || !(r.value > 0 && r.value <= 5)) return m;
  const store = /trustpilot|store|google/i.test(r.source || ''); const v = String(r.value), q = ratingSource({ rating: r });
  const add = (t) => m.set(norm(store ? `Store rating: ${t}` : t), q);
  for (const b of [`${v} out of 5`, `${v}/5`]) {
    add(b); if (!store) add(`Rated ${b}`);
    if (Number.isInteger(r.count) && r.count > 0) { const c = `${r.count.toLocaleString('en-US')} ${r.count === 1 ? 'review' : 'reviews'}`; add(`${b} from ${c}`); if (!store) { add(`Rated ${b} from ${c}`); add(c); add(`from ${c}`); } }
  }
  if (!store) add(v);
  return m;
}
export const ratingSource = ({ rating: r }) => (r ? `rating: ${r.value}, count: ${r.count}` : '');

/** Why this quote cannot be used from this source, or []. `cut` = only the first clause of a sentence. */
export function quoteIssues(quote, sourceText, kind, brief = null) {
  const src = normSource(sourceText), flat = src.replace(/\n/g, ' '), q = norm(quote);
  if (q.length < 2) return ['quote_empty'];
  if (!flat.includes(q)) return ['quote_not_in_source'];
  const list = sentences(src); let issues = [], cut = false;
  for (let i = flat.indexOf(q); i >= 0; i = flat.indexOf(q, i + 1)) {
    const end = i + q.length; const bad = [];
    const first = list.findIndex((s) => s.start === i);
    const last = list.findIndex((s) => end <= s.end && end > s.start);
    const tail = last >= 0 ? flat.slice(end, list[last].end) : '';
    if (first < 0) bad.push('quote_starts_mid_sentence');
    if (!/^[.!?…"')\]]*$/.test(tail)) {
      if (kind !== 'review' || !/^(\s*[,;]\s|\s(and|–|—|-)\s)/.test(tail) || LEAVES_OUT.test(tail) || LEAVES_OUT.test(q)) bad.push('quote_cut_mid_sentence');
      else cut = true;
    }
    if (/\?["')]*$/.test(q + tail) && kind === 'review') bad.push('quote_is_a_question');
    const next = list[last + 1]?.text || '', prev = first > 0 ? list[first - 1].text : '';
    if (kind === 'review' && ((next && !backsUp(next, brief)) || (/[a-z]/i.test(tail) && !BACKS_UP.test(tail)))) bad.push('quote_not_backed_by_what_follows');
    if (kind === 'review' && OTHER_ITEM.test(prev) && /\b(it|they|them|these|this)\b/i.test(q)) bad.push('quote_may_be_about_something_else');
    if (kind === 'product' && /\b(our|try the|try our) [^.!?]*\b(bundles?|kits?|pro|other|version|bottle|set)\b|\b(does not|doesn't|do not|don't|not|without) (come with|include[sd]?|sell|contain)|\bsold separately\b/i.test(`${prev} ${next}`)) bad.push('quote_out_of_context');
    if (FLIP_NEXT.test(next) || (kind !== 'review' && CONDITION_NEXT.test(next))) bad.push('quote_flipped_by_next_sentence');
    if (first >= 0 && FLIP_PREV.test(prev)) bad.push('quote_flipped_by_previous_sentence');
    if (kind === 'site' && first > 0) bad.push('quote_out_of_context'); // "No return needed." solo no dice de qué
    if (kind === 'review') {
      if ((/^(but|however|although|though|except|yet|unless|if only)\b/i.test(q) && first > 0) || (/\b(though|tho|however)[.!…]*$/i.test(q + tail) && list[first]?.end >= end && first > 0)) bad.push('quote_out_of_context');
      if (HEARSAY.test(q) && !CONTRAST.test(q)) bad.push('quote_is_an_expectation');
      if (TURNED.test(flat.slice(0, i)) || TURNED.test(flat.slice(end))) bad.push('review_turns_negative');
    }
    issues.push(...bad);
  }
  return cut && !issues.length ? ['cut'] : [...new Set(issues)];
}

/** Validates one claim. Returns { issues, review?, kind }. */
function checkClaim(claim, brief) {
  const issues = []; const text = norm(claim?.text); const support = claim?.support;
  if (!text || !Array.isArray(support) || !support.length) return { issues: ['claim_without_support'] };
  let review = null; const kind = support[0].kind;
  if (support.length > 1) issues.push('claim_with_mixed_support'); // un texto, una fuente: nada de coser frases
  for (const s of support) {
    if (s.kind === 'review') {
      const r = brief.reviews.find((x) => x.id === s.id);
      if (!r) { issues.push('unknown_source'); continue; }
      review = r;
      if (!(r.rating >= 4)) issues.push('low_star_review');
      const q = quoteIssues(s.quote, r.text, 'review', brief); const cut = q[0] === 'cut';
      if (!cut) issues.push(...q);
      const shown = cut ? text.replace(/(…|\.\.\.)$/, '') : text;
      if (cut && shown === text) issues.push('cut_quote_without_ellipsis');
      if (!cut && /(…|\.\.\.)$/.test(text) && !/(…|\.\.\.)$/.test(norm(s.quote))) issues.push('misleading_ellipsis');
      if (!sameUpToEnd(shown, s.quote)) issues.push('claim_differs_from_quote');
      if (r.scope !== 'product' && !SERVICE.test(text)) issues.push('store_review_used_for_product');
      issues.push(...policyIssues(text, 'review'), ...nameIssues(text, brief, 'review'), ...otherProductIssues(text, brief), ...styleIssues(text), ...anchorIssues(cut ? s.quote : text, 'review', brief));
      const list = sentences(normSource(r.text)), at = list.findIndex((x) => norm(x.text).startsWith(norm(s.quote).slice(0, 40)));
      if (at > 0 && otherProductIssues(list[at - 1].text, brief).length) issues.push('names:other_product');
    } else if (s.kind === 'site') {
      const f = brief.siteFacts.find((x) => x.id === s.id);
      if (!f) { issues.push('unknown_source'); continue; }
      issues.push(...quoteIssues(s.quote, f.text, 'site'));
      // the same sentence in the description comes with its fine print
      if (norm(brief.product.description).includes(norm(s.quote))) issues.push(...quoteIssues(s.quote, brief.product.description, 'product'));
      if (!sameUpToEnd(text, s.quote)) issues.push('claim_differs_from_quote');
      issues.push(...policyIssues(text, 'site'), ...anchorIssues(text, 'site', brief), ...nameIssues(text, brief, 'site'));
    } else if (s.kind === 'rating') {
      const want = ratingTexts(brief).get(text);
      if (!want) issues.push('rating_not_exact'); else if (norm(s.quote) !== want) issues.push('quote_not_in_source');
    } else if (s.kind === 'product') {
      const want = priceTexts(brief).get(text);
      if (want) { if (norm(s.quote) !== want) issues.push('quote_not_in_source'); } else {
        if (/[$€£]|\bprice\b/i.test(text)) issues.push('price_not_exact');
        issues.push(...quoteIssues(s.quote, brief.product.description, 'product'));
        if (!sameUpToEnd(text, s.quote)) issues.push('claim_differs_from_quote');
        issues.push(...policyIssues(text, 'product'), ...anchorIssues(text, 'product', brief), ...nameIssues(text, brief, 'site'));
      }
    } else issues.push('unknown_support_kind');
  }
  return { issues, review, kind, text };
}

const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const bare = (s) => s.replace(/[.!…]+$/, '');
const loose = (s) => reEsc(bare(s)).replace(/ /g, '\\s');

/** Removes validated claims; returns what remains plus the claims seen. */
function coverField(value, claims) {
  let t = normSource(value); const seen = [];
  for (const c of [...claims].sort((a, b) => b.text.length - a.text.length)) {
    // Una reseña solo cubre texto ENTRE COMILLAS: sin ellas parecería que lo afirma la marca.
    const re = c.kind === 'review' ? new RegExp(`"${loose(c.text)}[.!…]*"`, 'gi')
      : new RegExp(`(?<=^|[\\s\u0001(])${loose(c.text)}[.!]*(?=$|[\\s\u0001),;:])`, 'gi');
    const u = t.replace(re, '\u0001'); if (u !== t) { seen.push(c); t = u; }
  }
  return { rest: t, seen };
}
const segments = (rest) => rest.split(/\u0001|(?<=[.!?:])\s+|\s[·|•—–-]\s|\n/).map((s) => s.replace(/^[\s.,;:·|•—–()-]+|[\s,;:·|•—–()-]+$/g, '').trim()).filter(Boolean);

/** Every text the picture shows. The renderer refuses to draw anything that is not in this list. */
export function imageTexts(ad) {
  const i = ad.image || {};
  return { headline: ad.headline, body: ad.body, cta: ad.cta, attribution: i.attribution, bodyAttribution: i.bodyAttribution, rating: i.rating, price: i.price, was: i.was, saving: i.saving, label: i.label, product: i.product, brand: i.brand, ...Object.fromEntries((Array.isArray(i.facts) ? i.facts : i.facts ? [i.facts] : []).map((f, n) => [`fact${n + 1}`, f])) };
}

export function checkAd(ad, brief) {
  try { return check(ad, brief); } catch (e) { return { ok: false, reasons: [`malformed_ad: ${e.message}`], checks: { claims: 'fail', policy: 'fail' } }; }
}
function check(ad, brief) {
  const reasons = new Set(); const add = (r, where) => reasons.add(where ? `${r} [${where}]` : r);
  const done = () => { const list = [...reasons]; const pol = list.some((r) => /policy:|names:/.test(r)); return { ok: !list.length, reasons: list, checks: { claims: list.some((r) => !/policy:|names:/.test(r)) ? 'fail' : 'pass', policy: pol ? 'fail' : 'pass' } }; };
  if (!ad || typeof ad !== 'object') { add('not_an_ad'); return done(); }
  const known = new Set(['attribution', 'bodyAttribution', 'rating', 'price', 'was', 'saving', 'label', 'product', 'brand', 'facts', 'stars']);
  for (const k of Object.keys(ad.image || {})) if (!known.has(k)) add('unknown_image_text', k);
  if (!CONCEPTS.includes(ad.concept)) add('unknown_concept');
  const fields = { ...imageTexts(ad), primaryText: ad.primaryText, metaHeadline: ad.metaHeadline };
  for (const f of ['headline', 'cta', 'primaryText', 'metaHeadline']) if (typeof ad[f] !== 'string' || !ad[f].trim()) add('missing_field', f);
  for (const [f, v] of Object.entries(fields)) {
    if (v == null || v === '') { delete fields[f]; continue; }
    if (typeof v !== 'string') { add('field_is_not_text', f); delete fields[f]; continue; }
    if (v.length > (LIMITS[f] || LIMITS.fact)) add('too_long', f);
    if (REST_OF_RAW.test(v)) add('unsupported_characters', f);
  }
  if (!CTAS.includes(ad.cta) && !storeForms(brief.store).some((s) => ad.cta === `Shop ${s}`)) add('cta_not_allowed');

  const claims = [];
  for (const c of Array.isArray(ad.claims) ? ad.claims : []) {
    const r = checkClaim(c, brief); r.issues.forEach((i) => add(i, norm(c?.text).slice(0, 60)));
    if (!r.issues.length) claims.push(r);
  }
  const neutral = neutralSet(brief);
  const questions = new Map(); // pregunta → objeciones que la justifican
  for (const o of brief.objections || []) for (const q of allowedQuestions(o, brief.product)) { const k = norm(q).toLowerCase(); questions.set(k, [...(questions.get(k) || []), o]); }
  const everyQuestion = new Set(Object.values(QUESTIONS).flat().map((x) => norm(x.q).toLowerCase()));

  const seenBy = {}; const asked = new Map();
  for (const [f, v] of Object.entries(fields)) {
    if (f === 'cta') continue;
    const { rest, seen } = coverField(v, claims); seenBy[f] = seen;
    for (const s of segments(rest)) {
      const l = s.toLowerCase();
      if (l === 'verified buyer' || /^customer reviews?( of our store)?$/.test(l)) continue; // se valida abajo
      if (questions.has(l)) { asked.set(l, f); continue; }
      if (everyQuestion.has(l)) { add('question_without_objection', f); continue; }
      if (!neutral.has(l) && !neutral.has(bare(l))) add(`uncovered_text: "${s.slice(0, 80)}"`, f);
    }
    // Segunda red: la política se pasa también al texto tal como se ve, no solo afirmación a afirmación.
    const voice = seen.some((c) => c.kind === 'review') ? 'review' : 'neutral';
    let own = normSource(v); for (const c of [...seen, ...storeForms(brief.store).map((text) => ({ text }))]) own = own.replace(new RegExp(loose(c.text), 'gi'), ' ');
    for (const i of [...policyIssues(own, 'neutral'), ...policyIssues(v, voice).filter((x) => /health|safety|expert|weight|before|income|guaranteed|fda|profan|pii|markup|personal/.test(x))]) add(i, f);
    nameIssues(own, brief, 'neutral').forEach((i) => add(i, f));
  }

  for (const c of seenBy.headline || []) if (c.kind === 'review') headlineIssues(c.text).forEach((x) => add(x, 'headline'));

  // Atribución: siempre visible junto a la cita, y sin exagerar quién habla.
  const i = ad.image || {};
  const attr = (list, shown, where) => {
    const said = norm(shown).toLowerCase(); const store = list.some((c) => c.review.scope !== 'product');
    const hasVerified = /verified buyer/.test(said), hasStore = /customer review of our store/.test(said), hasAny = /customer review/.test(said);
    if (list.length && !(hasVerified || hasAny)) add('quote_without_attribution', where);
    if (hasVerified && (!list.length || list.some((c) => c.review.verified !== true))) add('unverified_buyer', where);
    if (store && !hasStore) add('store_review_not_labelled', where);
    if (!list.length && hasAny) add('attribution_without_quote', where);
  };
  const rev = (f) => (seenBy[f] || []).filter((c) => c.kind === 'review');
  const imgReviews = Object.keys(seenBy).filter((f) => !['primaryText', 'metaHeadline'].includes(f)).flatMap(rev);
  attr(imgReviews, [i.attribution, i.bodyAttribution].filter(Boolean).join(' / '), 'image');
  attr(rev('primaryText'), ad.primaryText, 'primaryText');
  attr(rev('metaHeadline'), ad.metaHeadline, 'metaHeadline');
  if (i.stars != null && !(imgReviews.length && imgReviews.every((c) => c.review.rating === i.stars))) add('stars_do_not_match_review');
  if ((i.was || i.saving) && !i.price) add('incomplete_price');

  // Una pregunta exige que el mismo anuncio la conteste con la respuesta que tiene esa objeción.
  for (const [q, f] of asked) {
    const pool = f === 'primaryText' ? seenBy.primaryText : Object.keys(seenBy).filter((x) => x !== 'primaryText').flatMap((x) => seenBy[x]);
    const ok = questions.get(q).some((o) => pool.some((c) => {
      const s = c.kind === 'review' ? (o.answerReviewIds || []).includes(c.review.id) : c.kind === 'site' ? ad.claims.some((x) => norm(x.text) === c.text && (o.answerFactIds || []).includes(x.support[0].id)) : false;
      return s && answersQuestion(c.text, o.theme, q);
    }));
    if (!ok) add('question_not_answered', f);
  }
  if (!Object.values(seenBy).some((s) => s.length)) add('ad_says_nothing');
  return done();
}
