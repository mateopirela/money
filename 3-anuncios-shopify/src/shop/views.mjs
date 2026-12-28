import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, PLANS } from '../core/config.mjs';
import { kvGet } from '../core/db.mjs';
import { watchUrl, siteName, contactEmail, switches } from './settings.mjs';
import { canRevise, canGoAhead, REVISION_REASONS, REVISION_DAYS } from './orders.mjs';
import { refundsOf, refundState } from './stripe.mjs';
import { failureText, reviewsAsk } from './emails.mjs';
import { esc, money, storeLabel, plural } from './html.mjs';

export const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), 'public');
const exampleImages = () => { try { return readdirSync(join(PUBLIC, 'examples')).filter((f) => /^[\w-]+\.(png|jpe?g|webp)$/.test(f)).sort().slice(0, 8); } catch { return []; } };
/** La dirección cambia con el archivo: los navegadores guardan un día lo de /assets. */
const asset = (f) => `/assets/${f}?v=${createHash('sha256').update(readFileSync(join(PUBLIC, f))).digest('hex').slice(0, 10)}`;
const CSS_URL = asset('site.css'); const SCENE_URL = asset('scene.js'); const STUDIO = asset('studio.webp'); const STUDIO_M = asset('studiom.webp');
const { pack10, monthly20 } = PLANS;

const MARK = '<svg viewBox="0 0 20 28" width="20" height="28" aria-hidden="true"><path fill="#1b0c13" d="M0 0h20v28H0z"/><path fill="#ffdf3d" d="M4 6h12v7H4z"/><path fill="#fff" d="M4 18h8v3H4z"/></svg>';
export function layout({ title, description = '', body, path = null, refresh = 0, scene = false }) {
  const url = path && config().publicUrl + path;
  return `<!doctype html>
<html lang="en-US"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>${description ? `<meta name="description" content="${esc(description)}">` : ''}
${url ? `<link rel="canonical" href="${esc(url)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(url)}"><meta property="og:type" content="website">` : '<meta name="robots" content="noindex">'}
${refresh ? `<meta http-equiv="refresh" content="${refresh}">` : ''}<link rel="icon" href="/assets/icon.svg" type="image/svg+xml"><link rel="preload" href="/assets/fonts/archivo.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="${CSS_URL}"><script src="/assets/app.js" defer></script>${scene ? `<script src="${SCENE_URL}" defer></script>` : ''}</head>
<body${scene ? ' class="home"' : ''}><a class="skip" href="#main">Skip to content</a>
<header class="top"><div class="wrap"><a class="brand" href="/">${MARK}<span>${esc(siteName())}</span></a><nav aria-label="Main"><a href="/#how">How it works</a><a href="/#pricing">Pricing</a></nav>${switches().samples.on ? '<a class="btn mini" href="/free">Get 2 free ads</a>' : '<a class="btn mini" href="/#pricing">See pricing</a>'}</div></header>
<main id="main">${body}</main>
<footer><div class="wrap"><span class="who">${esc([config().business.name || siteName(), config().business.postalAddress].filter(Boolean).join(', '))}</span><a href="/#pricing">Pricing</a><a href="/ideas">Ad data by niche</a><a href="/partners">Partners</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/refunds">Refunds</a>${contactEmail() ? `<a href="mailto:${esc(contactEmail())}">${esc(contactEmail())}</a>` : ''}</div></footer></body></html>`;
}
const page = (title, inner, opts = {}) => layout({ title: `${title} | ${siteName()}`, body: `<div class="page"><div class="wrap ${opts.wide ? '' : 'narrow'}"><h1>${esc(opts.h1 || title)}</h1>${inner}</div></div>`, ...opts });
const errorBox = (e) => (e ? `<p class="error" role="alert">${esc(e)}</p>` : '');
const honeypot = '<div class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="company_fax" tabindex="-1" autocomplete="off"></label></div>';
const hidden = (n, v) => (v ? `<input type="hidden" name="${n}" value="${esc(v)}">` : '');

export function messagePage(title, text, { cta, refresh } = {}) {
  return page(title, `<p class="lede">${esc(text)}</p>${cta ? `<p><a class="btn" href="${esc(cta[1])}">${esc(cta[0])}</a></p>` : ''}`, { refresh });
}

