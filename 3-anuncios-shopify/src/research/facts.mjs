import { get, htmlToText, sentences, norm } from './util.mjs';

const KINDS = [
  ['guarantee', /money[- ]back|satisfaction guarantee|\bguaranteed?\b|\b\d+[- ](?:day|night)s?\b[^.]{0,40}(?:trial|return|refund|guarantee|exchange)|(?:return|refund|exchange)[^.]{0,60}(?:within|for|up to) \d+[- ]days?|(?:lifetime|\d+[- ]year)[^.]{0,20}warranty/i],
  ['shipping', /free (?:\w+ ){0,3}(?:shipping|delivery)|(?:orders?|we|items?|everything) (?:usually |typically |are |is |will )?(?:be )?(?:ships?|shipped|dispatched|processed)[^.]{0,40}(?:same day|\d|one|two|three)|(?:arrives?|delivered|delivery|shipping)[^.]{0,30}\d+[^.]{0,8}(?:business )?days/i],
  ['made', /\b(?:made|manufactured|handmade|crafted|sourced|grown|roasted|produced|blended|assembled) (?:\w+ ){0,3}(?:in|from) (?:the )?(?:usa|u\.s\.|united states|america|[A-Z][a-z]+)|\bUSA[- ]made\b/],
  ['tested', /third[- ]party|lab[- ]tested|independently tested|clinically|dermatologist|cgmp|gmp[- ]certified|certified|fda[- ]cleared|vet(?:erinarian)?[- ](?:formulated|developed|approved|recommended)/i],
  ['ingredients', /\b(?:real|clean|simple|natural|organic|whole|quality|minimal|\d+|few) (?:\w+ ){0,2}ingredients?\b|\bno (?:added|artificial|synthetic|fillers?|corn|soy|gluten|parabens|sulfates|preservatives|sugar)\b|free (?:from|of)\b|\b(?:gluten|sugar|dairy|paraben|sulfate|fragrance|grain|soy|cruelty)[- ]free\b|\bmade (?:with|from)\b|\b\d+ ?(?:mg|g|mcg|grams) (?:of )?[a-z]|\bvegan\b|\borganic\b|100%/i],
  ['size', /\b\d+(?:\.\d+)? ?(?:oz|fl\.? oz|ounces?|lbs?|pounds|ml|grams|count|ct|capsules|chews|servings?|scoops|bags|pack|sheets|inch(?:es)?|cm|mm)\b/i],
  ['use', /\b(?:in|within|after) (?:just |as little as |only )?\d+[- ]?(?:to |-|–)?\d* ?(?:minutes|days|weeks)\b|\bdishwasher[- ]safe\b|\bmachine wash|\bsensitive (?:skin|stomachs?|teeth)\b|\bcancel any ?time\b|\bhypoallergenic\b/i],
];
const BAD = /[{}<>|=*¹²³†‡]|\?$|reserve the right|notwithstanding|european union|(?:do not|don't|doesn't) guarantee|guaranteed analysis|can (?:also )?cause|store credit|after \d+ days, we|^while\b|^(?:that|it|they)\b|^this (?:is|means|way)\b|discretion|not responsible|liable|liability|unfortunately|\b(?:cannot|can't|shall|must|unable|excluded?|excludes|ineligible|not (?:eligible|available|accept|offer|guarantee[d]?))\b|final sale|customs|duties|canad|international|hawaii|alaska|puerto rico|australia|\buk\b|united kingdom|cookie|privacy|javascript|away from|you'?ve unlocked|congrat|add to cart|sold out|subscri|sign up|log ?in|coupon|promo|code\b|these statements have not been|not intended to diagnose|%\s*off|save \d|black friday|cyber monday|holiday|christmas|\bfree gift|email us|contact us|please (?:contact|email|note|allow)|estimated|reviews?\b|\bstars?\b/i;
const PER_KIND = 4;

const usable = (s) => s.length >= 14 && s.length <= 220 && /[a-z]{3}/.test(s) && norm(s).split(' ').length >= 4 && !BAD.test(s.replace(/[’‘]/g, "'")) && /^["“$A-Z0-9]/.test(s) && !/^[AQ]:/.test(s) && !/^["“‘'].*["”’']$/.test(s) && !/(?:[:,&]|\b(?:on|of|in|with|and|or|the|a|to|for|by|from|our|your|is|are))$/i.test(s) && !/\b[A-Z]{2,}(?: [A-Z&]{2,}){6}/.test(s);

/** Literal sentences the store publishes, one source at a time so a quote can always be traced to its page. */
export function pickFacts(sources, reviews = []) {
  const said = new Set(reviews.map((r) => norm(r.text)));
  const isReview = (s) => { const k = norm(s); return k.length > 25 && [...said].some((r) => r.includes(k)); };
  const count = {}; const seen = []; const out = [];
  for (const { text, url, kinds } of sources) {
    for (const s of sentences(text)) {
      if (!usable(s)) continue;
      const kind = KINDS.find(([name, re]) => (!kinds || kinds.includes(name)) && re.test(s))?.[0];
      const k = norm(s);
      if (!kind || (count[kind] || 0) >= PER_KIND || seen.some((x) => x.includes(k) || k.includes(x)) || isReview(s)) continue;
      if (/\b(?:i|my|me|i've|i'm)\b/i.test(s)) continue; // a customer speaking, not the store
      count[kind] = (count[kind] || 0) + 1; seen.push(k); out.push({ kind, text: s, url });
    }
  }
  // "Your order will arrive in 5-7 / 3-4 / 1-3 days": without its delivery option each one is false for somebody
  const shape = (f) => f.url + f.text.replace(/\d+/g, '#');
  const tiers = Map.groupBy(out.filter((f) => f.kind === 'shipping' && /days/i.test(f.text)), shape);
  const order = KINDS.map(([k]) => k);
  return out.filter((f) => !(tiers.get(shape(f))?.length > 1)).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)).map(({ text, url }, i) => ({ id: `s${i + 1}`, text, url }));
}

const strip = (html) => html.replace(/<(header|footer|nav|form)\b[\s\S]*?<\/\1>/gi, ' ');
const mainOf = (html) => { const i = html.search(/<main\b/i); const j = html.lastIndexOf('</main>'); return i >= 0 && j > i ? html.slice(i, j) : html; };

export async function siteFacts({ origin, product, descriptionHtml, pageHtml, homeHtml, reviews }) {
  const policy = async (name) => {
    const url = `${origin}/policies/${name}`;
    try { const r = await get(url, { tries: 2 }); return r.ok && r.url.includes('/polic') ? { url, text: htmlToText(strip(mainOf(r.text()))) } : null; } catch { return null; }
  };
  const [refund, shipping] = await Promise.all([policy('refund-policy'), policy('shipping-policy')]);
  const page = htmlToText(strip(mainOf(pageHtml)));
  return pickFacts([
    { text: htmlToText(descriptionHtml), url: product.url },
    // the page also shows other products: from it only what is unlikely to be about them
    { text: page, url: product.url, kinds: ['guarantee', 'shipping', 'made', 'tested', 'ingredients', 'use'] },
    refund && { ...refund, kinds: ['guarantee'] },
    shipping && { ...shipping, kinds: ['shipping'] },
    { text: htmlToText(homeHtml), url: `${origin}/`, kinds: ['guarantee', 'shipping'] },
  ].filter(Boolean), reviews);
}
