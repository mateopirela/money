/**
 * The menu: every fragment of the brief that already passes the claim rules. All writers (rules, Claude API,
 * external agent) only CHOOSE from here by ref, so none of them can invent or paraphrase a fact.
 */
import { norm, normSource, sentences, key } from './text.mjs';
import { policyIssues, nameIssues, otherProductIssues } from './policy.mjs';
import { anchorIssues } from './anchor.mjs';
import { styleIssues, headlineIssues } from './style.mjs';
import { quoteIssues, priceTexts, ratingTexts } from './check.mjs';
import { answersQuestion, ATTRIBUTION, allowedQuestions, titleForms } from './neutral.mjs';

export const pretty = (s) => norm(s).replace(/(^|[\s(])"/g, '$1“').replace(/"/g, '”').replace(/'/g, '’').replace(/\.\.\./g, '…');
const FANCY = /[^\x20-\x7e\u00a1-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac\u2122]/u;

function reviewItems(brief) {
  const out = [];
  for (const r of brief.reviews) {
    if (!(r.rating >= 4)) continue;
    const src = normSource(r.text), list = sentences(src), seen = new Set();
    const push = (a, b, cut = false) => {
      const quote = src.slice(a, b).replace(/\n/g, ' ');
      if (quote.length < 8 || /(^|\s)\d+[.)]$/.test(quote) || /^\d+[.)]\s/.test(quote) || quote.length > 260 || /["“”]/.test(quote) || FANCY.test(quote) || seen.has(quote)) return;
      const q = quoteIssues(quote, r.text, 'review', brief);
      if (cut ? q[0] !== 'cut' : q.length) return;
      if (policyIssues(quote, 'review').length || nameIssues(quote, brief, 'review').length) return;
      if (styleIssues(quote).length || anchorIssues(quote, 'review', brief).length || otherProductIssues(quote, brief).length) return;
      if (a > list[0].start && otherProductIssues(list.findLast((s) => s.end <= a).text, brief).length) return;
      const text = quote[0].toUpperCase() + quote.slice(1) + (cut ? '…' : '');
      const item = { kind: 'review', id: r.id, text: pretty(text), quote, rating: r.rating, verified: r.verified === true, lead: !headlineIssues(quote).length, store: r.scope !== 'product', full: a === list[0].start && b === list.at(-1).end && list.length > 1, start: a, end: b };
      if (item.store && !/\b(ship\w*|deliver\w*|arriv\w*|customer (service|support|care)|refund\w*|returns?|packag\w+)\b/i.test(quote)) return;
      seen.add(quote); out.push(item);
    };
    for (let i = 0; i < list.length; i++) {
      for (let j = i; j < Math.min(list.length, i + 4); j++) push(list[i].start, list[j].end);
      const m = /[,;]\s|\s(and|–|—|-)\s/.exec(list[i].text.slice(18));
      if (m && !/\s$/.test(list[i].text.slice(0, 18 + m.index))) push(list[i].start, list[i].start + 18 + m.index, true);
    }
  }
  return out;
}

export function buildMenu(brief) {
  const items = [...reviewItems(brief)];
  const fact = (kind, id, source) => {
    const src = normSource(source); const list = sentences(src);
    for (let i = 0; i < list.length; i++) for (let j = i; j < Math.min(list.length, i + 2); j++) {
      const quote = src.slice(list[i].start, list[j].end).replace(/\n/g, ' ');
      if (quote.length < 10 || quote.length > 150 || FANCY.test(quote) || /\?|^(how to|just|select|choose|click|simply)\b|\s\d+\.$/i.test(quote) || items.some((x) => key(x.text) === key(quote))) continue;
      if (quoteIssues(quote, source, kind).length || (kind === 'site' && norm(brief.product.description).includes(norm(quote)) && quoteIssues(quote, brief.product.description, 'product').length) || policyIssues(quote, kind).length || anchorIssues(quote, kind, brief).length || nameIssues(quote, brief, 'site').length) continue;
      items.push({ kind, id, text: pretty(quote), quote, start: list[i].start, end: list[j].end });
    }
  };
  for (const f of brief.siteFacts || []) fact('site', f.id, f.text);
  if (brief.product.description) fact('product', 'product', brief.product.description);
  for (const [text, quote] of priceTexts(brief)) items.push({ kind: 'price', id: 'product', text, quote });
  for (const [text, quote] of ratingTexts(brief)) items.push({ kind: 'rating', id: 'rating', text, quote });
  for (const o of brief.objections || []) for (const text of allowedQuestions(o, brief.product)) items.push({ kind: 'question', id: o.id, theme: o.theme, text });
  const n = {}; for (const i of items) { const p = i.kind[0] === 'p' ? i.kind.slice(0, 2) : i.kind[0]; n[p] = (n[p] || 0) + 1; i.ref = `${p}${n[p]}`; }
  return items;
}

/** Does this item answer that objection? Same rule checkAd applies. */
export const answers = (item, o, question = '') => answersQuestion(item.text, o.theme, question)
  && ((item.kind === 'review' && (o.answerReviewIds || []).includes(item.id)) || (item.kind === 'site' && (o.answerFactIds || []).includes(item.id)));

const claimOf = (i) => ({ text: i.text, support: [{ kind: i.kind === 'price' ? 'product' : i.kind, id: i.id, quote: i.quote }] });

/** pick = {concept, headline, body?, facts?, why?} with refs or items → complete ad (unchecked, without files). */
export function assemble(pick, brief, menu) {
  const get = (x) => (x == null ? null : typeof x === 'object' ? x : menu.find((i) => i.ref === x) || bad(`unknown ref ${x}`));
  const bad = (m) => { throw new Error(m); };
  const show = (i) => (i.kind === 'review' ? `“${i.text}”` : i.text);
  const head = get(pick.headline) || bad('headline is required'), body = get(pick.body);
  const facts = (pick.facts || []).slice(0, 4).map(get);
  if (facts.some((f) => !['site', 'product'].includes(f.kind))) bad('facts must be site or product facts');
  const price = pick.concept === 'offer' ? pricePick(menu) : null;
  const used = [head, body, ...facts, ...(price ? Object.values(price) : [])].filter(Boolean);
  const review = [head, body].filter((i) => i?.kind === 'review');
  const attribution = !review.length ? undefined : review.some((r) => r.store) ? ATTRIBUTION.store : review.every((r) => r.verified) ? ATTRIBUTION.verified : ATTRIBUTION.any;
  const name = cleanTitle(brief); const domain = brief.store.domain;
  const ratings = menu.filter((i) => i.kind === 'rating');
  const rating = brief.rating?.value >= 4.3 && brief.rating.count >= 25 ? ratings.find((i) => /^(Store rating: )?\S+ out of 5 from/.test(i.text)) : null;
  if (rating && !used.some((u) => u.kind === 'rating')) used.push(rating);
  const lines = [];
  if (head.kind === 'review' && body?.kind !== 'review') lines.push(show(head), `— ${attribution}`);
  else if (head.kind !== 'review' && head.kind !== 'rating') lines.push(show(head));
  if (body) { lines.push(show(body)); if (body.kind === 'review') lines.push(`— ${attribution}`); }
  if (price?.was) lines.push(`Was ${price.was.text.replace(/^Was /, '')}, now ${price.now.text}.`);
  if (facts.length) lines.push(facts.map((f) => f.text).join('\n'));
  if (rating || head.kind === 'rating') lines.push(`${(rating || ratings[0]).text}.`);
  lines.push(name ? `See ${name} at ${domain}` : `See the details at ${domain}`);
  const primaryText = lines.join('\n\n').replace(/\n\n—/g, '\n—').replace(/(See .+) at (\S+)$/, name ? '$1\n$2' : '$1 at $2');
  if (price?.was) used.push(menu.find((i) => i.kind === 'price' && /^Was .+, now /.test(i.text)));
  const claims = [...new Map(used.filter((i) => i?.quote).map((i) => [i.text, claimOf(i)])).values()];
  const meta = price?.saving ? price.saving.text : name && name.length <= 45 ? name : `Shop ${brief.store.name}`;
  const image = {
    attribution, stars: review.length && !review.some((r) => r.store || r.id !== review[0].id) ? review[0].rating : undefined,
    rating: (rating || (head.kind === 'rating' ? ratings.find((i) => / from /.test(i.text)) || ratings[0] : null))?.text,
    price: price?.now.text, was: price?.was?.text, saving: price?.saving?.text,
    product: name || undefined, brand: brief.store.name, facts: facts.length ? facts.map((f) => f.text) : undefined,
  };
  for (const k of Object.keys(image)) if (image[k] === undefined) delete image[k];
  if (image.rating && !claims.some((c) => c.text === image.rating)) claims.push(claimOf(ratings.find((i) => i.text === image.rating)));
  return {
    concept: pick.concept, headline: show(head), body: body ? show(body) : '', cta: pick.concept === 'testimonial' ? 'Read the reviews' : 'Shop now',
    primaryText, metaHeadline: meta, why: String(pick.why || explain(pick, head, body, brief)).slice(0, 400), claims, image,
  };
}
function pricePick(menu) {
  const p = menu.filter((i) => i.kind === 'price');
  const now = p.find((i) => /^\D{0,4}[\d.,]+$/.test(i.text)); if (!now) throw new Error('no live price');
  return { now, ...(p.some((i) => /^Was \S+$/.test(i.text)) ? { was: p.find((i) => /^Was \S+$/.test(i.text)), saving: p.find((i) => /^Save \D/.test(i.text)) } : {}) };
}
/** Shortest usable form of the product name, or '' when the name itself breaks the policy. */
export function cleanTitle(brief) {
  const forms = titleForms(brief.product.title).filter((t) => t.length <= 60 && !FANCY.test(t) && !policyIssues(t).length && !nameIssues(t, brief, 'neutral').length);
  return pretty(forms.sort((a, b) => a.length - b.length)[0] || '');
}
function explain(pick, head, body, brief) {
  const src = [head, body].filter((x) => x?.quote).map((x) => ({ review: `review ${x.id}`, site: `store fact ${x.id}`, product: 'the product page', price: 'the live price', rating: 'the published rating' })[x.kind]);
  const o = (brief.objections || []).find((x) => x.id === head.id && head.kind === 'question');
  const by = src.length ? ` Backed by ${[...new Set(src)].join(' and ')}.` : '';
  if (o) return `Answers a doubt found in ${o.count} review${o.count === 1 ? '' : 's'}: ${o.summary}.${by}`;
  return ({ testimonial: 'Lets a customer make the case, word for word.', offer: 'Leads with the live price for shoppers who already want it.', facts: 'Gives careful shoppers the concrete facts.' }[pick.concept] || 'Leads with a verifiable statement.') + by;
}
