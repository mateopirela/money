/** The ONLY copy that may appear without a source. Anything not listed here needs a claim. */
import { norm } from './text.mjs';

export const CTAS = ['Shop now', 'Learn more', 'See the product', 'See the details', 'Read the reviews', 'See all reviews', 'Get yours', 'Take a look', 'Try it'];

const RIGHT_SIZE = '\\b(perfect|right|great|good|ideal|excellent) (\\w+ )?size\\b|\\bsize (is|was) (\\w+ )?(perfect|great|right|good|ideal)|\\bfit(s|ted)? (\\w+ ){0,2}(perfect\\w*|great|well|nice\\w*|right)\\b|\\b(perfect|great) fit\\b|true to size';
const SMALL_ENOUGH = new RegExp(`${RIGHT_SIZE}|\\b(not|never|isn't|aren't|wasn't|without)( \\w+)? (too |so |very )?(big|large|bulky|heavy)\\b|\\bsmall(er)? (pieces?|enough|bites?)|\\b(tears?|cuts?|breaks?|snaps?|splits?)\\b.{0,24}\\b(half|pieces|easily)|\\bcompact\\b|\\blight ?weight`, 'i');
const BIG_ENOUGH = new RegExp(`${RIGHT_SIZE}|\\b(plenty|lots|enough|so much|extra) (of )?(room|space)\\b|\\broom(y|ier)\\b|spacious|\\b(bigger|larger) than|\\b(big|large) enough|\\bgenerous|\\bholds (a lot|everything|plenty|so much)|\\bnot (too |so )?small`, 'i');
const PRICE = /\bpric(e|es|ed|ing)\b|\bworth\b|\bvalue\b|\bafford\w*|\bcheaper\b|\b(good|great) deal\b|\bsav(e|es|ing|ed) (me |us )?(so much |a lot of )?money/i;
const MADE = /break|broke|last|durab|tear|rip|wear|quality|made|flims|hold/i;
const MADE_WELL = /well[- ]?(made|built|constructed)|\bquality\b|sturd|durab|\bsolid\b|craft|stitch/i;
const USE = /use|open|assembl|install|clean|appl|mix|hard|difficult|mess/i;
const EASY = /\beas(y|ier|ily)\b(?! to (clean|wash|find|order|love))|\bease of use|\bsimple\b|effortless|no (hassle|mess|effort)|that is it|that's it/i;

