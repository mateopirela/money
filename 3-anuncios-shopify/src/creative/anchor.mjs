/**
 * Default deny for meaning. Lists of forbidden topics always leak ("I quit smoking thanks to this", "Keeps me regular"), so besides them
 * every sentence must be recognisably about the thing for sale: what it is made of, how it looks, fits, tastes, is used, cleaned, bought.
 */
import { norm, normSource, sentences, straight } from './text.mjs';

const TALK = new RegExp(`\\b(?:${[
  // the object and how it is made
  'products?|items?|quality|qualities|material\\w*|fabrics?|leather|cotton|wool|canvas|wood\\w*|metal|steel|ceramic|glass|paper|stitch\\w*|craft\\w*|design\\w*|styl\\w*|colou?rs?|shades?|tones?|patterns?|textures?|details?|features?|finish|sturdy|durab\\w*|solid|flims\\w*|well[- ]made|build|thick(?:ness)?|lightweight|light|heavy|compact|straps?|clips?|zippers?|buttons?|hooks?|pockets?|lids?|handles?|covers?|cushion\\w*|padd\\w+|plush|bags?|box(?:es)?|bottles?|cans?|jars?|containers?|packs?|refill\\w*|packag\\w*|cards?|systems?',
  // looks, fit, feel
  'beautiful\\w*|gorgeous|cute|stylish|pretty|elegant|classy|flattering|aesthetic\\w*|decor|looks?|looked|compliments?|fits?|fitted|fitting|siz(?:e|es|ed|ing)|room|roomy|spacious|snug|adjust\\w*|comfort\\w*|comfy|cozy|soft\\w*|wear\\w*|wore|worn',
  // taste and smell
  'tast\\w+|flavou?r\\w*|delicious|yum\\w*|smell\\w*|scent\\w*|fragrance|aroma|fresh\\w*|eats?|eating|ate|chews?|chewing|picky|treats?|snack\\w*|ingredients?|corn|soy|gluten|fillers?|sugar|recipes?|meals?|cook\\w*|bak(?:e|es|ed|ing)|coffee|salads?|bread|drinks?|sips?|spits?',
  // use, care, purchase
  'sav(?:e|es|ed|ing) (?:me |us )?(?:so much |a lot of )?(?:time|money|space)|heat\\w*|stick(?:s|ing)?|us(?:e|es|ed|ing|able)|eas(?:y|ier|ily|e)|simple|convenien\\w*|handy|practical|clean\\w*|wash\\w*|machine|dishwasher|oven|stor(?:e|es|ing|age)|pour\\w*|mix\\w*|open\\w*|assembl\\w*|install\\w*|set ?up|put (?:on|together)|recommend\\w*|worth|value|pric\\w+|affordab\\w*|gift\\w*|presents?|bought|buy\\w*|order\\w*|purchas\\w*|ship\\w*|deliver\\w*|arriv\\w*|customer (?:service|care|support)|company|brand|stars|10\\/10',
  '(?:love[sd]?|loving|like[sd]?|enjoy(?:s|ed|ing)?|obsessed with|happy with|pleased with|impressed (?:with|by)|thank(?:s| you) for) (?:it|this|these|them|those|the|my|your|our|that|how|having|both|everything about)',
].join('|')})\\b`, 'i');
/** After "love my / love that", what is loved can still be anything: the person's life, their new body. */
const PERSONAL = /\b(my|her|his|our) (new )?(life|mood|self|numbers|tests?|results?|recovery|confidence|figure|kids? up)\b|\b(quit|sober|addict\w*|smok(?:ed|ing|er|es)|agony|suffer\w*|calm(s|er|ed|ing)?|naps?|napping|poop\w*|regular(ly)?(?! (use|mug|size|price))|specialist|urgent care|wheez\w*|breathe\w*|shak(?:es|ing|y) (?:less|anymore)|stopped (?:shaking|crying|pulling)|glasses\b(?=.{0,12}(?:gone|anymore))|falling|recovery|flare)\b/i;
/** What it did TO somebody, whatever it was: "keeps me alert", "got me off caffeine", "he no longer...", "took ten years off". */
const DID_TO = /\b(keeps?|kept|gets?|got|makes?|made|helps?|helped|helping|turned|took|settled|lets?)\b (me|him|her|them|us|(my|our|his|her) (?!order|money|coffee|food|kitchen|home|desk|drink|water)\w+)\b(?! (coming back|organi[sz]\w+|on track|a |an |the |to (buy|order|use|wear|cook|bake|carry|store|clean)|buy|order|use|wear|cook|bake|carry|store|clean))|\bno longer\b|\bstopped \w+ing\b|\bthanks to (this|these|it|them)\b|\byears off\b|\b(i|he|she|we) looks? (\d|younger|like (a|my) )|\b(alert|hyper\w*|cravings?|caffeine|gait|cycle|normally|remembers?|behaves?|behaviou?r|concentrat\w+|marriage)\b/i;
const CLAUSE = /[,;:]\s+|\s[-–—]\s|\s(?:and|but|so|because|since|while)\s/i;
const SOMEBODY = /^(?:(?:now|then|also|that|how) )?(?:i|he|she|we|(?:my|our|his|her) \w+)\b/i;
const loose = (s, brief) => DID_TO.test(s) || s.split(CLAUSE).some((c, i) => i > 0 && SOMEBODY.test(c.trim()) && c.trim().split(' ').length > 2 && !aboutProduct(c, brief));
/** "Made for a deeper rest", "herbs that ease worry": a benefit dressed as a specification. A stated purpose has to be a known one. */
const HARD_FACT = /\d|\b(refund|returns?|returned|exchang\w*|warranty|guarantee|ships?|shipping|shipped|deliver\w*|made in)\b/i;
const PURPOSE = /\b(?:for|to|that|which|your)\b (?!(?:(?:a|an|the|all|any|every|easy|use|use with|daily) )?(?:last|eat\w*|cook\w*|bak\w*|drink\w*|order|purity|quality|use|everyday|every|train\w*|travel\w*|work\w*|outdoor\w*|indoor\w*|men|women|kids|dogs?|cats?|puppies|small|medium|large|adult|pump\w*|nurs\w*|hands-free|oven\w*|stovetop|table\w*|stand|store|storage|clean\w*|wash\w*|oz|fit|hold|carry|freshness|durability|floors?|furniture|surfaces?)\b)/i;
const CLAIMED = /\b(carcinogen\w*|youth\w*|longevity|cells?|worry|crav\w+|gait|sensitive|motivat\w+)\b/i;
const FACT = /\b\d+(?:\.\d+)?(?! ?%)\b|\b100 ?% (?:\w+ )?(?:cotton|wool|linen|leather|silk|satisf\w+|recycl\w+|grass|beef|chicken|plant|arabica|satin|bamboo|wood)|\b0% \w+|\b(?:made|handmade|crafted|sourced|grown|roasted|produced|built|designed|ships?|shipping|shipped|deliver\w*|returns?|returned|refund\w*|exchang\w*|guarantee|warranty|ingredients?|contains?|includes?|comes? with|certified|tested|organic|vegan|cruelty|gluten|sugar|soy|corn|grain|dairy|additives?|fillers?|preservatives?|flavou?rs?|colou?rs?|cotton|wool|linen|leather|silk|steel|wood|silicone|glass|ceramic|aluminum|bamboo|canvas|fabric|recycl\w+|dishwasher|machine|oven|waterproof|adjustable|removable|pockets?|straps?|layers?|floors?|size[sd]?|fits?|nonstick|stovetop|eating|cooking|pack|bag|bottle|box|family[- ]owned|patented|hands-free)\b/i;

