import { kvGet, kvSet } from '../core/db.mjs';

/**
 * Lo que un cliente dijo que no es cierto. Se guarda por cliente y tienda (una fila de `customers` es justo eso)
 * y se compara por texto, porque los identificadores r1 y s1 cambian en cada investigación.
 */
const key = (customerId) => `rejected:${customerId}`;
const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
const split = (s) => String(s ?? '').split(/(?<=[.!?…]["'”’)]*)\s+|\n+/).filter((x) => norm(x));
const words = (s) => s.split(' ').length;
/** Una frase de una o dos palabras ("Love it") solo cuenta si es idéntica: si no, se llevaría medio brief. */
const same = (a, b) => (Math.min(words(a), words(b)) < 3 ? a === b : ` ${a} `.includes(` ${b} `) || ` ${b} `.includes(` ${a} `));
const priceText = (n) => `price: ${Number(n).toFixed(2)}`;

export const textsOf = (supports) => [...new Set(supports.flatMap((s) => (s.kind === 'rating' ? ['#rating']
  : s.kind === 'product' && /^price: /.test(s.quote) ? [`#${s.quote.split(',')[0]}`] : split(s.quote).map(norm))))];
export const rejectedTexts = (customerId) => kvGet(key(customerId)) || [];
export const addRejected = (customerId, supports) => kvSet(key(customerId), [...new Set([...rejectedTexts(customerId), ...textsOf(supports)])]);

function withoutIds(brief, drop) {
  const keep = (x) => !drop.has(x); const count = (list) => list.filter((r) => r.scope === 'product').length;
  const reviews = brief.reviews.filter((r) => keep(r.id));
  return {
    ...brief, reviews, siteFacts: brief.siteFacts.filter((s) => keep(s.id)),
    ...(brief.productReviewCount === undefined ? {} : { productReviewCount: Math.max(0, brief.productReviewCount - (count(brief.reviews) - count(reviews))) }),
    objections: brief.objections.map((o) => ({ ...o, reviewIds: o.reviewIds.filter(keep), answerReviewIds: o.answerReviewIds.filter(keep), answerFactIds: o.answerFactIds.filter(keep) }))
      .filter((o) => o.reviewIds.length),
  };
}

/** Quita del brief toda reseña, dato de la web y frase de la descripción que repita un texto rechazado. */
export function withoutTexts(brief, texts) {
  if (!texts.length) return brief;
  const bad = texts.filter((t) => t[0] !== '#');
  const hit = (sentence) => { const n = norm(sentence); return bad.some((b) => same(n, b)); };
  const { product } = brief;
  const out = withoutIds(brief, new Set([...brief.reviews, ...brief.siteFacts].filter((x) => split(x.text).some(hit)).map((x) => x.id)));
  const wrongPrice = product.price > 0 && texts.includes(`#${priceText(product.price)}`);
  return {
    ...out, rating: texts.includes('#rating') ? null : brief.rating,
    product: { ...product, description: String(product.description || '').split('\n').map((l) => split(l).filter((s) => !hit(s)).join(' ')).filter(Boolean).join('\n'), ...(wrongPrice ? { price: null, compareAtPrice: null } : {}) },
  };
}

/** Para la revisión: además del texto, fuera la fuente entera que respaldaba el anuncio marcado. */
export const withoutSources = (brief, supports) => withoutTexts(withoutIds(brief, new Set(supports.map((s) => s.id))), textsOf(supports));
