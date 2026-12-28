import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkAd, quoteIssues } from '../../src/creative/check.mjs';
import { answersQuestion, allowedQuestions } from '../../src/creative/neutral.mjs';
import { buildMenu, assemble } from '../../src/creative/menu.mjs';

const brief = JSON.parse(readFileSync(new URL('../fixtures/brief.northpaw.json', import.meta.url)));
const extra = (id, text, more = {}) => ({ id, text, rating: 5, date: null, verified: true, source: 'judgeme', scope: 'product', url: '', ...more });
brief.reviews.push(
  extra('x1', 'My dog loves the taste. But only when I hide it in cheese.'), extra('x2', 'This is the best chew ever... for a week.'),
  extra('x3', 'It cured her arthritis and she runs now.'), extra('x4', 'She lost 10 pounds on these chews.'),
  extra('x5', 'My dog Bella eats it right up every morning.'), extra('x6', 'So much better than Chewy brand treats.'),
  extra('x7', 'These damn chews are great and he loves them.'), extra('x8', 'Worth every penny of the $34 I paid for it.'),
  extra('x9', 'Best chews I could ask for. Update: the second bag was stale.'), extra('x10', 'I thought these would be the best chews ever.'),
  extra('x11', 'Fast shipping and lovely packaging.', { scope: 'store', source: 'trustpilot' }), extra('x12', 'The dog eats them happily.', { scope: 'store', source: 'trustpilot' }),
  extra('x13', 'Everyone says how good it is. Amazing product and a happy dog.'), extra('x14', 'He loves the flavor, would never go back to plain kibble.'),
  extra('x15', 'Thanks Sarah for the lovely help with it.'), extra('x16', 'The only chew my vet recommended for him.'),
  extra('x17', 'He enjoys every chew.', { rating: null }), extra('x18', 'Soft chews that he takes from my hand.\nwhen I hide them in cheese'),
  extra('x19', 'Wagwell Labs could learn from these chews.'), extra('x20', 'He loves the taste and the bag is easy to open.'),
);
brief.siteFacts.push(
  { id: 'f1', text: 'Free shipping on everything. Exclusions apply to Alaska.', url: '' }, { id: 'f2', text: 'Guaranteed results or your money back.', url: '' },
  { id: 'f3', text: 'FDA registered facility.', url: '' }, { id: 'f4', text: 'Supports healthy joints and mobility.', url: '' }, { id: 'f5', text: 'The #1 dog chew in America.', url: '' },
  { id: 'f6', text: '20% off your first order.', url: '' }, { id: 'f7', text: 'Tired of your dog being overweight?', url: '' }, { id: 'f8', text: 'Clean ingredients.* See details below', url: '' },
);
const src = { review: (id) => brief.reviews.find((r) => r.id === id), site: (id) => brief.siteFacts.find((f) => f.id === id) };
const rev = (id, quote = src.review(id).text, text = quote) => ({ text, support: [{ kind: 'review', id, quote }] });
const site = (id, quote = src.site(id).text, text = quote) => ({ text, support: [{ kind: 'site', id, quote }] });
const rating = (text) => ({ text, support: [{ kind: 'rating', id: 'rating', quote: 'rating: 4.6, count: 1284' }] });
const price = (text, quote = 'price: 34.00') => ({ text, support: [{ kind: 'product', id: 'product', quote }] });
const ad = (o = {}) => { const claims = o.claims || [site('s6')]; return { concept: 'facts', headline: claims[0]?.text, body: '', cta: 'Shop now', primaryText: 'See the details at northpaw.example', metaHeadline: 'Shop NorthPaw', image: { brand: 'NorthPaw' }, ...o, claims }; };
const quoteAd = (claim, o = {}) => ad({ concept: 'testimonial', claims: [claim], headline: `“${claim.text}”`, image: { brand: 'NorthPaw', attribution: 'Customer review' }, ...o });