const storeField = (v = {}) => `<div class="row"><label for="store">Shopify store URL</label><input id="store" name="store" type="text" inputmode="url" autocomplete="url" autocapitalize="none" spellcheck="false" placeholder="yourstore.com" required maxlength="300" value="${esc(v.store)}"></div>`;
const emailField = (v = {}) => `<div class="row"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required maxlength="254" value="${esc(v.email)}"></div>`;

const FICTION = 'NorthPaw is a fictional store. Its reviews are made up for this demo.';
const ALT = ['Will a picky eater go for it? A review quote beside the bag', 'What if it doesn’t work? The refund policy beside the bag', 'A review quote about the ingredient list', '4.6 out of 5 from 1,284 reviews', '$34, was $40, save $6', '60 soft chews per bag, with three facts from the store', 'A review quote: one chew with breakfast and that is it', 'No corn, wheat, soy or artificial colors'];

/** El viaje por el plató: el texto vive en la página y la escena (escenas/anuncios.js) lo acompaña. */
function journey({ ref, samples }) {
  const ask = samples.on
    ? `<form class="ask" method="post" action="/free">${storeField()}${emailField()}${honeypot}${hidden('ref', ref)}<button class="btn" type="submit" data-busy="Sending">Get 2 free ads</button><p class="fine">No card. We email you a link to confirm, then make the ads.</p></form>`
    : '<p class="ask-off"><a class="btn" href="#pricing">See pricing</a></p>';
  return `<section class="viaje" data-viaje>
<div class="fijo" aria-hidden="true"><picture><source media="(max-aspect-ratio: 19/20)" srcset="${STUDIO_M}"><img src="${STUDIO}" alt="" width="1600" height="1000" fetchpriority="high"></picture><canvas></canvas>
<div class="rotulos"><p class="tag" data-rotulo="fuente"><b>Buyer’s words</b>Verified review, 5 stars</p><p class="tag" data-rotulo="foto"><b>Real product photo</b>From the product page</p><p class="tag no" data-rotulo="sin"><b>Thrown out</b>No source for “#1”</p></div></div>
<div class="cap primero" data-capitulo><h1>Your reviews, made into ads</h1><div class="pie-portada"><p class="lede">Give us your Shopify URL. We send finished image ads with the source beside every claim. <small>${FICTION}</small></p>${ask}</div></div>
<div class="cap" data-capitulo id="how"><div class="txt"><h2>We read what buyers say</h2><p>Your published reviews, your product page and your policies. We look for what makes people hesitate, and for the buyers who already answered it.</p><p class="fine">${FICTION}</p></div></div>
<div class="cap der" data-capitulo><div class="txt"><h2>Their words, your photo</h2><p>A buyer’s sentence answers the doubt, next to your real product photo. We do not redraw your product, and we do not use AI‑generated people.</p></div></div>
<div class="cap" data-capitulo><div class="txt"><h2>No source, no ad</h2><p>Each line must match a review or your own site. An ad that fails that check is thrown out, not softened.</p></div></div>
<div class="cap" data-capitulo><div class="txt"><h2>Ready to upload</h2><p>Finished PNG files for Meta, each with its primary text and headline.</p><p class="cta">${samples.on ? '<a class="btn" href="/free">Get 2 free ads</a>' : '<a class="btn" href="#pricing">See pricing</a>'}</p></div></div>
</section>`;
}

const SOURCES = [['60 soft chews per bag', 'Product page', '60 soft chews per bag.'], ['Free shipping on US orders over $50', 'Shipping policy', 'Free shipping on US orders over $50.'],
  ['No corn, wheat, soy or artificial colors', 'Product page', 'No corn, wheat, soy or artificial colors.'], ['Made in the USA in a cGMP certified facility', 'Product page', 'Made in the USA in a cGMP certified facility.']];