const titleWords = (brief) => new Set((straight(brief?.product?.title || '').toLowerCase().match(/[a-z]{4,}/g) || []).map((w) => w.replace(/s$/, '')));
export const aboutProduct = (sentence, brief) => {
  if (PERSONAL.test(sentence)) return false;
  if (TALK.test(sentence)) return true;
  const own = titleWords(brief); return (sentence.toLowerCase().match(/[a-z]{4,}/g) || []).some((w) => own.has(w.replace(/s$/, '')));
};
/** Every sentence of a printed quote, or the store's fact, has to be anchored. Bare cheers ("Wow!", "So happy!") may accompany one that is. */
export function anchorIssues(quote, kind, brief) {
  const list = sentences(normSource(quote)).map((s) => norm(s.text));
  if (kind !== 'review') return list.every((s) => FACT.test(s) && !CLAIMED.test(s) && !DID_TO.test(s) && (HARD_FACT.test(s) || !PURPOSE.test(s))) ? [] : ['not_a_product_fact'];
  const cheer = (s) => s.split(' ').length <= 3 && !PERSONAL.test(s);
  return !list.some((s) => loose(s, brief)) && list.some((s) => aboutProduct(s, brief)) && list.every((s) => cheer(s) || aboutProduct(s, brief)) ? [] : ['not_about_the_product'];
}