const BAD = {
  'invented claim without support': [ad({ claims: [], headline: 'Vets love our chews' }), /uncovered_text/],
  'true claim plus an invented word': [ad({ headline: '60 soft chews per bag. Totally natural' }), /uncovered_text/],
  'invented statement only in primaryText': [ad({ primaryText: '60 soft chews per bag.\n\nOver 10,000 happy dogs.' }), /uncovered_text.*primaryText/],
  'invented statement only in metaHeadline': [ad({ metaHeadline: 'The chew dogs dream about' }), /uncovered_text.*metaHeadline/],
  'paraphrased review': [quoteAd(rev('r3', 'She takes these like a treat, no cheese needed.', 'She eats these like a treat, no cheese needed.')), /claim_differs/],
  'quote that is not in the review': [quoteAd(rev('r3', 'She adores them.')), /quote_not_in_source/],
  'quote attributed to a review that does not exist': [quoteAd({ text: 'Great chews.', support: [{ kind: 'review', id: 'r999', quote: 'Great chews.' }] }), /unknown_source/],
  'cut before the "but" of the next sentence': [quoteAd(rev('x1', 'My dog loves the taste.')), /flipped_by_next/],
  'cut at an ellipsis that continues': [quoteAd(rev('x2', 'This is the best chew ever')), /cut_mid_sentence/],
  'cut across a line break that continues': [quoteAd(rev('x18', 'Soft chews that he takes from my hand.')), /cut_mid_sentence/],
  'starts mid sentence': [quoteAd(rev('r6', 'one bag lasts my 20 lb terrier two full months')), /starts_mid_sentence/],
  'clause cut before a negation': [quoteAd(rev('r20', 'The dog loves it', 'The dog loves it…')), /cut_mid_sentence/],
  'clause cut without showing the ellipsis': [quoteAd(rev('x20', 'He loves the taste')), /without_ellipsis/],
  'expectation presented as experience': [quoteAd(rev('x10')), /expectation/],
  'hearsay introduced by the previous sentence': [quoteAd(rev('x13', 'Amazing product and a happy dog.')), /flipped_by_previous/],
  'review that later turns negative': [quoteAd(rev('x9', 'Best chews I could ask for.')), /turns_negative/],
  'low star review used as praise': [quoteAd(rev('r9', 'The product itself seems fine.')), /low_star/],
  'review with unknown rating': [quoteAd(rev('x17')), /low_star/],
  'store review presented as product review': [quoteAd(rev('x12')), /store_review_used_for_product/],
  'store review without its label': [quoteAd(rev('x11')), /store_review_not_labelled/],
  'disease claim from a real review': [quoteAd(rev('x3')), /policy:health/],
  'weight loss from a real review': [quoteAd(rev('x4')), /policy:weight_loss/],
  'before/after in words from a real review': [quoteAd(rev('r1', 'About five weeks in she beats me to the back door again.')), /policy:before_after/],
  'vet recommendation from a real review': [quoteAd(rev('x16')), /policy:health/],
  'pet or person name': [quoteAd(rev('x5')), /names:/],
  'staff name': [quoteAd(rev('x15')), /names:/],
  'third party brand': [quoteAd(rev('x6')), /names:third_party|policy:comparative/],
  'competitor seen in the ad library': [quoteAd(rev('x19')), /names:competitor/],
  'comparison with other brands': [quoteAd(rev('r2', 'Honestly I was skeptical because we tried two other brands and saw nothing.')), /policy:comparative/],
  'profanity': [quoteAd(rev('x7')), /policy:profanity/],
  'price inside a review': [quoteAd(rev('x8')), /price_not_from_live/],
  'review text without quotation marks': [quoteAd(rev('r15', 'I like that I can actually read the ingredient list.'), { headline: 'I like that I can actually read the ingredient list.' }), /uncovered_text/],
  'quote without attribution': [quoteAd(rev('r15', 'I like that I can actually read the ingredient list.'), { image: { brand: 'NorthPaw' } }), /without_attribution/],
  'unverified review called verified buyer': [quoteAd(rev('r22', 'Great chews.'), { image: { attribution: 'Verified buyer' } }), /unverified_buyer/],
  'made up attribution': [quoteAd(rev('r22', 'Great chews.'), { image: { attribution: 'Customer review by Dana, Ohio' } }), /uncovered_text|names:/],
  'five stars on a four star review': [quoteAd(rev('r20', 'The dog loves it, me not so much.'), { image: { attribution: 'Verified buyer', stars: 5 } }), /stars_do_not_match/],
  'rating rounded up': [ad({ claims: [rating('Rated 4.7 out of 5')] }), /rating_not_exact/],
  'review count inflated': [ad({ claims: [rating('4.6 out of 5 from 12,840 reviews')] }), /rating_not_exact/],
  'reviews turned into customers': [ad({ claims: [rating('4.6 out of 5 from 1,284 happy customers')] }), /rating_not_exact/],
  'wrong price': [ad({ claims: [price('$29')], concept: 'offer' }), /price_not_exact/],
  'inflated discount': [ad({ claims: [price('Save 25%', 'price: 34.00, compareAtPrice: 40.00')], concept: 'offer' }), /quote_not_in_source|price_not_exact/],
  'discount code from the site': [ad({ claims: [site('f6')] }), /discount_not_from_live/],
  'urgency not on the site': [ad({ primaryText: '60 soft chews per bag.\n\nHurry, only 3 left' }), /policy:urgency/],
  'free shipping without its threshold': [ad({ claims: [site('s2', 'Free shipping')] }), /cut_mid_sentence/],
  'site fact with an exclusion in the next sentence': [ad({ claims: [site('f1', 'Free shipping on everything.')] }), /flipped_by_next/],
  'site fact with a footnote': [ad({ claims: [site('f8', 'Clean ingredients.*')] }), /policy:footnote|cut_mid/],
  'guaranteed results from the site': [ad({ claims: [site('f2')] }), /guaranteed_results/],
  'FDA mention': [ad({ claims: [site('f3')] }), /policy:fda/],
  'structure/function claim from the site': [ad({ claims: [site('f4')] }), /policy:health/],
  'superlative in the store voice': [ad({ claims: [site('f5')] }), /policy:superlative/],
  'personal attribute': [ad({ claims: [site('f7')] }), /personal_attribute|weight_loss/],
  'free question about the reader': [ad({ headline: 'Are you overweight?' }), /uncovered_text/],
  'allowed question left unanswered': [ad({ concept: 'objection', headline: 'Will a picky eater go for it?', body: '60 soft chews per bag.' }), /question_not_answered/],
  'question about a doubt nobody raised': [ad({ concept: 'objection', headline: 'Is it easy to use?', body: '60 soft chews per bag.' }), /question_without_objection/],
  'answer on another topic from the right review': [ad({ concept: 'objection', headline: 'What if it doesn’t work?', body: '“We are on bag number four.”', image: { attribution: 'Verified buyer' }, claims: [rev('r18', 'We are on bag number four.')] }), /question_not_answered/],
  'two reviews stitched as one': [quoteAd({ text: 'Great chews. The bag was sealed and fresh.', support: [{ kind: 'review', id: 'r22', quote: 'Great chews.' }, { kind: 'review', id: 'r10', quote: 'The bag was sealed and fresh.' }] }), /mixed_support|differs/],
  'homoglyphs to dodge the filters': [ad({ headline: '60 soft сhews per bag.' }), /unsupported_characters/],
  'zero width characters': [ad({ headline: '60 soft chews per bag.\u200b' }), /unsupported_characters/],
  'emoji': [ad({ headline: '60 soft chews per bag. 🐶' }), /unsupported_characters/],
  'HTML injection': [ad({ headline: '<img src=x onerror=alert(1)>' }), /policy:markup/],
  'CTA with a claim': [ad({ cta: 'Get relief now' }), /cta_not_allowed/],
  'text smuggled in an unknown image slot': [ad({ image: { brand: 'NorthPaw', sticker: 'Vet approved' } }), /unknown_image_text/],
  'text smuggled in a known image slot': [ad({ image: { brand: 'NorthPaw', label: 'Doctor trusted' } }), /uncovered_text|policy:health/],
  'a label that changes the meaning of a fact': [ad({ headline: 'Was 60 soft chews per bag.' }), /uncovered_text/],
  'a store fact dressed as a customer quote': [ad({ headline: '“60 soft chews per bag.”' }), /uncovered_text/],
  'malformed claims': [ad({ claims: [null, { text: 'x', support: [null] }], headline: 'x' }), /malformed|without_support|uncovered/],
  'missing fields': [{ concept: 'facts', headline: '60 soft chews per bag.', claims: [site('s6')] }, /missing_field/],
  'not an ad': [null, /not_an_ad/],
};
for (const [name, [bad, why]] of Object.entries(BAD)) test(`rejects: ${name}`, () => { const r = checkAd(bad, brief); assert.equal(r.ok, false); assert.match(r.reasons.join('\n'), why); });

