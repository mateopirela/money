import { sentences } from './util.mjs';

/**
 * Each aspect is one concrete doubt: what a worried buyer writes, what a happy one writes about THE SAME point, and which site
 * sentence settles it. Aspects are narrow on purpose ("well made" does not answer "gave me a rash"): a wrong pairing is a bad ad.
 */
const good = '(?:great|good|amazing|awesome|delicious|excellent|fantastic|perfect|wonderful|incredible|lovely|nice|best|tasty|yummy|love)';
const A = (theme, summary, concern, answer, fact, best = null) => ({ theme, summary, concern, answer, fact, best });
export const ASPECTS = [
  A('taste', 'Worried it will not taste good',
    /\b(?:taste|flavou?r|after ?taste)\w*\b[^.!?]{0,30}\b(?:bad|awful|gross|terrible|horrible|weird|chalky|bitter|artificial|chemical\w*|off|nasty|bland|not (?:good|great|for me|my favorite)|disappoint\w*|strange|metallic)\b|\b(?:don'?t|didn'?t|doesn'?t|do not|did not|not|hate|dislike)\b[^.!?]{0,16}\b(?:like|love|care for|enjoy|crazy about|fan of|the)\b[^.!?]{0,14}\b(?:taste|flavou?r)|\b(?:too|overly|way) (?:sweet|salty|bitter|bland|sour|spicy)\b|\b(?:strong|bad|weird|funny|slight|chemical) after ?taste|\b(?:taste|flavou?r)\b[^.!?]{0,20}\b(?:worried|skeptical|hesitant)|\b(?:worried|skeptical|hesitant|nervous)\b[^.!?]{0,40}\b(?:taste|flavou?r)/i,
    new RegExp(`\\b(?:tastes?|flavou?rs?)\\b[^.!?]{0,20}\\b${good}\\b|\\b(?:delicious|yummy|tasty)\\b|\\b(?:love|enjoy|${good}) (?:the |this |these |all the |its )?(?:taste|flavou?rs?)\\b|\\bno (?:weird |bad |strange |chemical )?after ?taste`, 'i'),
    /no (?:artificial|weird) (?:flavou?rs?|sweeteners?|after ?taste)|tastes? like/i),
  A('taste', 'Worried their pet will refuse it',
    /\b(?:dogs?|cats?|pups?|puppy|puppies|pets?|he|she|they|fur ?bab\w+)\b[^.!?]{0,20}\b(?:won'?t|wouldn'?t|refuse[sd]?|will not|would not|didn'?t|doesn'?t|don'?t|not)\b[^.!?]{0,12}\b(?:eat|touch|like|interested|take|care for)\b[^.!?]{0,20}(?:\b(?:it|them|this|these|food|treats?|chews?|flavou?r)\b|$)|\b(?:sniffed|walked away|turn(?:s|ed) (?:his|her|their) nose|picky eater)\b/i,
    /\btakes? (?:it|these|them|this) like (?:a )?(?:treats?|candy)\b|\b(?:picky|finicky|fussy)\b[^.!?]{0,80}\b(?:loves?|loved|eats?|gobbles?|devours?|enjoys?)|\b(?:dogs?|cats?|pups?|puppy|puppies|pets?|he|she|they|fur ?bab\w+|pupp?ers?)\b[^.!?]{0,20}\b(?:loves?|loved|devours?|gobbles?|goes? (?:crazy|nuts|wild)|enjoys?|can'?t get enough)\b[^.!?]{0,24}\b(?:it|them|these|this|treats?|food|chews?|taste|flavou?r)\b/i, null, /\b(?:picky|finicky|fussy)\b/i),
  A('taste', 'The smell puts some people off',
    /\b(?:smell|scent|odou?r|fragrance)\w*\b[^.!?]{0,30}\b(?:bad|awful|gross|terrible|horrible|weird|strong|overpowering|overwhelming|nasty|funny|chemical|off|fishy|not (?:good|great|for me))\b|\b(?:strong|bad|awful|horrible|weird|chemical|overpowering|fishy) (?:smell|scent|odou?r|fragrance)|\bsmells? like (?:chemicals|plastic|fish|old)|\b(?:don'?t|didn'?t|do not|did not|hate)\b[^.!?]{0,14}\b(?:smell|scent|fragrance)/i,
    new RegExp(`\\b(?:smells?|scents?|fragrance)\\b[^.!?]{0,16}\\b${good}\\b|\\b(?:love|enjoy|${good}) (?:the |this |these |its |how (?:it|they|this) )?(?:smells?|scents?|fragrance)\\b|\\bsmell(?:s|ed)? (?:so |really |very )?(?:clean|fresh|good|great|amazing)`, 'i'),
    /fragrance[- ]free|unscented|no (?:added |artificial |synthetic )?fragrances?/i),
  A('price', 'Feels expensive',
    /\b(?:expensive|pric[e]?y|overpriced|costly|not worth|waste of (?:money|\$)|rip ?off)\b|\b(?:price|cost)\b[^.!?]{0,20}\b(?:high|steep|too much|a (?:bit|little|lot)|crazy|ridiculous|outrageous|went up|increase\w*)\b|\b(?:wish|if)\b[^.!?]{0,24}\b(?:cheaper|less expensive|cost less|lower price|more affordable)\b|\b(?:hesitant|skeptical|hesitated)\b[^.!?]{0,30}\b(?:price|cost|spend)\b|\b(?:too|so) much money\b/i,
    /\b(?:well |totally |definitely |absolutely |so |but |still )?worth (?:it|every|the (?:price|money|cost|investment|splurge|extra))\b|\b(?:great|good|excellent|amazing|fantastic) (?:value|price|deal)\b|\b(?:very |really |so )?(?:affordable|reasonably priced)\b|\b(?:lasts|lasted|(?:will|does|to|can|they|that|bars|bottles|bags) last) (?:me |us |him |her |for )?(?:a (?:really |very )?long time|forever|(?:\w+ ){0,2}(?:months|years))\b|\bcheaper than\b|\bsav(?:es|ed|ing) (?:me |us )?(?:so much |a lot of )?money\b/i,
    /\b(?:per|a|each) (?:serving|cup|dose|wash|load|day)\b[^.!?]{0,20}\$|\$[\d.]+ (?:per|a|\/) ?(?:serving|cup|dose|wash|load|day)|money[- ]back|satisfaction guarantee|\b\d+[- ](?:day|night)s?\b[^.!?]{0,30}(?:trial|refund|guarantee)|lifetime[^.!?]{0,20}(?:warranty|guarantee)|\d+[- ]year[^.!?]{0,20}warranty/i),
  A('results', 'Doubts it will really work',
    /\b(?:did|does|do|has|have|is)(?:n'?t| not)\b[^.!?]{0,14}\b(?:work(?:ing|ed)?|help(?:ed|ing)?|do (?:anything|much|a thing)|made? (?:a|any) difference|(?:notic|see|seen)\w*[^.!?]{0,16}(?:difference|change|results?|improvement|effect))\b|\bno (?:noticeable |real |visible |significant )?(?:difference|results|improvement|effect|change)\b|\bnot (?:sure|convinced)\b[^.!?]{0,20}\b(?:work|help|difference|doing)\w*|\btoo (?:early|soon) to (?:tell|say)|(?<!\b(?:they|he|she|it|dogs?|cats?|kids?|husband|wife)\b[^.!?]{0,20})\b(?:s[kc]eptic(?:al)?|too good to be true|had my doubts|was doubtful|didn'?t believe)\b/i,
    /\b(?:notic|see|saw|seen|feel|felt|big|huge|real|visible)\w*\b[^.!?]{0,30}\b(?:difference|improvements?|results)\b|\b(?:it|this|these|they|stuff|product|really|actually|definitely) (?:really |actually |definitely |does |do |just )*works?\b(?! (?:out|for me but))|\b(?:made|makes|making) (?:a |such a |all the )?(?:huge |big |world of |real |noticeable |great )?difference\b|\bgame[- ]?changer\b|\b(?:it|this|these|really|has|have|definitely) (?:really |definitely |also )?helps?(?:ed)? (?:with |my |me |her |him |our )/i,
    /clinically (?:proven|tested|studied|shown)|\b\d+[- ](?:day|night)s?\b[^.!?]{0,30}(?:trial|refund|guarantee)|money[- ]back|satisfaction guarantee|\b(?:in|within|after) (?:just |as little as )?\d+[^.!?]{0,8}(?:days|weeks)\b|\bnotice\b[^.!?]{0,30}\bweeks? \d/i),
  A('size', 'May be smaller than expected',
    /\b(?:too|so|very|really|pretty|quite) (?:small|tiny|little|short|thin)\b|\bsmaller than (?:i |we |expected|it looks|pictured|the)|\b(?:runs?|running) (?:a (?:bit|little) )?small\b|\bnot (?:very |that )?(?:big|large) enough|\b(?:wish|if)\b[^.!?]{0,24}\b(?:bigger|larger|longer|taller)\b|\bhalf (?:empty|full)\b/i,
    /\b(?:bigger|larger|roomier) than (?:i |we |expected)|\b(?:plenty of|lots of|so much|enough) (?:room|space)\b|\b(?:holds|fits) (?:a lot|so much|everything|plenty)|(?<!\bpockets?\b[^.!?]{0,20})\b(?:perfect|just the right|great|ideal) size\b|\bgenerous (?:size|portion|amount)/i,
    /\b(?:measures|dimensions|holds|capacity)\b|\b\d+(?:\.\d+)? ?(?:inch(?:es)?|cm|fl\.? oz|oz|ml|servings|count)\b/i),
  A('size', 'May be too big',
    /\btoo (?:big|large|bulky|long|heavy|wide)\b|\b(?:bigger|larger|heavier|bulkier) than (?:i |we |expected)|\b(?:runs?|running) (?:a (?:bit|little) )?(?:big|large)\b|\b(?:wish|if)\b[^.!?]{0,24}\b(?:smaller|lighter|shorter)\b|\b(?:so|very|quite|pretty) (?:bulky|heavy)\b|\b(?:chew|piece|pill|capsule)s? (?:is|are) (?:huge|big|large)/i,
    /\b(?:cut|break|tear|snap)s? (?:\w+ ){0,4}(?:in ?to|in half|up|smaller)[^.!?]{0,20}\b(?:easily|easy|pieces|half)\b|\beas(?:y|ily) (?:to )?(?:break|cut|tear|swallow)|(?<!\bpockets?\b[^.!?]{0,20})\b(?:perfect|just the right|great|ideal) size\b|\b(?:light ?weight|compact|not (?:too )?(?:heavy|bulky))\b/i,
    /light ?weight|compact|easy to swallow|\bsmall breeds?\b/i),
  A('size', 'Not sure about the fit',
    /\b(?:too (?:tight|loose|baggy|snug))\b|\b(?:doesn'?t|didn'?t|don'?t|does not|did not|not) fit\b|\bfit(?:s|ting)?\b[^.!?]{0,20}\b(?:weird|off|poorly|awkward|small|large)\b|\bsizing\b[^.!?]{0,20}\b(?:off|confusing|weird|wrong|inconsistent)|\b(?:unsure|worried|nervous|wasn'?t sure)\b[^.!?]{0,20}\b(?:fit|sizing|size)\b/i,
    /\bfits? (?:me |him |her |us )?(?:perfect(?:ly)?|great|well|just right|like a glove|amazing)\b|\btrue to size\b|\b(?:perfect|great|good) fit\b/i, /size (?:chart|guide)|free exchanges?|adjustable|true to size/i),
  A('shipping', 'Delivery could be slow',
    /\b(?:shipping|delivery|shipment)\b[^.!?]{0,30}\b(?:slow|late|delay\w*|forever|long|weeks|terrible|awful|problem\w*|issue\w*)\b|\bnever (?:arrived|received|came|got (?:it|my|the))\b(?! (?:a |any |an )?(?:\w+ )?(?:response|reply|answer|refund|email|call))|\b(?:slow|late|delayed) (?:shipping|delivery)\b|\btook (?:forever|(?:over |almost |more than )?(?:\w+ )?(?:weeks|a month))[^.!?]{0,20}\b(?:arrive|come|get|ship|deliver)\w*|\b(?:shipping|delivery) took (?:\w+ ){1,3}(?:days|weeks)|\btracking (?:never|didn'?t|hasn'?t)|\b(?:hasn'?t|haven'?t) (?:arrived|received (?:it|my|the))\b|\bstuck in (?:transit|usps|customs)|\bstill (?:haven'?t (?:received|arrived|gotten)|have not (?:received|arrived)|waiting (?:for|on) (?:my|the|it) ?(?:order|package|delivery|shipment|to (?:arrive|come|ship)))\b/i,
    /\b(?:fast|quick|prompt|speedy|super fast|rapid) (?:shipping|delivery|turnaround)\b|\b(?:shipping|delivery) (?:was |is )?(?:so |super |very |really )?(?:fast|quick|prompt|speedy)\b|\b(?:arrived|shipped|came|delivered|received (?:it|my order|them)) (?:\w+ ){0,2}(?:quickly|fast|promptly|early|on time|next day|the next day|in (?:one|two|three|\d) days)\b/i,
    /\b(?:ships?|shipped|dispatched|processed|delivered|delivery|arrives?)\b[^.!?]{0,40}(?:same day|\d|one|two|three)[^.!?]{0,14}(?:day|hour)|same[- ]day/i),
  A('shipping', 'Could arrive damaged or incomplete',
    /\b(?:arrived|came|received|delivered|package|box)\b[^.!?]{0,30}\b(?:damaged|broken|crushed|leak\w*|open(?:ed)?|melted|cracked|missing|wrong|shattered)\b/i,
    /\b(?:well|carefully|securely|beautifully|nicely) (?:packaged|packed|wrapped)\b|\barrived (?:\w+ )?(?:safely|intact|in perfect|perfect|in great)/i, null),
  A('quality', 'May not last or hold up',
    /\b(?:broke(?! (?:it|them|me|my|out|up|in|into|down)\b)|(?<!\b(?:arrived|came|received|already) (?:\w+ ){0,3})broken(?! (?:up|into|down|little|pieces|out))|fell apart|falling apart|falls apart|flimsy|cheaply made|poor(?:ly)? (?:quality|made)|stopped working|quit working|defective|ripped|tore|cracked|peel(?:ing|ed)|rust\w*|wore out|worn out|warped|chipp?ed|scratches (?:easily|up)|won'?t (?:charge|turn on|hold)|died after)\b|\b(?:quality)\b[^.!?]{0,20}\b(?:poor|bad|gone down|went down|declin\w*|cheap|disappoint\w*)\b/i,
    /\b(?:well[- ]made|sturdy|durable|solid(?:ly)? (?:built|made|construction)|built to last|hold(?:s|ing)? up (?:\w+ ){0,3}(?:well|great|perfectly|beautifully|amazing)?|held up|high[- ]quality|(?:great|excellent|amazing|top|outstanding|superb|exceptional) quality|still (?:going strong|looks? (?:like )?(?:new|great)|works? (?:great|perfectly|like new)))\b/i,
    /(?:lifetime|\d+[- ]year|limited)[^.!?]{0,20}(?:warranty|guarantee)|durable|stainless steel/i),
  A('quality', 'Worried about irritated skin',
    /\b(?:rash|irritat\w+|break ?outs?|broke (?:me )?out|burn(?:ed|s|ing)? (?:my|her|his) (?:skin|face|scalp|eyes|lips|hands|legs|arms|underarms?|armpits?)|itch(?:y|ing|ed)|hives|allergic reaction|red bumps|dried out my skin|sensitive skin[^.!?]{0,30}(?:worried|nervous|careful))\b/i,
    /\b(?:no|not|without|doesn'?t|didn'?t|never|hasn'?t|don'?t)\b[^.!?]{0,20}\b(?:irritat\w*|break ?outs?|break me out|rash|burn|itch\w*)|\b(?:gentle|great|perfect|safe|good|works?|amazing) (?:\w+ ){0,3}(?:on|for|with) (?:\w+ ){0,2}sensitive skin/i,
    /sensitive skin|hypoallergenic|dermatologist|fragrance[- ]free/i),
  A('quality', 'Worried about an upset stomach',
    /\b(?:upset (?:\w+ )?(?:stomach|tummy|belly)|(?:stomach|tummy) (?:ache|pain|issues?|problems?|upset|cramps?)|diarrhea|loose stools?|soft (?:stools?|stomach)|vomit\w*|threw up|throw(?:s|ing)? up|nause\w+|burn(?:s|ed|ing)? (?:my|his|her) stomach|stomach (?:\w+ )?burn\w*|bloat(?:ed|ing)|constipat\w+|gave (?:me|him|her) gas|(?:made|makes|making) (?:me|him|her|my \w+|them) (?:so |very |really )?sick)\b/i,
    /\b(?:no|not|without|doesn'?t|didn'?t|never|hasn'?t|zero|don'?t)\b[^.!?]{0,24}\b(?:upset (?:\w+ )?(?:stomach|tummy)|stomach (?:issues?|problems?|upset)|tummy (?:issues?|troubles?)|bloat\w*|nause\w*|gi issues|diarrhea|jitters)|\b(?:gentle|easy) on (?:\w+ ){0,3}(?:stomach|tummy|digestion)|\bsensitive (?:stomach|tummy)[^.!?]{0,50}\b(?:love|great|no|perfect|well|fine|better|zero)/i,
    /gentle on (?:\w+ ){0,3}(?:stomach|digestion)|sensitive stomachs?|easy to digest|easily digest/i),
  A('quality', 'Texture or freshness may disappoint',
    /\b(?:stale|dried out|hard as (?:a )?rock|crumbl\w+|crumbs|clump\w*|gritty|chalky|grainy|mushy|soggy|mold\w*|expired|didn'?t dissolve|doesn'?t dissolve|does not dissolve|texture[^.!?]{0,20}(?:weird|off|bad|odd|strange))\b/i,
    /\b(?:always |so |super |very |really |nice and )fresh\b|\b(?:mixes|dissolves|blends) (?:\w+ ){0,2}(?:easily|well|great|perfectly|smoothly|right)|\b(?:great|love the|perfect|nice|smooth|amazing) (?:\w+ )?texture\b|\bnot (?:gritty|chalky|grainy|stale|dry)\b|\bno (?:clumps|clumping|grit)/i,
    /mixes easily|dissolves|never (?:chalky|gritty)|sealed for freshness|small batch/i),
  A('ease', 'May be hard to use',
    /\b(?:hard|difficult|tricky|impossible|a pain|not easy|struggle\w*) to (?:use|open|close|clean|apply|assemble|install|set ?up|put (?:on|together)|get (?:on|off|out|it)|mix|swallow|squeeze|pour|remove|hold)\b|\b(?:complicated|confusing|instructions (?:were|are) (?:unclear|bad|poor)|no instructions|cumbersome|clunky)\b|\b(?:so|very|really|too|pretty|makes a|a) (?:messy|mess)\b/i,
    /\b(?:so |very |super |really |extremely |incredibly )?(?:easy|simple|effortless) to (?:use|open|close|clean|apply|assemble|install|set ?up|put (?:on|together)|mix|swallow|take|make|prepare|pour|hold)\b|\bmix(?:es)? (?:in )?easily\b|\beasy (?:clean[- ]?up|installation|set ?up)\b|\bno mess\b|\b(?:so|super|very) (?:easy|simple|convenient)\b/i,
    /easy to (?:use|clean|install|apply|assemble)|no (?:tools|mess)|dishwasher[- ]safe|in (?:just |under )?\d+ minutes/i),
  A('ease', 'May be uncomfortable',
    /\b(?:uncomfortable|not (?:very |that |so )?comfortable|digs? in|scratchy|hurts? (?:my|to wear)|gave me blisters|pinche[sd])\b/i,
    /\b(?:so|super|very|really|most|extremely|incredibly|and) comfortable\b|\bcomfortable (?:to|and|all|enough)\b|\b(?:so|super|very|really) (?:comfy|soft|cozy)\b|\bforget (?:i'?m|i am) wearing/i, /comfort|soft/i),
  A('trust', 'Afraid support will not help if something goes wrong',
    /\b(?:customer service|support(?: team)?|company)\b[^.!?]{0,40}\b(?:terrible|awful|horrible|poor|worst|bad|useless|unhelpful|rude|never|no (?:response|reply|help)|ignored?|refus\w+|not (?:help|respond|reply)\w*)\b|\b(?:refus\w+|won'?t|wouldn'?t|denied|never got)\b[^.!?]{0,24}\brefund\w*|\b(?:scam|fraud|false advertising|misleading)\b|\bno (?:response|reply)\b/i,
    /\b(?:customer service|support(?: team)?|customer care)\b[^.!?]{0,24}\b(?:great|amazing|excellent|awesome|wonderful|fantastic|outstanding|helpful|top[- ]notch|incredible|the best|quick|responsive|kind)\b|\b(?:great|amazing|excellent|awesome|wonderful|fantastic|outstanding|best|incredible|helpful) (?:customer service|support|customer care)\b|\b(?:refunded|replaced|sent me a (?:new|replacement))\b[^.!?]{0,40}\b(?:no questions|right away|immediately|quickly|without|same day|in \w+ days?)/i,
    /money[- ]back|satisfaction guarantee|\b\d+[- ](?:day|night)s?\b[^.!?]{0,30}(?:return|trial|refund|guarantee)|(?:return|refund)[^.!?]{0,40}\d+[- ]days?|no questions asked/i),
  A('trust', 'Does not want to be tied to a subscription',
    /\b(?:cancel(?:l?ed|l?ing)?|stop|get out of)\b[^.!?]{0,24}\bsubscription|\bsubscription\b[^.!?]{0,40}\b(?:without|didn'?t|did not|never|can'?t|cannot|hard|charged|trap|impossible)\b|\bcharged (?:me )?(?:again|twice)\b/i,
    /\b(?:easy|simple) to (?:cancel|pause|skip|change|adjust|manage)\b/i, /cancel any ?time|no (?:commitment|subscription)|(?:skip|pause)[^.!?]{0,20}(?:cancel|any ?time)/i),
];

const HEDGE = /\b(?:skeptic\w*|sceptic\w*|hesita\w+|worried|nervous|unsure|wasn'?t sure|on the fence|doubt\w*|at first|almost (?:didn'?t|did not)|too good to be true|i wish|wish (?:it|they|the|there)|only (?:downside|complaint|con|negative|issue|problem|thing)|my one complaint|a (?:bit|little|tad)|though|although|even though)\b/i;
const RESOLVED = /\b(?:but|until|glad|now|however|worth|surprised|actually|changed my mind|proved|converted|believer|so happy|turned out|blown away|yet)\b/i;
const MIXED = /\b(?:but|however|other than|except|unfortunately|wish|only (?:downside|complaint)|too|disappoint\w*|not|although|though)\b/i;
const NEG_BEFORE = /\b(?:not|never|no|isn'?t|wasn'?t|aren'?t|weren'?t|without|nor|don'?t|doesn'?t|didn'?t|nothing|zero|haven'?t|hasn'?t|won'?t)\s+(?:(?:been|have|had|get|got|be|a|an|any|at all|feel|find|the|as|too|so|ever|get|like|cause[ds]?|make|leave|experience[d]?)\s+){0,3}$/i;
const SPOILED = /\b(?:unfortunately|however|disappoint\w*|wish|not|never|don'?t|doesn'?t|didn'?t|won'?t|isn'?t|wasn'?t|wouldn'?t|can'?t|but|except|used to|no longer|supposed to|hope|hoping|would be|would have|if|other (?:brands?|products?|ones)|too)\b/i;

/** Where the review voices the doubt; a denied one ("not too sweet") does not count. */
export function concernIn(parts, re) {
  return parts.find((s) => { const m = s.match(re); return m && !(/^(?:too|so|very|really|pretty|strong|bad|weird|expensive|pric|overpriced|rash|irrit|break|upset|bloat|nause|bitter|chalky|gritty|grainy|clump|uncomf|flimsy|broke|stale|crumb|mess|diarr|constip|itch|hard|difficult|slow|damag)/i.test(m[0]) && NEG_BEFORE.test(s.slice(0, m.index))); });
}
export function answerIn(parts, re) {
  return parts.find((s) => { const m = s.match(re); return m && !SPOILED.test(s.slice(0, m.index).split(/[,;]/).pop().replace(/^\s*but\b/i, '')) && !NEG_BEFORE.test(s.slice(0, m.index)) && !/\b(?:if|any|whether|hope)\b/i.test(m[0]) && !/\b(?:but|however|unfortunately|except|although|not|\w+n't)\b/i.test(s.slice(m.index + m[0].length)); });
}

export function findObjections(reviews, facts = [], { max = 8 } = {}) {
  const parsed = reviews.map((r) => ({ r, parts: sentences(r.text.replace(/[’‘]/g, "'")) }));
  const out = [];
  for (const { theme, summary, concern, answer, fact, best } of ASPECTS) {
    const doubts = []; const solved = []; const praise = [];
    for (const { r, parts } of parsed) {
      const c = concernIn(parts, concern); const low = r.rating != null && r.rating <= 3;
      const hedged = c && !low && HEDGE.test(c);
      if (c && (low || hedged)) doubts.push(r);
      if (!(r.rating >= 4)) continue;
      const a = answerIn(parts, answer);
      // "I was skeptical. By week four he took the stairs again": the outcome is told in its own words
      const told = theme === 'results' && hedged && r.rating === 5 && parts[parts.indexOf(c) + 1];
      if (c && hedged && ((a && RESOLVED.test(r.text)) || (told && !SPOILED.test(told)))) solved.push(r);
      else if (a && !c) praise.push(r);
    }
    // one voice in a large sample is noise, unless that same buyer says how it ended
    if (!doubts.length || (doubts.length === 1 && !solved.length && reviews.length >= 60)) continue;
    const fit = (r) => (r.scope === 'product' ? 0 : 4) + (r.text.length > 400 ? 2 : r.text.length > 220 ? 1 : 0) + (r.verified ? 0 : 0.5) + (MIXED.test(r.text) ? 1.5 : 0) - (best?.test(r.text) ? 3 : 0);
    const rank = (l) => l.sort((a, b) => fit(a) - fit(b));
    // a dog that ignores a bed is not a matter of taste
    const edible = theme !== 'taste' || !/refuse/.test(summary) || doubts.some((r) => /\b(?:eat\w*|ate|tast\w+|food|treats?|chews?|flavou?rs?|powder)\b/i.test(r.text));
    out.push({ theme: edible ? theme : 'other', summary, count: doubts.length, reviewIds: doubts.slice(0, 12).map((r) => r.id),
      answerReviewIds: [...rank(solved), ...rank(praise)].slice(0, 5).map((r) => r.id),
      answerFactIds: fact ? facts.filter((f) => fact.test(f.text)).slice(0, 3).map((f) => f.id) : [] });
  }
  const answered = (o) => (o.answerReviewIds.length || o.answerFactIds.length ? 1 : 0);
  return out.sort((a, b) => answered(b) - answered(a) || b.count - a.count).slice(0, max).map((o, i) => ({ id: `o${i + 1}`, ...o }));
}