/** `when`: the objection summary must mention it for the question to make sense. `needs`: what a real answer to this wording must contain. */
export const QUESTIONS = {
  taste: [{ q: 'Will a picky eater go for it?', when: /picky|refus|fussy|spit/i }, { q: 'But does it taste good?', when: /tast|flavou?r/i, needs: /tast|flavou?r|delicious|yum/i }, { q: 'What about the taste?', when: /tast|flavou?r/i, needs: /tast|flavou?r|delicious|yum/i }, { q: 'But how does it smell?', when: /smell|scent|fragranc/i, needs: /smell|scent|fragranc|aroma/i }, { q: 'What about the smell?', when: /smell|scent|fragranc/i, needs: /smell|scent|fragranc|aroma/i }],
  price: [{ q: 'Is it worth the price?', needs: PRICE }, { q: 'Worth the money?', needs: PRICE }, { q: 'What about the price?', needs: PRICE }],
  results: [{ q: 'What if it doesn’t work?', needs: /refund|money[- ]back|guarantee|return/i }, { q: 'Does it actually work?', needs: /\b(it|this|they|these|really|actually|definitely|do|does) (really |actually |definitely |all |just )*works?\b(?! (out|with))|\bworks? (great|well|perfectly|beautifully|wonders|amazing\w*|as )/i }, { q: 'Is it worth a try?', needs: /worth|\btry|tried|glad|recommend|s[kc]eptic|surpris|impress|refund|money[- ]back|\bworks?\b/i }],
  size: [{ q: 'Is it too big?', when: /big|large|huge|bulky/i, needs: SMALL_ENOUGH }, { q: 'Is it too small?', when: /too (small|tiny|little)|runs? small|smaller than/i, needs: BIG_ENOUGH }, { q: 'Will it fit?', when: /\bfit|tight|loose/i, needs: /\bfit(s|ted)?\b|true to size/i }, { q: 'What about the size?', needs: new RegExp(`${SMALL_ENOUGH.source}|${BIG_ENOUGH.source}`, 'i') }],
  shipping: [{ q: 'How long does shipping take?', needs: /\bdays?\b|week|hour|(mon|tues|wednes|thurs|fri|satur|sun)day|fast|quick/i }, { q: 'When will it get here?', needs: /\bdays?\b|week|hour|(mon|tues|wednes|thurs|fri|satur|sun)day|fast|quick/i }, { q: 'What about shipping?', needs: /\bship\w*|deliver|arriv|porch|(came|got here|received \w+) (\w+ )?(fast|quick|early|on time)/i }],
  quality: [{ q: 'Will it hold up?', when: /break|broke|last|durab|tear|rip|wear|fresh/i, needs: /\blast(s|ed|ing)\b(?! (night|week|month|year))|durab|sturdy|\b(holds?|holding|held) (its |up|strong)|fresh|sealed|\bsolid\b|months?|years?/i }, { q: 'Is it well made?', when: MADE, needs: MADE_WELL }, { q: 'What about the quality?', when: MADE, needs: MADE_WELL }],
  ease: [{ q: 'Is it comfortable?', when: /comfort/i, needs: /\bcomfort(able|ably)?\b|comfy|cozy|\bsoft/i }, { q: 'Is it easy to use?', when: USE, needs: EASY }, { q: 'Is it a hassle?', when: USE, needs: EASY }, { q: 'How hard is it, really?', when: USE, needs: EASY }],
  trust: [{ q: 'What’s actually in it?', when: /ingredient|contain|filler|label|inside/i, needs: /ingredient|contain|filler|label|\bno \w+|made (with|from)/i }, { q: 'What if something goes wrong?', when: /support|wrong|service/i, needs: /refund|money[- ]back|guarantee|replac|support|customer (service|care)/i }, { q: 'Can I trust it?', needs: /refund|money[- ]back|guarantee|tested|certified|legit|honest|customer (service|care)|support (team|was|is)/i }, { q: 'Is it the real thing?', needs: /\breal\b|legit|authentic|genuine/i }],
  other: [{ q: 'Still deciding?', needs: /recommend|worth|glad|best|\blove/i }, { q: 'Is it worth it?', needs: /\bworth\b/i }],
};
/** The answer must talk about what was asked. */
export const ANSWERS = {
  taste: /smell|scent|fragranc|aroma|tast|flavou?r|\beat|\bate\b|picky|delicious|yum|like a treat|devour|gobbl|\bchow|\b(love|like|enjoy)s? (it|these|this|them|the)\b/i,
  price: /pric|worth|money|cost|expensive|cheap|value|\blast(s|ed|ing)\b|afford/i,
  results: /\bwork|result|notic|differen|refund|money[- ]back|guarantee/i,
  size: /\bsiz|\bfit|\bbig|small|large|tiny|huge|piece|\bhalf|length|\btear|\boz\b|inch|room|space|spacious|compact|light ?weight/i,
  shipping: /ship|deliver|arriv|order|porch|tracking|\bdays?\b/i,
  quality: /quality|well[- ]made|durab|\blast(s|ed|ing)\b|sturdy|fresh|material|stitch|\bhold|held|tested|sealed|solid|batch/i,
  ease: /\beas|simple|minute|quick|hassle|effort|that is it|that's it|just /i,
  trust: /ingredient|tested|certified|made in|honest|label|\blist\b|filler|\breal\b|legit|refund|review/i,
  other: /./,
};
const NEEDS = new Map(Object.values(QUESTIONS).flat().map((x) => [norm(x.q).toLowerCase(), x.needs]));
const SLOW = /\b(took|taking|takes) (a ?while|forever|ages|(so |too |very )?long)|\bslow|\bdelay|\bwait(ed|ing)\b/i;
export const answersQuestion = (text, theme, question) => !(theme === 'shipping' && SLOW.test(text)) && (ANSWERS[theme] || ANSWERS.other).test(text) && (NEEDS.get(norm(question).toLowerCase()) || /./).test(text);
/** Se puede comer: sin esto, «picky eater» acaba en el anuncio de una jaula. */
const EDIBLE = /\b(treats?|chews?|chewables?|foods?|snacks?|flavou?r\w*|tast\w+|powder|gumm(y|ies)|bars?|drinks?|coffee|tea|sauces?|oils?|cereal|protein|supplements?|broth|toppers?|jerky|eat\w*|kibble)\b/i;
const wouldEat = (p = {}) => EDIBLE.test(p.title || '') || EDIBLE.test(p.description || '');
export const allowedQuestions = (o, product) => (QUESTIONS[o.theme] || QUESTIONS.other).filter((x) => o.theme !== 'taste' || /smell/.test(x.q) || wouldEat(product)).filter((x) => !x.when || x.when.test(o.summary || '')).map((x) => x.q);

export const LABELS = ['The details', 'The facts', 'Good to know', 'What to know', 'The short version', 'At a glance', 'The question', 'The answer', 'In a customer’s words', 'From the reviews', 'From a customer review', 'Our store reviews'];
export const CONNECTORS = ['Fair question', 'A fair question', 'Here is what one customer wrote', 'One customer put it this way', 'Here is the answer', 'Here are the facts', 'See the full details', 'Read the reviews and decide for yourself', 'Take a look and decide for yourself'];
export const ATTRIBUTION = { any: 'Customer review', verified: 'Verified buyer', store: 'Customer review of our store' };

/** The product name, or the part of it before a separator ("Beef Liver Treats - 8 oz" → "Beef Liver Treats"). */
export function titleForms(title) {
  const t = norm(title); const out = [t];
  for (const m of t.matchAll(/\s[|–—-]\s|\s?\(|, | \/ |: /g)) if (m.index > 5) out.push(t.slice(0, m.index).trim());
  return out;
}
export const storeForms = (store) => [store.name, store.domain].filter(Boolean).map(norm);
const low = (s) => norm(s).toLowerCase();

export function neutralSet(brief) {
  const s = storeForms(brief.store), t = titleForms(brief.product.title);
  const set = new Set([...LABELS, ...CONNECTORS, ...CTAS, ...s, ...t].map(low));
  for (const x of s) for (const p of ['Shop ', 'See it at ', 'Read the reviews at ', 'See the details at ', 'Shop now at ']) set.add(low(p + x));
  for (const x of t) for (const p of ['Shop ', 'See ', 'Meet ', 'About ']) set.add(low(p + x));
  return set;
}