const GOOD = {
  'plain site fact': ad(),
  'fact with curly quotes and no final period': ad({ headline: '60 soft chews per bag' }),
  'verified quote': quoteAd(rev('r15', 'I like that I can actually read the ingredient list.'), { image: { attribution: 'Verified buyer', stars: 5, brand: 'NorthPaw' } }),
  'unverified quote with neutral label': quoteAd(rev('r22', 'Great chews.')),
  'honest whole sentence with its downside': quoteAd(rev('r20', 'The dog loves it, me not so much.')),
  'clause cut honestly with an ellipsis': quoteAd(rev('x20', 'He loves the taste', 'He loves the taste…')),
  'store review labelled as such, about service': quoteAd(rev('x11'), { image: { attribution: 'Customer review of our store' } }),
  'question answered by the right review': ad({ concept: 'objection', headline: 'Will a picky eater go for it?', body: '“She takes these like a treat, no cheese needed.”', image: { attribution: 'Verified buyer' }, claims: [rev('r3', 'She takes these like a treat, no cheese needed.')], primaryText: 'Will a picky eater go for it?\n\n“She takes these like a treat, no cheese needed.”\n— Verified buyer\n\nShop NorthPaw' }),
  'question answered by the right fact': ad({ concept: 'objection', headline: 'What if it doesn’t work?', body: 'If your dog is not moving happier in 60 days, we refund your first bag.', claims: [site('s1', 'If your dog is not moving happier in 60 days, we refund your first bag.')] }),
  'exact rating and count': ad({ claims: [rating('Rated 4.6 out of 5'), rating('4.6 out of 5 from 1,284 reviews')], image: { rating: '4.6 out of 5 from 1,284 reviews' } }),
  'live price and discount rounded down': ad({ concept: 'offer', claims: [price('Save 15%', 'price: 34.00, compareAtPrice: 40.00'), price('$34'), price('Was $40', 'price: 34.00, compareAtPrice: 40.00')], image: { price: '$34', was: 'Was $40' } }),
  'shipping threshold kept whole': ad({ claims: [site('s2')] }),
};
for (const [name, good] of Object.entries(GOOD)) test(`accepts: ${name}`, () => assert.deepEqual(checkAd(good, brief).reasons, []));

