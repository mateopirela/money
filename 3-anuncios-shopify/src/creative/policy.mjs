/** Content that is blocked even when a real review or the store's own site says it. */
import { straight } from './text.mjs';
/** Body and safety territory is closed by default: an ordinary phrase must be recognised to get out, not a bad word to get in. */
const IDIOMS = /\b(hands?[- ]?(free|down|off|made|wash\w*|crafted|painted|sewn|soap|towels?|cream|feel|held)|(by|on|second|at|in|out of) hand|in (my|your|his|her) hands?|hand (it|them)|(any|every|on the other) hand|breast ?(feed|fed|pump|milk)\w*|chicken breasts?|heart[- ](shaped|felt|warming)|(with )?all my heart|(by|at) heart|heart of|(caught|catch(es)?|eye) (my |the |your )?eyes?|easy on the eyes?|face value|(clock|watch) face|face of|full[- ]bodied|body (wash|pillow|of)|\d+[- ]?(foot|feet)|(table|chair|desk|pant) legs?|heel height|back (door|yard|pocket|seat|porch|patio|up)|nail(ed|s) it|skin tones?|sour ?dough)\b/gi;
const BODY = /\b(knees?|(my|his|her|their|our|your|lower|upper|bad|sore) back|necks?|shoulders?|spine|hips?|joints?|legs?|feet|foot|ankles?|wrists?|elbows?|hands?|fingers?|(finger|toe)?nails?|toes?|skin|faces?|foreheads?|11'?s|eyes?|eyelids?|lips?|mouth|tongue|teeth|tooth|gums?|breath|ears?|noses?|sinus\w*|throat|lungs?|chest|breasts?|belly|tummy|gut|bowels?|bladder|kidneys?|scalp|muscles?|bones?|cartilage|tendons?|nerves?|brain|heart|body|bodies|pores?|complexion|(my|his|her|your) liver)\b/i;
const WEARING = /\b(fits?|fitted|comfort\w*|comfy|soft|wear\w*|size|sizing|cozy|warm|snug\w*|straps?|holds?|grip|enough room)\b/i;
const BODY_CHANGE = /\b(smooth\w*|soften\w*|softer|gone|better|clear\w*|less|long(er)?|thick\w*|few(er)?|improv\w*|tight(en\w*|er)|firm\w*|stop\w*|no more|no longer|w[ao]ke\w*|young\w*|relax\w*|finally|whit\w+|bright\w*|plump\w*|glow\w*|feels?|felt|fix\w*|help\w*|cured?|now|disappear\w*|remov\w*)\b/i;
const HAIR = /\b(hair|beards?|lash(es)?|(eye)?brows?|coat|fur)\b/i;
const HAIR_CHANGE = /\b(long(er)?|thick\w*|full(er)?|grow\w*|grew|fall\w*|shed\w*|gone|thin\w*|fill\w*|dens\w+|strong\w*|damag\w*|repair\w*)\b/i;
const FIGHTS = /\b(prevent|fight|kill|eliminate|destroy|regulate|flush|rebuild|repair|rejuvenate|stimulate|repel|combat|neutrali[sz]e|protect|sanitize|disinfect|sterilize|purif(y|ie)|calm|reduce|relieve|block|remove|boost|ward)(e?[sd]|l?ing|ion|s)?\b(?! over)/i;
const THINGS = /\b(floors?|furniture|counters?|tables?|cars?|couch|sofa|seats?|leather|scratch\w*|spills?|water|stains?|laptops?|phones?|screens?|rust|heat|rugs?|wood|desks?|cards?|fabric|paint|plants?|books?|odou?rs?|smells?|dust|waste|clutter|mess(es)?|mattress|jewelry|crumbs?|pans?|surfaces?|effort|time|steps?|wind|light|noise|package|box|toilet)\b/i;
function bodyIssue(t) {
  return t.replace(IDIOMS, ' ').split(/(?<=[.!?])\s+/).some((s) => (BODY.test(s) && (!WEARING.test(s) || BODY_CHANGE.test(s))) || (HAIR.test(s) && HAIR_CHANGE.test(s)) || (FIGHTS.test(s) && !THINGS.test(s)));
}

const NUM = '(?:\\d+(?: ?[-–] ?\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|few|couple|several)';
const UNIT = '(?:hours?|days?|nights?|weeks?|months?|washes|uses|applications|doses)';

const RULES = {
  health: [
    /\b(cure[sd]?|curing|heal(s|ed|ing)?|treat(ed|ing|ments?)|treats? (my|his|her|their|the|your|a) (\w+ )?(condition|issue|problem|disease|skin|ears?)|remed(y|ies)|therap\w+|medicin\w+|medicat\w+|medical\w*|prescri\w+|pills?|drugs?|steroids?|antibiotic\w*|surger\w+|vaccin\w+|diagnos\w+|symptoms?|disease\w*|disorders?|syndrome|infection\w*|virus\w*|covid\S*|cancer\w*|tumou?rs?|diabet\w+|arthriti\w*|dysplasia|asthma\w*|seizures?|epilep\w+|alzheimer\S*|dementia|parkinson\S*|stroke|cholesterol|blood (sugar|pressure)|hypertension|kidney|liver (disease|function|health|problem)\w*|cardi\w+|heart (disease|health|condition|problem)\w*|thyroid|hormon\w+|menopaus\w+|fertil\w+|erectile|libido)\b/i,
    /\b(pain(s|ful|-free|free)?|aches?|achy|aching|backache\w*|headaches?|migraines?|sore(ness)?|stiff\w*|limp(ed|ing|s)?|inflam\w+|swell\w+|swollen|cramp\w*|nausea|vomit\w*|diarrh\w+|constipat\w+|bloat\w*|reflux|heartburn|stomach\w*|digest\w+|gut health|probiotic benefits|itch\w*|(less|stopped|no more|constant) scratching|scratching (herself|himself|itself|myself)|allerg\w+|hypoallergenic|rash\w*|hot spots?|eczema|psoriasis|rosacea|dermatitis|acne|breakouts?|blemish\w*|wrinkle\w*|fine lines|anti-?ag(e|ing)|scars?|cellulite|dandruff|hair (loss|growth)|regr(ow|ew)\w*|bald\w*|anxi\w+|depress\w+|stress\w*|panic|insomnia|adhd|autis\w+|ptsd|mental health|detox\w*|toxins?|immun\w+|metabolism|mobility|sick(ness)?|illness\w*|injur\w+|wounds?)\b/i,
    /\b(health\w*|unhealthy|wellness|meds?|glp\S*|gp-?1|ozempic|thinning|(hair|fur) (is |was |started |has been |stopped )?(falling|shedding)|vitamin deficien\w+)\b/i,
    /\b(joints?|hips?) (health|pain|support|care|comfort|function|issues?|problems?|relief)\b/i,
    /\b(supports?|promotes?|boosts?|improves?|strengthens?|enhances?|restores?|relie(f|ves?|ved)|soothes?|eases?|reduces?)\b.{0,40}\b(health\w*|joints?|hips?|immun\w*|digest\w*|gut|brain|heart|skin|sleep|mood|energy|mobility|focus|memory|bones?|muscles?|coat)\b/i,
    /\b(health benefits?|healthier|(vet|doctor|dermatologist|physician|pediatrician|dentist|clinical\w*|scientific\w*)[- ](recommended|approved|tested|proven|formulated|trusted)|clinical\w*|proven (to|results?))\b/i,
    /\b(inhalers?|epi-?pens?|insulin|crutches|canes?(?! sugar)|wheelchairs?|cpap|hospital\w*|emergency room|(blood|lab) ?work|labs? (results?|came|were)|test results?|x-?rays?|mri|biops\w+|a1c|(sugar|iron|vitamin|hormone|ketone)s? levels?|glucose|(o)?estrogen|testosterone|cortisol|serotonin|blood(?! orange)\w*|bleed\w*|bled|bruis\w*|blister\w*|numb\w*|tingl\w*|spasms?|sciatica|neuropath\w*|plantar|bunions?|posture|tinnitus|ringing|vertigo|dizz\w+|fatigue\w*|exhaustion|hangovers?|fevers?|flu|cough\w*|sneez\w*|congest\w*|snor(e|es|ed|ing)|hairlines?|incontinen\w*|nightmares?|night terrors?|jitters?|jittery|sugar crash|pcos|ibs|gerd|celiac|lupus|endometriosis)\b/i,
    /\b(fung(us|al|i)|germs?|bacteria\w*|\w*microb\w+|pathogens?|parasit\w*|worms?|lice|ticks?(?! (all|every|the|off))|fleas?|mites|warts?|cavit(y|ies)|plaque|tartar|gingivitis|utis?|yeast infection|anti-?(bacterial|viral|septic|oxidant)\w*|mold(?!s? to)|mildew)\b/i,
    /\b(my|a|his|her|the|common|head) cold\b(?! (brew|water|drinks?|foam|day|weather|plunge|winter|morning|coffee|press|one|pack|foods?|cereal))|\b(my|her) period\b|\bperiod (days?|cramps?)\b|\b(my|clearer|better|improved|blurry) (vision|eyesight|hearing)\b|\benergy\b(?! (star|effic\w+|sav\w+|bill))|\benergi[sz]\w+|\b(more|better|improved?|mental|laser) (focus|clarity)\b|\bhelps? (me |him |her |us )?(to )?(stay )?(focus|concentrate|relax|calm)\w*|\bbrain fog\b/i,
    /\b(sleep\w*|slept)\b.{0,20}\b(better|through|deep\w*|longer|faster|well|soundly|like a baby|all night|improv\w*|more)\b|\b(better|best|deep\w*|good|great|full|more|restful) (night'?s? )?(of )?sleep\b/i,
    /\b(can|could|able to|finally)\b.{0,20}\b(walk|run|jump|climb|stand|bend|breathe|hear|see|get up|move)\b.{0,30}\b(now|again|finally|without)\b|\bfinally (able to )?(walk|run|jump|climb|stand|bend|breathe|hear|move)\b|\bstairs\b|\bwithout (me |us )?(lifting|carrying)\b/i,
  ],
  safety: [
    /\blife[- ]?sav\w*|\bsav(e|ed|es|ing)\b[^.!?]{0,30}\b(life|lives)\b|\bsaved (me|him|her|us|them)\b(?! (so much |a lot of |lots of |a |some |the |tons of )*(time|money|trip|hassle|space|effort|\$))|\b(alive|died|death|dead(?!line)|dying)\b/i,
    /(?<!\b(?:dishwasher|oven|microwave|freezer|food|stove|stovetop|machine|fridge|colou?r|washer|arrived|came)[- ])\bsafe(ty|r|st|ly)?\b(?! (packed|packaged|wrapped|delivered))/i,
    /\b(non-?)?toxic\b|\bchemical[- ]free\b|\bheavy metals?\b|\bhazard\w*|\bchok(e|es|ed|ing)\b|\bsuffocat\w*|\bdrown\w*|\b(car|bike|bad|serious|horrible) (accident|crash|wreck)\b|\bhit by\b|\battack\w*|\bcollisions?\b/i,
  ],
  expert: [
    /\b(vets?|veterinar\w+|doctors?|physicians?|dermatolog\w+|p(a)?ediatric\w*|dentists?|nutritionists?|dieti[ct]ians?|scientists?|experts?|nurses?|chiropract\w+|therapists?|pharmacists?|surgeons?|midwi(fe|ves)|lactation consultants?|clinics?)\b/i,
    /\btrainers? (recommend\w*|love\w*|approv\w*|suggest\w*|swears?|told|said)|\brecommended by\b|\b\d+ (out of|in) \d+ (\w+ )?(users?|people|customers?|women|men|dogs?|moms?|parents?|owners?|buyers?|agree\w*|said)\b/i,
  ],
  weight_loss: [/\b(weight|lose \w+|lost \w+|los(e|ing) (inches|pounds)|love handles|from (a )?size \d+ (down )?to|(jeans|pants|clothes|dress|belt)\b.{0,12}\b(loose|looser|too big|baggy)( on me)? now|(lost|shed|dropped|drop|lose|down) (about |over )?\d+ ?(lbs?|pounds?|kg|kilos?|inches|sizes?)|fat burn\w*|burns? fat|belly fat|slim(mer|ming)\w*|diet(s|ing|er)?|obes\w+|chubby|overweight|skinny|calorie burn\w*|appetite)\b/i],
  before_after: [
    /\bbefore (and|&|\/|vs\.?) ?after\b|\bbefore\/after\b|\bbefore (pics?|photos?|pictures?)\b/i,
    /\bback to (doing|his|her|their|my|normal|being|running|playing|walking)\b|\blike (a )?(puppy|new (man|woman|dog|cat|person)|years younger)\b|\byears younger\b/i,
    /\bnotic\w+ (an? |the |any |some |such a )?(\w+ )?(changes?|differences?|improvements?|results?)\b|\b(huge|big|massive|noticeable|visible) (differences?|improvements?|changes?)\b|\bnight and day\b|\b(re)?growth\b|\bhair\b.{0,60}\bgrow\w*|\bgrow(n|s|ing) (in length|back|longer|faster|thicker|in)\b|\bsaw (an? |the |some )?(\w+ )?(results?|improvements?|changes?)\b|\b(the|a) difference (in|after|is|was|it)\b/i,
    /\btransform(ed|ation|s|ing)?\b/i,
  ],
  income: [/\b(income|get rich|make (more )?money|made (me )?\$|earn(ed|ing|ings|s)?|side hustle|profit\w*|financial freedom|quit (my|your) job|passive|roi|revenue)\b/i],
  guaranteed_results: [
    /\bguarantee[sd]? (results?|to|you|that|success|it)\b|\b(results?|success|satisfaction) (is |are )?guaranteed\b|\bguaranteed\b/i,
    /\b100 ?% (effective|guarantee\w*|works?|success|safe|cure\w*)\b|\b(works?|worked) every (single )?time\b|\bnever fails?\b|\b(instant|immediate|overnight|permanent|proven) (results?|relief|effects?|fix)\b|\bmiracle\w*|\bmagic(al)?\b|\blife[- ]?chang\w+|\bchanged (my|our|his|her) (life|lives)\b|\bside effects?\b|\b(completely|totally|perfectly) safe\b/i,
  ],
  fda: [/\bf\.?\s?d\.?\s?a\b\.?/i],
  personal_attribute: [
    /\b(are you|you're|you are|do you (have|suffer|struggle|feel)|if you('re| are| have| suffer)|suffer(s|ing|ed)? (from|with)|struggl\w+ (with|to)|tired of (your|being)|your (age|race|religion|sexuality|disability|debt|condition|body|weight|skin|credit|figure))\b/i,
    /\b(christians?|muslims?|jewish|jews?|hindus?|catholics?|gay|lesbian|bisexual|transgender|lgbt\w*|disabled|disabilit\w+|bankrupt\w*|divorced?|pregnan\w+|felons?|immigrants?|republicans?|democrats?|over (40|50|60|70)|(women|men|people|adults) over \d+)\b/i,
  ],
  comparative: [
    /\b(better|cheaper|stronger|softer|nicer|faster|healthier|safer|tastier|superior|more \w+|less \w+|higher quality|worse|easier) (to|than) (?!(i|we) (expected|thought|imagined|hoped)|expected|\$?\d)/i,
    /\b(compared (to|with)|unlike|versus|vs\.?|other (brands?|products?|companies|stores?|ones|options?|kinds?|types?)|others? (i|we)(('ve| have))? (tried|used|bought)|another brand|name brands?|big brands?|competitors?|competition|leading brand|switch(ed|ing)? (from|to)|knock-?offs?|the (last|old) (brand|one|company)|(brands?|ones?|everything) (we|i)('ve| have)? tried|tried (out )?(everything|them all|so many|many|several|a lot|lots|dozens?)|by far the (best|better)|(the )?(\w+ )?(amount|number) of \w+ (i|we)('ve| have)? tried)\b/i,
    /\b(best|only|greatest|top)\b.{0,30}\b(on the market|out there|brands?|on amazon|in the world|available|money can buy|i've (ever )?(tried|used|bought|found)|(we|i)('ve| have) (ever )?(tried|used|bought|found|had))\b/i,
  ],
  profanity: [/\b(f+u+c+k\w*|f\*+\w*|s+h+i+t+\w*|sh\*t|bullsh\w+|bitch\w*|b\*tch|ass(hole|es)?|bad-?ass|damn\w*|goddamn\w*|crap(py|s)?|dick\w*|piss\w*|bastards?|wtf|stfu|omfg|hell|cunt\w*|whore\w*|slut\w*|sex\w*|porn\w*|nude\w*)\b/i],
  pii: [
    /[\w.+-]+@[\w-]+\.\w+|(^|\s)@\w+/, /(\+?\d[\s().-]?){9,}\d/, /\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/, /\border\s?(#|no\.?|number)\s?\d+/i, /#\d{3,}/,
    /\b(my name is|sincerely|regards)\b/i, /\b(mr|mrs|ms|dr|miss)\.? [A-Z]/, /\b\d+ [A-Z]\w+ (st|street|ave|avenue|rd|road|blvd|lane|ln|drive|dr)\b/i,
  ],
  markup: [/[<>{}\\]|https?:|www\.|&#?\w+;|\bjavascript:/i],
  footnote: [/[*†‡§¹²³]/],
};
const URGENCY = /\b(today only|(sale|offer|deal|promo\w*) (ends?|ending|expires?)|ends? (soon|today|tonight|tomorrow|at midnight|in \d+|(sun|mon|tues|wednes|thurs|fri|satur)day)|last (chance|day|call|days)|hurry|limited[- ](time|stock|edition|suppl\w+|quantit\w+|offer|run)|only \d+ (left|remaining|in stock)|\d+ left|sell(s|ing)? (out|fast)|sold out|almost gone|nearly gone|while (supplies|stocks?) lasts?|act (now|fast)|don'?t (miss|wait)|final (hours?|days?|call|sale)|before (it'?s|they'?re) gone|(this|for one) (week|weekend|day) only|running (out|low)|low stock|countdown|for a limited time)\b/i;
const DISCOUNT = /\b\d+ ?(%|percent) (off|discount|savings?|less)|\bsave (up to )?[$€£]?\d|[$€£]\d[\d.,]* off|\b(discount\w*|coupons?|promo\w*|sale|clearance|half (price|off)|bogo|free gift|price drop|deals?|buy (one|two|three|\d+))\b/i;
const MONEY = /[$€£¥]\s?\d|\b\d+([.,]\d+)? ?(dollars?|bucks|usd|eur|gbp|cad|aud|cents)\b/i;
/** In the store's own voice (not inside a customer's quote) these are unsubstantiated superlatives. */
const SUPERLATIVE = /\b(best|finest|greatest|#\s?1|number one|no\. ?1|world'?s|world[- ]class|top[- ]rated|leading|unbeatable|unmatched|unrivall?ed|ultimate|perfect|most (?!orders?\b)\w+|award\w*|revolutionary|superior|favou?rite|loved by|trusted by|highest|purest|safest|strongest|fastest|only (brand|one|product|company))\b|#1/i;
/** A result after a lapse of time is a before/after in words. Orders, shipping and refunds are about logistics. */
const LAPSE = new RegExp(`\\b(by|after|in|within|for|since|about) (about |just |only |the first |a |the )*${NUM}( of)? ${UNIT}\\b|\\b${NUM} ${UNIT} (in|later|now|of (using|taking))\\b|\\bby (week|day|month) \\w+|\\bbetween (week|day|month) \\w+|\\b(week|day|month) \\w+ (and|to) (week|day|month)\\b|\\bagain\\b|\\bsince (starting|using|taking|we started|i started)\\b|\\bon (his|her|their) own\\b`, 'i');
const LOGISTICS = /\b(ship\w*|deliver\w*|arriv\w*|order\w*|porch|refund\w*|returns?|business days?|buy(ing)?|bought|purchas\w*|reorder\w*|lasts?|lasted|warranty|bag|box|bottle)\b/i;

/** voice: 'review' | 'site' | 'product' | 'neutral' (default, strictest). */
export function policyIssues(raw, voice = 'neutral') {
  const t = straight(raw).replace(/\s+/g, ' '); const out = [];
  for (const [name, list] of Object.entries(RULES)) if (list.some((r) => r.test(t))) out.push(`policy:${name}`);
  if (voice !== 'neutral' && voice !== 'price' && bodyIssue(t) && !out.includes('policy:health')) out.push('policy:health');
  for (const s of t.split(/(?<=[.!?])\s+/)) if (LAPSE.test(s) && !LOGISTICS.test(s)) { out.push('policy:before_after'); break; }
  if (voice !== 'site' && URGENCY.test(t)) out.push('policy:urgency');
  if (voice !== 'price' && DISCOUNT.test(t)) out.push('policy:discount_not_from_live_price');
  if (voice !== 'price' && MONEY.test(t) && !(voice === 'site' && /\b(shipping|delivery)\b/i.test(t))) out.push('policy:price_not_from_live_price');
  if (voice !== 'review' && SUPERLATIVE.test(t)) out.push('policy:superlative');
  return [...new Set(out)];
}

const KNOWN_BRANDS = 'amazon chewy petco petsmart walmart costco target kroger walgreens cvs ebay etsy temu shein aliexpress alibaba sephora ulta nike adidas lululemon purina pedigree iams royal canin blue buffalo hills science diet cosequin dasuquin zesty paws greenies milk-bone milkbone kong barkbox farmers dog nutramax starbucks nespresso keurig folgers yeti stanley hydroflask apple samsung dyson olaplex cerave cetaphil neutrogena olay loreal maybelline lush casper purple tempur-pedic ikea wayfair gillette dove colgate crest trustpilot google facebook instagram tiktok'.split(' ');
const BRAND_PHRASES = ['royal canin', 'blue buffalo', 'science diet', 'zesty paws', 'farmers dog', 'hydro flask', 'whole foods', 'trader joes', "trader joe's", "hill's"];
const AMBIGUOUS = new Set(['target', 'royal', 'blue', 'science', 'diet', 'paws', 'dog', 'milk', 'apple', 'purple', 'dove', 'crest', 'lush', 'hills', 'farmers', 'canin', 'buffalo', 'zesty', 'pedigree', 'stanley', 'greenies']);
const FIRST_NAMES = new Set('james john robert michael william david richard joseph thomas charles christopher daniel matthew anthony steven paul andrew joshua kenneth kevin brian george timothy ronald edward jason jeffrey ryan jacob gary nicholas eric jonathan stephen larry justin brandon benjamin samuel gregory alexander patrick raymond dennis jerry tyler aaron jose adam nathan henry douglas zachary peter kyle noah ethan jeremy walter keith roger terry sean gerald carl harold dylan arthur lawrence jesse bryan billy bruce gabriel alan juan albert elijah wayne randy vincent ralph bobby russell bradley philip eugene luke liam oliver lucas mary patricia jennifer linda elizabeth barbara susan jessica karen sarah lisa nancy sandra betty ashley emily kimberly margaret donna michelle carol amanda melissa deborah stephanie rebecca sharon laura cynthia amy kathleen angela shirley brenda emma anna pamela nicole samantha katherine christine helen debra rachel carolyn janet maria catherine heather diane olivia julie joyce lauren kelly christina evelyn judith andrea hannah megan cheryl jacqueline martha teresa gloria sara janice kathryn abigail sophia frances alice judy isabella julia denise amber danielle marilyn beverly natalie theresa diana brittany kayla alexis lori tiffany bella luna charlie cooper sadie milo'.split(' '));
const STARTERS = new Set('everything everyone everybody nothing something shipping delivery quality packaging service product products price flavor taste texture smell size color he she it its this that these those there here who what which how our your her his their one two three both each some someone anyone fabric material dog dogs cat cats puppy pup kids husband wife daughter son customer'.split(' '));
const CAPS_OK = new Set('i i\'m i\'ve i\'d i\'ll ok tv diy usa us u.s uk eu gps led usb american america english canada canadian europe european italian french german australian mexican japanese chinese asian monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december christmas halloween thanksgiving easter hanukkah mom dad german shepherd golden retriever labrador lab husky chihuahua dachshund poodle yorkie pug beagle corgi boxer terrier collie love loves so very the best great amazing really must it they these this not no yes wow never always super favorite highly recommend and is are obsessed perfect worth all every much ever lol omg mg cbd bpa'.split(' '));

/** Names of people, other companies or unknown proper nouns inside customer or site text. */
export function nameIssues(raw, brief, voice) {
  const t = straight(raw).replace(/\s+/g, ' '); const lower = t.toLowerCase(); const out = [];
  const own = new Set(straight(`${brief.store.name} ${brief.product.title} ${brief.store.domain}`).toLowerCase().split(/[^a-z0-9']+/));
  const words = [...t.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)].map((m) => ({ w: m[0].replace(/'s$/, ''), i: m.index }));
  const hasPhrase = (p) => new RegExp(`(^|[^a-z0-9])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(lower);
  if (BRAND_PHRASES.some(hasPhrase) || words.some(({ w }) => KNOWN_BRANDS.includes(w.toLowerCase()) && !own.has(w.toLowerCase()) && !AMBIGUOUS.has(w.toLowerCase()))) out.push('names:third_party_brand');
  const corpus = [brief.product.description, ...brief.siteFacts.map((f) => f.text)].join(' ');
  const plain = ` ${[corpus, ...brief.reviews.map((r) => r.text)].join(' ').replace(/[^\p{L}\s]/gu, ' ')} `;
  for (const a of brief.competitorAds || []) {
    const name = straight(a.advertiser).toLowerCase().replace(/[,.]?\s*\b(inc|llc|ltd|co|corp|gmbh|usa|us)\b\.?/g, '').trim();
    if (!name || straight(brief.store.name).toLowerCase() === name) continue;
    const first = name.split(/\s+/)[0];
    if (hasPhrase(name) || (first.length >= 5 && !own.has(first) && !plain.includes(` ${first} `) && hasPhrase(first))) { out.push('names:competitor'); break; }
  }
  if (words.some(({ w }) => FIRST_NAMES.has(w.toLowerCase()) && !own.has(w.toLowerCase()))) out.push('names:person');
  if (voice === 'review') {
    // "Meekah was picky": nombre al empezar la frase. Una palabra común aparece en minúscula en algún otro sitio.
    for (const m of t.matchAll(/(?:^|[.!?]["')]*\s)([A-Z][\p{L}'’-]{2,}) (?:was|is|has|had|loves?|loved|likes?|eats?|ate|gets|got|and (?:i|we)|will|would|can|does|did|takes?|goes|went|helped)\b/giu)) {
      const l = m[1].toLowerCase(); if (/^[A-Z]/.test(m[1]) && !CAPS_OK.has(l) && !own.has(l) && !STARTERS.has(l) && !plain.includes(` ${l} `)) { out.push('names:unknown_proper_noun'); break; }
    }
    const siteCaps = new Set(corpus.match(/\b[A-Z][a-z]+\b/g) || []);
    for (const { w, i } of words) {
      const before = t.slice(0, i).trimEnd();
      if (!before || /[.!?…:"(]$/.test(before) || !/^\p{Lu}/u.test(w)) continue;
      const l = w.toLowerCase();
      if (!CAPS_OK.has(l) && !own.has(l) && !siteCaps.has(w)) { out.push('names:unknown_proper_noun'); break; }
    }
  }
  return out;
}

const COMMON = new Set('the and for with from all our your you its this that new set kit pack bundle box case size small medium large mini big extra starter gift card best love great good perfect easy free natural organic premium classic original super daily every day pro plus one two three four pcs piece count color black white blue red green pink grey gray beige brown gold silver men mens women womens kids adult dog dogs cat cats pet pets oz lb inch cm made quality soft'.split(' '));
const PACKAGING = /^(bags?|box(es)?|bottles?|jars?|cans?|covers?|lids?|cups?|colou?rs?|items?|products?|refills?|systems?|gifts?|samples?|labels?|designs?|sizes?|flavou?rs?|quality|combo|duo|trio|collection|edition)$/;
const stem = (w) => w.replace(/'s$/, '').replace(/(?<=[a-z]{3})(es|s)$/, (m) => (m === 'es' ? 'e' : '')).replace(/(?<=[a-z]{3})e$/, '');
const plainWords = (s) => straight(s).toLowerCase().match(/[a-z0-9']+/g) || [];
/** Kinds of goods. Review apps mix reviews of sibling products, so "this toy" can land on a crate. */
const KINDS = /\b(?:this|that|these|those|the|both|my|our|their|his|her)\s+(?:[a-z'-]+\s+){0,2}?(toys?|wash(?:es)?|shampoos?|conditioners?|balms?|crates?|kennels?|beds?|harness(?:es)?|leash(?:es)?|collars?|blankets?|bowls?|pans?|pots?|kni(?:fe|ves)|shirts?|tees?|hoodies?|pants|leggings|shorts|dress(?:es)?|socks?|shoes?|boots?|hats?|serums?|cleansers?|masks?|lotions?|candles?|soaps?|mugs?|pillows?|sheets?|wallets?|backpacks?)\b/gi;
const SAME = [['pan', 'pot'], ['tee', 'shirt'], ['crate', 'kennel'], ['shoe', 'boot'], ['pants', 'legging']].map((g) => g.map((w) => stem(w)));
/** Does this customer text talk about a different product of the same store? Two words of its title in a row, or a one-word title used as the thing bought. */
export function otherProductIssues(raw, brief) {
  const own = new Set(plainWords(brief.product.title).map(stem)), t = straight(raw);
  const known = new Set([...own, ...plainWords(brief.product.description || '').map(stem)]);
  for (const m of t.matchAll(KINDS)) if (![stem(m[1].toLowerCase()), ...SAME.filter((g) => g.includes(stem(m[1].toLowerCase()))).flat()].some((w) => known.has(w))) return [`names:other_product(${m[1].toLowerCase()})`];
  const said = plainWords(t).map(stem).join(' ');
  for (const title of brief.store.otherProducts || []) {
    const w = plainWords(String(title).split(/\s[|–—-]\s|\(|,/)[0]).filter((x) => !/^\d/.test(x));
    if (w.every((x) => own.has(stem(x)))) continue;
    for (let i = 0; i + 1 < w.length; i++) {
      const [a, b] = [w[i], w[i + 1]]; const pair = [a, b].map(stem);
      if ([a, b].some((x) => x.length < 3) || pair.every((x) => own.has(x)) || (COMMON.has(a) && COMMON.has(b))) continue;
      // "easy clean" or "dog loves": one ordinary word plus one that is ours says nothing about another product
      if ((COMMON.has(a) && own.has(pair[1])) || (COMMON.has(b) && own.has(pair[0]))) continue;
      if (` ${said} `.includes(` ${pair.join(' ')} `)) return ['names:other_product'];
    }
    // the thing itself ("Collars and harnesses are great"), when it is not a word of ours nor a word for packaging
    const head = w.at(-1);
    if (head?.length > 3 && !COMMON.has(head) && !own.has(stem(head)) && !PACKAGING.test(head)) {
      const n = `${head.replace(/[^a-z0-9]/g, '.').replace(/s$/, '')}(?:e?s)?`;
      if (new RegExp(`^(?:(?:the|these|this|our|my) )?${n} (?:and \\w+ )?(?:is|are|was|were|has|have|looks?|fits?|works?)\\b|\\b(?:loves?|bought|ordered|got|gifted|purchased) (?:(?:the|this|these|both|my|a|an|two|three|\\d+) )?${n}\\b`, 'i').test(t)
        || (w.length === 1 && new RegExp(`[a-z,] ${head[0].toUpperCase()}${n.slice(1)}\\b`).test(t))) return ['names:other_product'];
    }
  }
  return [];
}