export function landing({ ref = '' } = {}) {
  const sw = switches(); const ex = exampleImages(); const { samples, payments } = sw;
  const buy = (plan, label) => `<a class="btn${plan === 'pack10' ? '' : ' alt'}" href="/order?plan=${plan}${ref ? `&amp;ref=${encodeURIComponent(ref)}` : ''}">${payments.on ? label : 'Opens soon'}</a>`;
  const free = (cls = '') => `<a class="btn${cls}" href="/free">${samples.on ? 'Get 2 free ads' : 'Opens soon'}</a>`;
  const body = `${journey({ ref, samples })}
<section class="fuentes"><div class="wrap"><figure><img src="/examples/06.webp" width="720" height="900" alt="Example ad for a fictional store: 60 soft chews per bag, free shipping on US orders over $50, no corn, wheat, soy or artificial colors, made in the USA in a cGMP certified facility" loading="lazy"><figcaption>Example for a fictional store</figcaption></figure>
<div><h2>Every line has a source</h2><p class="lede">Each ad arrives with an evidence table: what it says, and the exact sentence it came from.</p>
<ul>${SOURCES.map(([claim, where, quote]) => `<li><mark>${claim}</mark><p>“${quote}” <span>${where}</span></p></li>`).join('')}</ul></div></div></section>
${ex.length ? `<section class="muestra"><div class="wrap"><h2>One product, ${ex.length} different ads</h2><p class="lede">Each one starts from a different review or fact.</p></div>
<div class="tira" role="region" aria-label="Example ads" tabindex="0">${ex.map((f, i) => `<img src="/examples/${f}" width="720" height="900" alt="Example ad: ${esc(ALT[i] || `number ${i + 1}`)}" loading="lazy">`).join('')}</div>
<div class="wrap"><p class="fine">${FICTION}</p></div></section>` : ''}
<section class="mercado"><div class="wrap"><h2>We use the pattern, never their words</h2><p>We check which angles your competitors keep paying to run on Meta, and for how long. We never use their words or images.</p></div></section>
<section class="kit"><div class="wrap"><div><h2>What you receive</h2><ul class="ticks">
<li><strong>PNG files sized for Meta placements</strong>Download them one by one or as a ZIP.</li>
<li><strong>Primary text and headline for each ad</strong>Ready to paste into Ads Manager.</li>
<li><strong>An evidence table</strong>Every claim beside the exact sentence it came from, with a link.</li>
<li><strong>Your real product photo</strong>We do not redraw your product, and we do not use AI-generated people.</li></ul></div>
<div class="frames" aria-hidden="true"><div><span class="f11">1:1</span>Feed</div><div><span class="f45">4:5</span>Feed, tall</div><div><span class="f916">9:16</span>Stories, Reels</div></div></div></section>
<section class="precios" id="pricing"><div class="wrap"><h2>Pricing</h2>
<div class="plan"><p class="price nums">$0</p><div><h3>Free set</h3><p>2 ads for one product, with copy and evidence table. One set per store.</p></div>${free(' alt')}</div>
<div class="plan mejor"><p class="price nums">$${pack10.usd} <span>once</span></p><div><h3>10 ads</h3><p>10 different ads, for the product you choose or your best sellers, with copy and evidence table. One free revision within ${REVISION_DAYS} days.</p></div>${buy('pack10', 'Order 10 ads')}</div>
<div class="plan"><p class="price nums">$${monthly20.usd} <span>per month</span></p><div><h3>20 ads every month</h3><p>20 new ads each month, with one free revision per month. Cancel yourself, any time, from your order page.</p></div>${buy('monthly20', 'Start monthly')}</div></div></section>
<section class="dudas"><div class="wrap"><h2>Before you order</h2><div>
<details><summary>Who else uses this?</summary><p>We are new, so we have no customer results to show you. That is why the first two ads are free: judge the work on your own product.</p></details>
<details><summary>What if you cannot make all the ads I paid for?</summary><p>Sometimes a store does not have enough evidence for ten strong ads. We send the ones that pass and refund the rest automatically: on the $${pack10.usd} plan, $${(pack10.usd / 10).toFixed(2)} per missing ad.</p></details>
<details><summary>What if my store has few reviews?</summary><p>We need at least five usable ones. If we cannot read them on your site, we ask you for an export from your review app. If you would rather not send it, we make the ads we can support and refund the rest. If we cannot make any, a paid order is refunded in full.</p></details>
<details><summary>Do you need access to my store or ad account?</summary><p>No. We only read public pages. You upload the ads yourself.</p></details>
<details><summary>Will these ads be profitable?</summary><p>We cannot promise that, and nobody honestly can before you test. We can promise that each claim is one your buyers or your own site already made.</p></details>
<details><summary>Is a person making these?</summary><p>No. Software does the research, the writing, the layout and the checks. You review the result before you run it.</p></details></div></div></section>
<section class="final"><div class="wrap"><h2>${samples.on ? 'See two on your own product' : 'The first two will be free'}</h2><p>${samples.on ? 'Free, no card. One set per store.' : 'We are not taking free requests yet. One set per store when we do.'}</p>${samples.on ? free() : '<a class="btn" href="#pricing">See pricing</a>'}</div></section>`;
  return layout({ title: `${siteName()}: static ads for Shopify stores, every claim sourced`, description: 'Finished static image ads for Shopify stores, written from your real reviews, with the source beside every claim. 2 free, 10 for $149, 20 a month for $399.', body, path: '/', scene: true });
}