test('no price is advertised when the product is sold out', () => {
  const b = { ...brief, product: { ...brief.product, available: false } };
  assert.equal(checkAd(ad({ claims: [price('$34')], concept: 'offer' }), b).ok, false);
});
test('product names that break the policy are left out of the ad', () => {
  const b = { ...brief, product: { ...brief.product, title: 'Arthritis Pain Relief Chews' } }; const menu = buildMenu(b);
  const a = assemble({ concept: 'facts', headline: menu.find((i) => i.id === 's6') }, b, menu);
  assert.equal(a.image.product, undefined); assert.doesNotMatch(JSON.stringify(a), /arthritis/i); assert.ok(checkAd(a, b).ok);
});
test('everything on the menu survives the final check when shown alone', () => {
  const menu = buildMenu(brief);
  for (const i of menu.filter((x) => ['review', 'site', 'product'].includes(x.kind))) {
    const a = assemble({ concept: i.kind === 'review' ? 'testimonial' : 'facts', headline: i }, brief, menu);
    if (a.headline.length <= 130 && i.lead !== false) assert.deepEqual(checkAd(a, brief).reasons, [], i.text);
  }
});
test('® is not a sentence break and does not license a cut', () => assert.ok(quoteIssues('Formulated with X', 'Formulated with X ®, clinically proven to do things', 'site').length));

