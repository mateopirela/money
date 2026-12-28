/** Si el texto de un anuncio toca el tema, damos la objeción por respondida. Mejor descartar de más que afirmar algo falso. */
export const THEMES = {
  taste: { label: 'taste', re: /\b(tast\w*|flavou?r\w*|picky|delicious|yummy|eat(s|ing)?|devour\w*|treat)\b/i },
  price: { label: 'price', re: /\b(price\w*|pric(e)?y|cost\w*|afford\w*|cheap\w*|expensive|save|saving\w*|value|worth|per (day|serving|cup|use|wash))\b|\$\d|% ?off/i },
  results: { label: 'results', re: /\b(results?|works?|worked|working|weeks?|days|notic\w+|difference|proven|before and after|guarantee\w*)\b/i },
  size: { label: 'size or fit', re: /\b(siz(e|es|ing)|fits?|fitted|small|large|dimensions?|inch(es)?|tall|true to size)\b/i },
  shipping: { label: 'shipping', re: /\b(ship\w*|deliver\w*|arriv\w*|dispatch\w*)\b/i },
  quality: { label: 'quality', re: /\b(quality|durab\w*|last(s|ing)?|sturdy|broke\w*|break\w*|well[- ]made|crafted|materials?)\b/i },
  ease: { label: 'ease of use', re: /\b(eas(y|ier|ily)|simple|simply|setup|set up|instructions?|effortless\w*|mess\w*|seconds|minutes)\b/i },
  trust: { label: 'trust', re: /\b(trust\w*|real|legit\w*|certified|tested|refund\w*|guarantee\w*|reviews?|money[- ]back)\b/i },
};
export const MIN_COUNT = 3, MAX_QUOTE = 150;

/** Trozo literal de una reseña: una frase entera, nunca recortada por dentro. */
export function literal(text, re) {
  const sentences = String(text).replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter((s) => s.length >= 20 && s.length <= MAX_QUOTE) || [];
  return sentences.find((s) => re?.test(s)) || sentences[0] || null;
}

/** Objeción repetida en reseñas, con respuesta disponible, que ningún anuncio activo de la tienda toca. */
export function findSignal(brief, ownAdTexts) {
  if (!ownAdTexts.length) return { reason: 'no_live_ads_read' };
  const review = new Map(brief.reviews.map((r) => [r.id, r])), fact = new Map((brief.siteFacts || []).map((f) => [f.id, f]));
  let reason = 'no_repeated_objection';
  for (const o of [...brief.objections].sort((a, b) => b.count - a.count)) {
    const theme = THEMES[o.theme];
    if (!theme || o.count < MIN_COUNT || o.reviewIds.length < MIN_COUNT) continue;
    if (ownAdTexts.some((t) => theme.re.test(t))) { reason = 'ads_already_answer'; continue; }
    const doubt = o.reviewIds.map((id) => review.get(id)).filter((r) => r && (r.rating ?? 0) <= 4).sort((a, b) => a.rating - b.rating)
      .map((r) => ({ id: r.id, quote: literal(r.text, theme.re) })).find((x) => x.quote);
    const answers = [...(o.answerFactIds || []).map((id) => ({ kind: 'site', id, quote: literal(fact.get(id)?.text || '') })),
      ...(o.answerReviewIds || []).map((id) => ({ kind: 'review', id, quote: literal(review.get(id)?.text || '', theme.re) }))];
    const answer = answers.find((a) => a.quote && a.id !== doubt?.id);
    if (!doubt) { reason = 'no_quotable_doubt'; continue; }
    if (!answer) { reason = 'no_answer_available'; continue; }
    return { signal: { theme: o.theme, summary: o.summary, count: o.count, doubt, answer, adsRead: ownAdTexts.length,
      store: brief.store.name, product: brief.product.title, productUrl: brief.product.url } };
  }
  return { reason };
}