export function freePage({ error, v = {}, ref = '' } = {}) {
  if (!switches().samples.on) return page('Free ads open soon', '<p class="lede">We are not taking free requests right now. Please check back.</p>', { path: '/free' });
  return page('Get 2 free ads', `<p class="lede">One set per store. We send a confirmation link first, so nobody can order in your name.</p>${errorBox(error)}
<form class="panel" method="post" action="/free">${storeField(v)}${emailField(v)}<div class="row"><label for="product">Product URL <span class="soft">(optional, otherwise we pick one with good reviews)</span></label><input id="product" name="product" type="text" inputmode="url" autocapitalize="none" maxlength="500" value="${esc(v.product)}"></div>${honeypot}${hidden('ref', ref)}<button class="btn" type="submit" data-busy="Sending">Send my confirmation link</button><p class="small soft">We use your email for this request only. See the <a href="/privacy">privacy policy</a>.</p></form>`, { path: '/free', description: 'Two finished static ads for your Shopify store, free, with the source of every claim.' });
}
export const checkInbox = () => page('Check your inbox', '<p class="lede">If this store can get a free set, a message is on its way with the next step. The link works for 48 hours.</p><p>Nothing after a few minutes? Look in spam, and check that the email was typed correctly. Each store gets one free set, so a store that already had one will not get another.</p>');
export const confirmPage = (token, o) => page('Confirm your free ads', `<p class="lede">Two ads for <strong>${esc(storeLabel(o))}</strong>. Press the button and we start.</p><form method="post" action="/confirm/${esc(token)}"><button class="btn" type="submit" data-busy="Starting">Make my 2 ads</button></form>`);

export function orderPage({ plan = 'pack10', error, v = {}, ref = '' } = {}) {
  const sw = switches();
  if (!sw.payments.on) {
    return page('Orders open soon', `<p class="lede">We are not taking payments yet.</p>${sw.samples.on ? '<p>You can still see the work on your own product: the first two ads are free, no card.</p><p><a class="btn" href="/free">Get 2 free ads</a></p>' : '<p>Free sets will open first. Please check back.</p>'}`, { path: '/order' });
  }
  const opt = (id, name, detail) => `<label><input type="radio" name="plan" value="${id}"${plan === id ? ' checked' : ''} required><span>${name}<span>${detail}</span></span></label>`;
  return page('Order your ads', `${errorBox(error)}<form class="panel" method="post" action="/order">
<fieldset><legend>Plan</legend><div class="choice">${opt('pack10', '10 ads', `$${pack10.usd}, one payment`)}${opt('monthly20', '20 ads every month', `$${monthly20.usd} per month until you cancel`)}</div></fieldset>
${storeField(v)}${emailField(v)}
<div class="row"><label for="product">Product URL <span class="soft">(optional, otherwise we pick one with good reviews)</span></label><p class="small soft">The monthly plan starts with this product and moves to your other best sellers when it runs out of new things to say.</p><input id="product" name="product" type="text" inputmode="url" autocapitalize="none" maxlength="500" value="${esc(v.product)}"></div>
<div class="row"><label for="competitors">Competitors <span class="soft">(optional, up to 3, separated by commas)</span></label><input id="competitors" name="competitors" type="text" maxlength="300" value="${esc(v.competitors)}"></div>
${honeypot}${hidden('ref', ref)}
<label class="check"><input type="checkbox" name="agree" value="yes" required><span>I own this store or can order for it, and I accept the <a href="/terms">terms</a> and <a href="/refunds">refund policy</a>. If I choose the monthly plan, I agree that my card is charged $${monthly20.usd} today and again every month until I cancel. I can cancel at any time from my order page.</span></label>
<button class="btn" type="submit" data-busy="Opening checkout">Continue to payment</button><p class="small soft">Stripe handles the payment. We never see your card number.</p></form>`, { path: '/order', description: 'Order 10 static ads for $149 or 20 every month for $399.' });
}