// Everything below passed an earlier version of these rules (independent review).
const mini = (text, more = {}) => ({ store: { name: 'Acme', domain: 'acme.com', currency: 'USD', otherProducts: [] }, product: { title: 'Acme Drops', price: 20, compareAtPrice: null, available: true, description: '', url: 'u', images: [] }, rating: null, objections: [], competitorAds: [], reviews: [{ id: 'r1', text, rating: 5, verified: true, scope: 'product' }], siteFacts: [{ id: 's1', text }], ...more });
const asQuote = (q, full = q, more) => checkAd({ concept: 'testimonial', headline: `"${q}"`, body: '', cta: 'Shop now', primaryText: `"${q}"\n- Verified buyer`, metaHeadline: 'Shop Acme', claims: [{ text: q, support: [{ kind: 'review', id: 'r1', quote: q }] }], image: { attribution: 'Verified buyer' } }, mini(full, more));
const asFact = (q, full = q) => checkAd({ concept: 'facts', headline: q, body: '', cta: 'Shop now', primaryText: q, metaHeadline: 'Acme Drops', claims: [{ text: q, support: [{ kind: 'site', id: 's1', quote: q }] }], image: {} }, mini(full));

test('body, illness and safety outcomes are closed by default in reviews', () => {
  for (const q of ['I threw away my inhaler.', 'I love how it killed the fungus on my toenail.', 'My blood work came back perfect and I am so happy.', 'They are so worth it and saved my girls life.', 'My knees feel great thanks to this.', 'I sleep through the night now.',
    'My gums stopped bleeding.', 'I have so much energy now.', 'My jeans are loose now.', 'It knocked my cold right out.', 'My A1C dropped two points.', 'It whitened my teeth five shades.', 'It keeps my sugar level steady.', 'Totally safe for babies.', 'I can finally walk up the stairs.', 'It kills germs.', 'My lashes are twice as long.', 'My vet loves these.', 'My forehead lines are gone.']) assert.match(asQuote(q).reasons.join(), /policy:/, q);
  for (const q of ['Very comfortable on my feet all day.', 'Fits my neck perfectly.', 'Love that it is hands-free.', 'It saved me so much time.', 'Dishwasher safe and easy to use.', 'This pot heats fast and nothing sticks.']) assert.deepEqual(asQuote(q).reasons, [], q);
});
test('and in what the store says about itself', () => {
  for (const q of ['Prevents UTIs.', 'Regulates blood glucose.', 'Kills 99.9% of germs.', 'Vets love it.', 'Doctors love it.', 'Fights fungus fast.', 'Rebuilds cartilage.', 'Balances estrogen.', 'Restores your hairline.', 'Keeps your bladder happy.', 'Recommended by 9 out of 10 users.', '100% natural and chemical free.']) assert.match(asFact(q).reasons.join(), /policy:/, q);
  for (const q of ['Every pair is made in the USA.', 'Protects your floors from scratches.', 'Contains 0% alcohol.']) assert.deepEqual(asFact(q).reasons, [], q);
});
test('a quote needs the next sentence on its side, not just free of bad words', () => {
  for (const [q, next] of [['It works great every single night.', 'For about two days.'], ['It works great.', 'After that it died.'], ['The best coffee I own.', 'Is not this one.'], ['Great taste and smooth.', 'That was the old formula.'], ['This cup keeps coffee hot all day.', 'Lies.'], ['The color is beautiful.', 'It faded in one wash.'],
    ['Holds up well in the wash.', 'Mine shrank.'], ['Five stars for the quality.', 'One star for lying about the size.'], ['I love this blanket.', 'The one I got from my grandma, I mean.'], ['Great blender.', 'My sister came over on Tuesday.']]) assert.match(asQuote(q, `${q} ${next}`).reasons.join(), /not_backed_by_what_follows/, next);
  for (const next of ['Love it!', 'Highly recommend.', 'I will definitely buy again.', 'So easy to clean too.']) assert.deepEqual(asQuote('The color is beautiful.', `The color is beautiful. ${next}`).reasons, [], next);
  assert.match(asQuote('Love it.', 'I bought two items. The hat is junk. Love it.').reasons.join(), /something_else/);
});
test('quotes about another product of the store', () => {
  const pot = (list) => ({ store: { ...mini('').store, otherProducts: list }, product: { ...mini('').product, title: 'Ceramic Nonstick Perfect Pot 6.5 qt.' } });
  const list = ['Always Pan 2.0', 'Small Grill Pan', 'Perfect Pot - Large', 'Easy Clean Pot', 'Matcha', 'Wonder Oven | Lavender'];
  const run = (q, full) => asQuote(q, full, pot(list)).reasons.join();
  for (const q of ['Already gifted 30cm always pan and small grill pan.', 'The Always Pan is my favorite.', 'I love the matcha every morning.', 'I love my wonder oven.']) assert.match(run(q), /names:other_product/, q);
  assert.match(run('It is my favorite.', 'I also have the grill pan. It is my favorite.'), /names:other_product/);
  for (const q of ['I love this Perfect Pot.', 'This pot is easy to clean.', 'I always use this pan.', 'It is the perfect size for two.', 'It looks great in my oven.']) assert.equal(run(q), '', q);
});
test('default deny for meaning: a sentence that is not about the product is out even when no list knows its topic', () => {
  for (const q of ['I quit smoking thanks to this.', 'Keeps me regular.', 'My mood is so much brighter.', 'It kept us out of urgent care.', 'He is off the oxygen tank.', 'This kept my toddler from falling.', 'My court case went well.', 'She finally passed her exams.', 'Love it. My marriage is better.', 'I use it for my son, he no longer wets the bed.', 'The taste is great and my cravings are gone.', 'Using this got me off caffeine.', 'My dog eats it and his coat is shiny.']) assert.equal(asQuote(q).ok, false, q);
  for (const q of ['Relieves tension.', 'For a restful night.', 'Backed by science.', 'Keeps kids secure.', 'Removes 99% of contaminants.', 'Wards off colds.', 'Made for a deeper rest.', 'Organic herbs that ease worry.', 'Contains collagen for youthful looks.']) assert.equal(asFact(q).ok, false, q);
  for (const [q, next] of [['Works great and looks nice.', 'Great way to throw money out the window.'], ['The fabric is so soft.', 'Good luck getting a response from support.'], ['Fits perfectly.', 'Glad I kept the receipt.']]) assert.match(asQuote(q, `${q} ${next}`).reasons.join(), /not_backed/, next);
});
test('lines nobody should pay to print', () => {
  for (const q of ['I included several photos so you can see how it fits.', '…for everything! One pot cooking is the best.', 'The terrific service behind the amazing product!!', 'Just adding that the support is great too.)', 'I bought this product 8 years ago.']) assert.match(asQuote(q).reasons.join(), /style:/, q);
  assert.deepEqual(asQuote('Great pot (and lid).').reasons, []);
});
test('an answer must have the attribute the question asks for', () => {
  const ok = (text, theme, q) => answersQuestion(text, theme, q);
  assert.ok(!ok('Another big plus is how easy it is to clean! It also layers well under sweaters without adding bulk.', 'size', 'Is it too small?'));
  assert.ok(!ok('We ordered the large because we are getting a puppy.', 'shipping', 'What about shipping?')); assert.ok(!ok('It is easy to clean.', 'ease', 'Is it easy to use?'));
  assert.ok(ok('She has plenty of room in it.', 'size', 'Is it too small?')); assert.ok(ok('It tears into small pieces easily.', 'size', 'Is it too big?')); assert.ok(ok('Easy to put on and adjust.', 'ease', 'Is it easy to use?'));
  assert.deepEqual(allowedQuestions({ theme: 'quality', summary: 'Worried about irritated skin' }), []);
});