const FORMAT = { '1x1': 'Square 1:1', '4x5': 'Tall 4:5', '9x16': 'Story 9:16' };
const safeHref = (u) => (/^https:\/\//.test(u || '') ? u : null);
/** Para cada afirmación, de dónde salió literalmente. */
export function evidenceRows(ad, brief) {
  if (ad.evidence) return ad.evidence; // guardada al producir: los identificadores r1, s1 solo valen dentro de su brief
  const reviews = new Map((brief?.reviews || []).map((r) => [r.id, r])); const facts = new Map((brief?.siteFacts || []).map((f) => [f.id, f]));
  return ad.claims.flatMap((c) => c.support.map((s) => {
    const r = reviews.get(s.id); const f = facts.get(s.id);
    const source = s.kind === 'review' ? `Review${r?.rating ? `, ${plural(r.rating, 'star')}` : ''}${r?.date ? `, ${r.date}` : ''}`
      : { site: 'Your website', product: 'Product page', rating: 'Published rating' }[s.kind] || 'Source';
    // la valoración no es una frase de la web: se enseña como dato, sin comillas
    const rating = s.kind === 'rating' && brief?.rating;
    return { claim: c.text, quote: rating ? `${rating.value} out of 5, ${rating.count} reviews` : s.quote, literal: s.kind !== 'rating', source, url: safeHref(r?.url || f?.url || (['product', 'rating'].includes(s.kind) ? brief?.product?.url : '')) };
  }));
}
/** El motivo sin nuestras referencias internas (r18, s1): la fuente ya está en la tabla. */
export const whyText = (ad) => String(ad.why || '').replace(/\s*Backed by [^.]*\b[rso]\d+\b[^.]*\./g, '');
const cover = (ad) => ad.files.find((f) => f.format === '4x5') || ad.files[0];

function adBlock(ad, base, brief) {
  const c = cover(ad); const id = esc(ad.id); const src = (f) => `${base}/f/${id}/${esc(f.format)}.png`;
  const field = (k, label, text) => (text ? `<div class="copy"><b>${label}</b><p id="${id}-${k}">${esc(text)}</p><button type="button" class="btn alt mini" data-copy="${id}-${k}" aria-label="Copy ${label.toLowerCase()}">Copy</button></div>` : '');
  return `<article class="ad" id="${id}"><div><img src="${src(c)}" width="${Number(c.width) || 1080}" height="${Number(c.height) || 1350}" alt="Ad: ${esc(ad.headline)}" loading="lazy"><div class="dl">${ad.files.map((f) => `<a href="${src(f)}?dl=1" download>${esc(FORMAT[f.format] || f.format)}</a>`).join('')}</div></div>
<div><h2>${esc(ad.headline)}</h2>${ad.revised ? '<p class="soft small">Replacement from your revision</p>' : ''}<p class="soft">${esc(whyText(ad))}</p>${field('pt', 'Primary text', ad.primaryText)}${field('hl', 'Headline', ad.metaHeadline)}
<div class="tbl"><table><thead><tr><th scope="col">Claim in the ad</th><th scope="col">Exact source</th></tr></thead><tbody>${evidenceRows(ad, brief).map((r) => `<tr><td>${esc(r.claim)}</td><td>${r.literal ? `“${esc(r.quote)}”` : esc(r.quote)}<br><span class="soft small">${r.url ? `<a href="${esc(r.url)}" rel="noopener nofollow">${esc(r.source)}</a>` : esc(r.source)}</span></td></tr>`).join('')}</tbody></table></div></div></article>`;
}

function revisionForm(o, base) {
  return `<section class="panel" id="revision"><h2>Replace ads you do not want</h2><p>You have one free revision, open for ${REVISION_DAYS} days after delivery. Mark every ad you want replaced: the form works once. If we cannot replace one with evidence behind it, we refund its share.</p>
<form method="post" action="${base}/revise"><fieldset><legend>Ads to replace</legend><div class="pick">${o.result.ads.map((a) => `<label><img src="${base}/f/${esc(a.id)}/${esc(cover(a).format)}.png" width="${Number(cover(a).width) || 1080}" height="${Number(cover(a).height) || 1350}" alt="" loading="lazy"><input type="checkbox" name="ad" value="${esc(a.id)}">${esc(a.headline)}</label>`).join('')}</div></fieldset>
<fieldset><legend>What is wrong with them?</legend>${Object.entries(REVISION_REASONS).map(([k, t]) => `<label class="check"><input type="radio" name="reason" value="${k}" required><span>${t}</span></label>`).join('')}</fieldset>
<div class="row"><label for="rp">Correct product URL <span class="soft">(only if we used the wrong product)</span></label><input id="rp" name="product" type="text" inputmode="url" maxlength="500"></div><button class="btn" type="submit" data-busy="Sending">Replace these ads</button></form></section>`;
}

function billing(o, base) {
  const { subId } = o.notes; if (!subId || o.revision_of) return '';
  const sub = kvGet(`sub:${subId}`) || {};
  if (sub.status === 'canceled') return '<section class="panel"><h2>Monthly plan</h2><p>Your plan is canceled. You will not be charged again.</p></section>';
  return `<section class="panel" id="billing"><h2>Monthly plan</h2>${sub.cancelAtPeriodEnd ? '<p>Your plan ends when the month you paid for is over. You will not be charged again.</p>' : `<p>$${monthly20.usd} every month until you cancel.</p>
<form method="post" action="${base}/product"><div class="row"><label for="np">Product for next month <span class="soft">(leave empty to keep the current one)</span></label><input id="np" name="product" type="text" inputmode="url" maxlength="500" value="${esc(kvGet(`sub_product:${subId}`) || '')}"></div><button class="btn alt" type="submit">Save product</button></form>`}
<div class="bar"><form method="post" action="${base}/portal"><button class="btn alt" type="submit">Card and invoices</button></form>${sub.cancelAtPeriodEnd ? '' : `<form method="post" action="${base}/cancel"><button class="btn alt" type="submit">Cancel plan</button></form>`}</div></section>`;
}

export function orderStatusPage(o, { token, brief, flash, error, revision, paste = '', refunding = false }) {
  const base = `/o/${esc(token)}`; const label = storeLabel(o); const plan = PLANS[o.plan];
  const wrap = (h1, inner, opts) => page(h1, `${flash ? `<div class="notice" role="status"><p>${esc(flash)}</p></div>` : ''}${errorBox(error)}${inner}`, opts);
  const foot = billing(o, base);
  const rejected = refundsOf(o.id).find((r) => r.status === 'failed');
  const bounced = rejected ? `<div class="notice" role="status"><p>Your bank did not accept our refund of ${money(rejected.cents / 100)}, so you do not have it yet. We still owe it to you. ${rejected.retryAt ? 'We will try again within a day and email you.' : `Please tell us another way to pay you${contactEmail() ? `: <a href="mailto:${esc(contactEmail())}">${esc(contactEmail())}</a>` : ''}.`}</p></div>` : '';
  if (o.status === 'pending_confirm') {
    return o.plan === 'sample' ? wrap('Waiting for your confirmation', '<p class="lede">Open the link we emailed you to start.</p>')
      : wrap('Checking your payment', '<p class="lede">This page updates by itself once Stripe confirms it. If you closed the checkout without paying, nothing was charged.</p><p><a href="/order">Back to the order form</a></p>', { refresh: 8 });
  }
  if (['paid', 'queued', 'running'].includes(o.status)) {
    return wrap(o.amount_usd > 0 ? 'Payment received, ads in progress' : 'Your ads are in progress', `<p class="lede">${plan.ads} ads for ${esc(label)}. ${o.status === 'running' ? 'We are reading your reviews and drawing the ads now.' : 'You are in the queue.'}</p><p>You can close this page. ${switches().mail.on ? 'We will email you when they are ready.' : 'Save this link: your ads will appear here.'}</p>${foot}`, { refresh: 20 });
  }
  if (o.status === 'needs_input') {
    return wrap('We need your reviews', `<p class="lede">${esc(reviewsAsk(o))}</p>${/^https:\/\//.test(o.notes.askProduct || '') ? `<p>We need the reviews of this product: <a href="${esc(o.notes.askProduct)}" rel="noopener nofollow">${esc(o.notes.askProduct.replace(/^https:\/\//, ''))}</a></p>` : ''}<p>Export them from your review app (Judge.me, Loox, Okendo, Yotpo and Stamped all have a CSV export) and add the file here. Reviewer names are not used.</p>
<form class="panel" method="post" action="${base}/reviews" enctype="multipart/form-data"><div class="row"><label for="file">CSV file <span class="soft">(up to 2 MB)</span></label><input id="file" name="file" type="file" accept=".csv,text/csv,text/plain"></div><div class="row"><label for="paste">Or paste reviews, one per line, starting with the stars</label><p class="small soft" id="paste-help">Like this: 5 | She takes these like a treat.</p><textarea id="paste" name="paste" maxlength="500000" aria-describedby="paste-help">${esc(paste)}</textarea></div>
<label class="check"><input type="checkbox" name="real" value="yes" required><span>These are real reviews from my customers, copied without changes.</span></label><button class="btn" type="submit" data-busy="Uploading">Send and continue</button></form>${canGoAhead(o) ? `<section class="panel"><h2>Or get what we can make now</h2><p>We make the ads that the evidence supports and refund the share of the ones we cannot make. If we do not hear from you in 3 days, we do this for you.</p><form method="post" action="${base}/go"><button class="btn alt" type="submit" data-busy="Starting">Deliver what you can make now</button></form></section>`
    : o.amount_usd > 0 ? '<p class="small soft">If we do not get them within 14 days, we refund the order in full.</p>' : ''}${foot}`);
  }
  if (o.notes.disputed === 'lost') return wrap('This order is closed', '<p class="lede">Your bank returned this payment to you, so the files are no longer available.</p>');
  if (o.notes.disputed) return wrap('This order is on hold', '<p class="lede">The payment was disputed with the bank, so files are not available while that is open.</p>');
  if (o.status === 'failed' || o.status === 'refunded') {
    if (['checkout_expired', 'payment_failed'].includes(o.error)) return wrap('This order was not paid', '<p class="lede">Nothing was charged.</p><p><a class="btn" href="/order">Order again</a></p>');
    const text = o.status === 'refunded' ? `${refundState(o.id, 'full')?.status === 'failed' ? 'We canceled this order.' : 'We refunded this order.'}${o.error ? ` ${failureText(o.error)}` : ''}` : failureText(o.error);
    return wrap(o.status === 'refunded' ? 'Order refunded' : 'We could not make these ads', `${bounced}<p class="lede">${esc(text)}</p>${o.status === 'failed' && refunding ? '<p>Your full refund is on its way. You do not need to do anything.</p>' : ''}${foot}`);
  }
  // delivered
  if (o.notes.filesPurged) return wrap('These files have expired', `<p class="lede">We keep files for 90 days after delivery and then delete them.</p>${foot}`);
  const { ads, promised } = o.result; const refunds = refundsOf(o.id).filter((r) => r.status !== 'failed').reduce((s, r) => s + (r.cents || 0), 0);
  const until = new Date(Date.parse(o.result.producedAt) + 90 * 86400_000).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' });
  return wrap(ads.length ? `Your ${plural(ads.length, 'ad')}` : 'No ads left in this order', `<p class="lede">For ${esc(o.result.product || label)}. Read the evidence before you run them: you know your product better than its reviews do.</p>
${bounced}${revision ? `<div class="notice"><p>${esc(revision)}</p></div>` : ''}${ads.length < promised ? `<div class="notice"><p>We planned ${promised} ads and ${ads.length} passed our evidence checks.${refunds ? ` We sent back ${money(refunds / 100)} for the rest.` : ''}</p></div>` : ''}
${ads.length ? `<div class="bar"><a class="btn" href="${base}/ads.zip" download>Download all (ZIP)</a>${canRevise(o) ? '<a class="btn alt" href="#revision">Request a revision</a>' : ''}<span class="soft small">Available until ${until}</span></div>` : ''}
${ads.map((a) => adBlock(a, base, brief)).join('')}${canRevise(o) ? revisionForm(o, base) : ''}${o.plan === 'sample' ? `<section class="panel"><h2>Want more like these?</h2><p>${pack10.ads} ads for $${pack10.usd}, or ${monthly20.ads} new ones every month for $${monthly20.usd}.</p><p><a class="btn" href="/order?plan=pack10">Order ads</a></p></section>` : ''}${o.amount_usd > 0 && watchUrl() ? `<section class="panel"><h2>Know when a competitor moves</h2><p>A weekly email with what changed at five competitors: prices, new products and new ads. $149 a month for ad clients instead of $199.</p><p><a class="btn alt" href="${esc(watchUrl())}" rel="noopener">See competitor watch</a></p></section>` : ''}${foot}`, { wide: true });
}

const legalWho = () => { const b = config().business; return esc([b.name || siteName(), b.postalAddress].filter(Boolean).join(', ')); };
const legalContact = () => (contactEmail() ? ` Contact: <a href="mailto:${esc(contactEmail())}">${esc(contactEmail())}</a>.` : '');
export const legal = {
  '/terms': () => page('Terms of service', `<p>These terms are between you and ${legalWho()}.${legalContact()} Last updated December 28, 2026.</p>
<h2>What you buy</h2><p>Static image ads and their copy, made by software from public information about your store. The 10 ad plan is one payment of $${pack10.usd}. The monthly plan is $${monthly20.usd} for ${monthly20.ads} ads, charged on the day you order and on the same day each month until you cancel.</p>
<h2>Canceling the monthly plan</h2><p>Use the Cancel plan button on your order page. It takes effect at the end of the month you already paid for, and that month's ads are still delivered.</p>
<h2>Delivery</h2><p>Ads arrive on a private web page. Anyone with the link can open it, so share it with care. Files are deleted 90 days after delivery.</p>
<h2>Your part</h2><p>You confirm that you own the store or may order for it, that we may use its public product photos, text and reviews for your ads, and that any review file you upload contains real reviews. Read each ad before you run it. You are responsible for the claims you publish, for the rules that apply to your product, such as those for supplements or cosmetics, and for the ad platform's policies.</p>
<h2>Rights</h2><p>Once delivered, you may use the ads anywhere, with no time limit. Your brand, photos and reviews stay yours. If an order is refunded in full, you may not use its ads.</p>
<h2>No promise of results</h2><p>We do not promise sales, return on ad spend, or approval by an ad platform.</p>
<h2>Limits</h2><p>To the extent the law allows, our total liability for an order is the amount you paid for it. Nothing here removes rights you have by law.</p>`, { path: '/terms' }),
  '/privacy': () => page('Privacy policy', `<p>${legalWho()} runs this site.${legalContact()} Last updated December 28, 2026.</p>
<h2>What we collect</h2><p>Your email, your store and product URLs, your order, any review file you upload, and Stripe's payment references. We do not see card numbers. We use no cookies, no ad trackers and no third-party analytics. If you arrive through a partner's link, your browser keeps that partner's code for up to 30 days, and sends it to us only if you fill in a form here, so we can pay the partner. To limit abuse we keep a scrambled code of your IP address for up to two days.</p>
<h2>What we read about a store</h2><p>Public pages, public reviews and public ads. We do not keep reviewer names.</p>
<h2>If you run a store and have not ordered</h2><p>We may read your public pages and a business address you publish there, to decide whether to write to you about our ads. We never buy lists. Every such message has an unsubscribe link, and using it stops all messages for good. We keep your address on a do-not-contact list only for that purpose.</p>
<h2>If you are a partner</h2><p>We keep your name, email, referral link and the commissions you earn.</p>
<h2>Who receives it</h2><p>Stripe for payments, our email provider to send messages you asked for, our hosting provider, and the data and AI services that help read public pages and draft copy. We do not send those services your email address, and we do not sell personal information.</p>
<h2>How long</h2><p>Files and message contents: 90 days. A free request that is never confirmed: 7 days. Records of paid orders: as long as tax and accounting rules require.</p>
<h2>Your choices</h2><p>You can ask for a copy or deletion of your data${contactEmail() ? ' by writing to the address above' : ''}. </p>`, { path: '/privacy' }),
  '/refunds': () => page('Refund policy', `<p>Refunds below are automatic. You do not have to ask. They go back to the card you paid with, and banks usually take 5 to 10 business days to show them.</p>
<h2>We deliver fewer ads than you paid for</h2><p>We refund the share of each missing ad: $${(pack10.usd / 10).toFixed(2)} each on the 10 ad plan, $${(monthly20.usd / 20).toFixed(2)} each on the monthly plan.</p>
<h2>We cannot make any</h2><p>Full refund. If the reason is one that will not fix itself, such as a store we cannot read, we also cancel the monthly plan.</p>
<h2>We need your reviews and do not hear from you</h2><p>If we can make some of the ads without them, we deliver those after 3 days and refund the share of the rest. If we cannot make any, full refund after 14 days.</p>
<h2>Your bank rejects a refund</h2><p>We tell you, and we try once more the next day. If that fails too, we ask you for another way to pay you.</p>
<h2>You do not like some of the ads</h2><p>Every paid order has one free revision within ${REVISION_DAYS} days of delivery. Mark the ads you want replaced. If we cannot replace one, we refund its share.</p>
<h2>Everything else</h2><p>Because the ads are made for your store, delivered ads are not refundable beyond the cases above, except where the law gives you that right.</p>`, { path: '/refunds' }),
};
