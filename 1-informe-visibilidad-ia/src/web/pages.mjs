// Páginas públicas. Mismos colores y mismas casillas que el informe: verde = nombrado, gris = no nombrado.
import { PRICES } from '../config.mjs';
import { questionsFor } from '../questions.mjs';
import { html, raw, jsonLd, safeUrl, usd, day } from './html.mjs';
import { REFUND_DAYS } from './fulfill.mjs';
import { LIMITS } from './check.mjs';

export const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' ');
const cap = (s) => s[0].toUpperCase() + s.slice(1);
const P = Object.fromEntries(Object.entries(PRICES).map(([k, v]) => [k, usd(v.cents)]));

const mark = raw('<svg class="mark" viewBox="0 0 26 26" width="26" height="26" aria-hidden="true"><g fill="#cfd8d3"><rect width="7" height="7" rx="1.6"/><rect x="9.5" width="7" height="7" rx="1.6"/><rect y="9.5" width="7" height="7" rx="1.6"/><rect x="19" y="9.5" width="7" height="7" rx="1.6"/><rect x="9.5" y="19" width="7" height="7" rx="1.6"/><rect x="19" y="19" width="7" height="7" rx="1.6"/></g><g fill="#0a6b52"><rect x="19" width="7" height="7" rx="1.6"/><rect x="9.5" y="9.5" width="7" height="7" rx="1.6"/><rect y="19" width="7" height="7" rx="1.6"/></g></svg>');

/** page: {title, description, path, body, index, ld, refresh}. Las privadas llevan noindex. */
export function layout(ctx, { title, description, path, body, index = false, ld, refresh, cssHref, script, sceneHref, cls }) {
  const { brand, baseUrl } = ctx.config;
  const link = (href, text) => html`<li><a href="${href}"${path === href ? raw(' aria-current="page"') : ''}>${text}</a></li>`;
  return html`<!doctype html>
<html lang="en-US"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}${path === '/' ? '' : ` | ${brand.name}`}</title>
${description && html`<meta name="description" content="${description}">`}
${index ? html`<link rel="canonical" href="${baseUrl}${path === '/' ? '/' : path}"><meta property="og:title" content="${title}"><meta property="og:type" content="website"><meta property="og:url" content="${baseUrl}${path}">${description && html`<meta property="og:description" content="${description}">`}` : html`<meta name="robots" content="noindex, nofollow">`}
${refresh && html`<meta http-equiv="refresh" content="${refresh}">`}
<link rel="icon" href="/assets/icon.svg" type="image/svg+xml"><link rel="preload" href="/assets/font.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="${cssHref}">${script && html`<script src="${sceneHref}" defer></script>`}${ld && jsonLd(ld)}</head>
<body class="${cls}"><a class="skip" href="#main">Skip to content</a>
<header class="site"><div class="wrap"><a class="brand" href="/">${mark}<span>${brand.name}</span></a>
<nav aria-label="Main"><ul>${link('/pricing', 'Pricing')}${link('/cities', 'City results')}${link('/agencies', 'Agencies')}</ul></nav><a class="btn small" href="/check">Check it free</a></div></header>
<main id="main">${body}</main>
<footer class="site"><div class="wrap"><p><strong>${brand.name}</strong>${brand.postalAddress && html`<br>${brand.postalAddress}`}${brand.supportEmail && html`<br><a href="mailto:${brand.supportEmail}">${brand.supportEmail}</a>`}</p>
<ul>${link('/pricing', 'Pricing')}${link('/cities', 'City results')}${link('/agencies', 'Agencies')}${link('/privacy', 'Privacy')}${link('/terms', 'Terms')}${link('/removal', 'Remove my business')}</ul>
<p class="fine">Not affiliated with OpenAI or Google. ChatGPT and Gemini are their trademarks.</p></div></footer></body></html>`;
}

export const message = (title, text, more) => html`<div class="wrap narrow page"><h1>${title}</h1><p class="lead">${text}</p>${more}</div>`;

// ---------- Portada ----------

// Clínicas inventadas. El dibujo sale de una semilla fija y las cifras se cuentan sobre el dibujo.
const EXAMPLE = [
  { id: 'a', name: 'Marrow Lane Implants', gpt: 0.11, gem: 0.07 },
  { id: 'b', name: 'Tidewhistle Dental', gpt: 0.74, gem: 0.66 },
  { id: 'c', name: 'Pelican & Finch Dentistry', gpt: 0.36, gem: 0.52 },
];
const LEAN = { a: [1, 0.4, 0, 1.6, 0, 3.4, 0.5, 0, 0, 3], b: [1.2, 1.1, 0.8, 0.6, 1.2, 1.1, 1.1, 0.7, 1, 1.2], c: [1, 1.2, 1.6, 0.2, 1.5, 0.8, 0.9, 1.7, 0.3, 1] };
const SHORT = ['Best implant dentist', 'Which clinics to call', 'All-on-4', 'Affordable implants', 'Full mouth experience', 'Good reviews', 'Lost a front tooth', 'Same-day implants', 'Bone loss', 'Compare the best'];
const exampleGrid = (() => {
  let x = 20261228;
  const rnd = () => { x = (x * 1664525 + 1013904223) % 4294967296; return x / 4294967296; };
  const count = { a: 0, b: 0, c: 0 };
  const rows = SHORT.map((q, i) => ({ q, cells: Array.from({ length: 20 }, (_, r) => EXAMPLE.filter((e) => rnd() < (r < 10 ? e.gpt : e.gem) * LEAN[e.id][i] && ++count[e.id]).map((e) => e.id).join(' ')) }));
  return { rows, count };
})();

const EJEMPLO = 'Example with invented clinics';

/** El viaje en 3D (escenas/visibilidad.js). Sin JavaScript o sin WebGL queda la imagen fija y se lee igual. */
function journey(ctx) {
  const { count } = exampleGrid, m = ctx.config.market.cities[0] || { city: 'Tampa', state: 'FL' };
  const pin = (id) => { const e = EXAMPLE.find((x) => x.id === id); return html`<div class="pin ${id === 'a' && 'you'}" data-rotulo="${id}" data-n="${count[id]}"><b>${e.name}</b><span>${count[id]} of 200</span></div>`; };
  return html`<section class="viaje" data-viaje>
<div class="fijo" aria-hidden="true"><picture><source media="(max-aspect-ratio: 19/20)" srcset="/assets/citym.webp"><img src="/assets/city.webp" alt="" width="1600" height="1000" fetchpriority="high"></picture><canvas></canvas>
<div class="rotulos"><div class="bocadillo" data-rotulo="pregunta">Who is the best dental implant dentist in ${m.city}, ${m.state}?</div>${pin('b')}${pin('c')}${pin('a')}
<div class="nota" data-rotulo="arreglo"><b>Fix 1 of 6</b>Your implant page never says which city you are in.</div></div></div>
<div class="cap primero" data-capitulo><div class="txt"><h1>Does ChatGPT send patients to you?</h1><p class="lead">We collect 200 answers from ChatGPT and Gemini and count how often they name your clinic.</p>
<form class="empezar" action="/check" method="get"><label class="vh" for="h-name">Clinic name</label><input id="h-name" name="name" type="text" required maxlength="120" placeholder="Your clinic’s name" autocomplete="organization"><button class="btn">Check it free</button></form><p class="fine">No card. We email you the result.</p></div></div>
<div class="cap" data-capitulo><div class="txt"><h2>A patient asks</h2><p>Not “dentist near me”. A whole question, typed to an assistant that answers with a few names.</p></div></div>
<div class="cap" data-capitulo><div class="txt"><h2>It names a few clinics</h2><p>We ask 10 questions, 10 times each, in both assistants. Every chip is one answer that named the clinic below it.</p><p class="fine">${EJEMPLO}.</p></div></div>
<div class="cap" data-capitulo><div class="txt"><h2>You were named ${count.a} times</h2><p>${EXAMPLE[1].name} came up ${count.b} times out of 200. Most patients who ask never hear your name.</p></div></div>
<div class="cap" data-capitulo><div class="txt"><h2>Then we read your website</h2><p>The report lists what is unclear or missing, and gives you the exact text to add.</p><p class="actions"><a class="btn" href="/check">Check it free</a></p></div></div>
</section>`;
}

function answers() {
  const { rows, count } = exampleGrid;
  const cells = (list) => list.map((c) => raw(`<i${c ? ` class="${c}"` : ''}></i>`));
  return html`<section class="answers"><div class="wrap"><div class="head"><h2>Every answer, counted</h2><p>One screenshot proves nothing, because the answers change each time. Pick a clinic to see the 200 answers.</p></div>
<div class="board"><fieldset><legend class="vh">${EJEMPLO}. Pick one to see the answers that name it.</legend>
${EXAMPLE.map((e, i) => html`<input type="radio" name="clinic" id="x${e.id}" class="r${e.id}"${i === 0 && raw(' checked')}><label for="x${e.id}"><b>${e.name}</b><span><strong>${count[e.id] / 2}%</strong> ${count[e.id]} of 200</span></label>`)}
<div class="sheet" aria-hidden="true"><div class="row head"><span></span><span>ChatGPT</span><span>Gemini</span></div>
${rows.map((r) => html`<div class="row"><span>${r.q}</span><span class="cells">${cells(r.cells.slice(0, 10))}</span><span class="cells">${cells(r.cells.slice(10))}</span></div>`)}</div></fieldset></div>
<p class="fine">${EJEMPLO}. A filled square is an answer that names the clinic.</p></div></section>`;
}

export function home(ctx) {
  const m = ctx.config.market;
  const questions = questionsFor({ vertical: m.vertical, ...(m.cities[0] || { city: 'Tampa', state: 'FL' }) });
  return {
    path: '/', index: true, script: true, cls: 'portada', title: `${ctx.config.brand.name}: does ChatGPT name your business?`,
    description: `We ask ChatGPT and Gemini what your customers would ask, 200 times, and show how often they name your business, who they name instead and what to fix.`,
    ld: { '@context': 'https://schema.org', '@type': 'Organization', name: ctx.config.brand.name, url: `${ctx.config.baseUrl}/`, ...(ctx.config.brand.supportEmail ? { email: ctx.config.brand.supportEmail } : {}) },
    body: html`${journey(ctx)}${answers()}
<section class="asked"><div class="wrap"><h2>What we ask</h2><ol>${questions.map((q) => html`<li>${q}</li>`)}</ol></div></section>
<section class="get"><div class="wrap"><div class="head"><h2>One page you can act on</h2><p>Read it online, print it, or forward it to whoever runs your website.</p></div>
<div class="tres"><article><div class="cifra">${exampleGrid.count.a}<span>/200</span></div><h3>How often you are named</h3><p>By assistant and by question, with the margin of error.</p></article>
<article><ul class="barras" aria-hidden="true">${[...EXAMPLE].sort((x, y) => exampleGrid.count[y.id] - exampleGrid.count[x.id]).map((e) => html`<li${e.id === 'a' && raw(' class="me"')}><svg width="100%" height="30"><rect class="t" width="100%" height="30" rx="6"/><rect width="${exampleGrid.count[e.id] / 2}%" height="30" rx="6"/></svg><span>${e.name}</span></li>`)}</ul><h3>Who is named instead</h3><p>With quotes, so you can read what was said about them.</p></article>
<article><blockquote class="copiar">Marrow Lane Implants places dental implants in Tampa, FL. Our office is on Marrow Lane.</blockquote><h3>What to add to your site</h3><p>Each fix comes with the evidence and the text, ready to paste.</p></article></div>
<p class="fine">${EJEMPLO}.</p></div></section>
<section class="honest"><div class="wrap"><p class="frase">Nobody can sell you a place in ChatGPT’s answers.</p><p>We don’t promise that you will appear, or by when. We measure, show you what to fix, and can measure again. If the difference is small enough to be chance, the report says so.</p></div></section>
${plansSection()}
<section class="cierre"><div class="wrap"><h2>See where you stand</h2><form class="empezar" action="/check" method="get"><label class="vh" for="c-name">Clinic name</label><input id="c-name" name="name" type="text" required maxlength="120" placeholder="Your clinic’s name" autocomplete="organization"><button class="btn">Check it free</button></form><p class="fine">The free check uses fewer answers and shows at most one finding from your website.</p></div></section>`,
  };
}

const plansSection = () => html`<section class="precios"><div class="wrap"><h2>Pay once, or keep measuring</h2><div class="planes">
<article class="uno"><h3>Report</h3><p class="price">${P.report} <span>once</span></p><p>200 answers, who is named instead of you, and every fix written out.</p><a class="btn" href="/pricing?plan=report">Get the report</a></article>
<article class="dos"><h3>Monthly plan</h3><p class="price">${P.monthly} <span>a month</span></p><p>A new measurement each month. Once you approve it, we publish your questions-and-answers page on WordPress.</p><p class="fine">Bought the report first? Its ${P.report} comes off your first month.</p><a class="btn quiet" href="/pricing?plan=monthly">Start the plan</a></article></div>
<p class="agencia"><b>Agency?</b> Put your name on a client’s report for ${P.whitelabel}. <a href="/agencies">Order for a client</a></p>
<p class="fine">Any charge can be refunded within ${REFUND_DAYS} days from your account page.</p></div></section>`;

// ---------- Formularios ----------

const field = (name, label, { v, errors = {}, type = 'text', hint, auto, max = 120, required = true, list, placeholder, wide }) => html`<div class="field${wide && ' wide'}"><label for="f-${name}">${label}${!required && html` <span class="opt">optional</span>`}</label>${hint && html`<p class="hint" id="h-${name}">${hint}</p>`}
<input id="f-${name}" name="${name}" type="${type}" value="${v?.[name]}" maxlength="${max}"${required && raw(' required')}${auto && html` autocomplete="${auto}"`}${list && html` list="${list}"`}${placeholder && html` placeholder="${placeholder}"`}${(hint || errors[name]) && html` aria-describedby="${[hint && `h-${name}`, errors[name] && `e-${name}`].filter(Boolean).join(' ')}"`}${errors[name] && raw(' aria-invalid="true"')}>${errors[name] && html`<p class="err" id="e-${name}">${errors[name]}</p>`}</div>`;
const stateField = ({ v, errors = {} }) => html`<div class="field"><label for="f-state">State</label><select id="f-state" name="state" required autocomplete="address-level1"${errors.state && raw(' aria-invalid="true" aria-describedby="e-state"')}><option value="">Choose</option>${STATES.map((s) => html`<option${v?.state === s && raw(' selected')}>${s}</option>`)}</select>${errors.state && html`<p class="err" id="e-state">${errors.state}</p>`}</div>`;
const businessFields = (o) => html`${field('name', o.nameLabel || 'Business name', { ...o, auto: 'organization', hint: 'As it appears on Google Maps', wide: true })}
${field('city', 'City', { ...o, auto: 'address-level2', max: 80 })}${stateField(o)}
${field('website', 'Website', { ...o, auto: 'url', max: 300, placeholder: 'example.com', wide: true })}
${field('vertical', o.verticalLabel || 'What do customers look for?', { ...o, max: 60, hint: 'The service we will ask about, such as “dental implants”', wide: true })}`;
/** La trampa: una persona no la ve y un lector de pantalla la salta. */
const hidden = (o) => html`<input type="hidden" name="csrf" value="${o.csrf}"><div class="trap" aria-hidden="true"><label>Leave this empty <input name="company_fax" tabindex="-1" autocomplete="off"></label></div>`;
const problem = (o) => (o.notice || Object.keys(o.errors || {}).length > 0) && html`<p class="alert" role="alert">${o.notice || 'Some details need another look. They are marked below.'}</p>`;

export function checkPage(ctx, o) {
  return {
    path: '/check', index: true, title: 'Free check: do ChatGPT and Gemini name your business?',
    description: 'Tell us your business, city and website. We send you the share of AI answers that name it. Free, no card.',
    body: html`<div class="wrap formpage"><div><h1>See if AI answers name your business</h1>
<p class="lead">Free, no card. We look at the answers ChatGPT and Gemini give for your service and city, and email you the share that names you and who else appears. If we can't find your business or collect enough answers, the page you see next says so.</p>
<ul class="ticks"><li>We find your business on Google Maps, so use the name you have there.</li><li>If we haven't measured your city yet, we run a small measurement first. It isn't instant.</li><li>It shows at most one finding from your website. The full report has the rest, with the fixes.</li></ul></div>
<form method="post" action="/check" class="card">${problem(o)}${hidden(o)}<div class="fields">${businessFields(o)}
${field('email', 'Your email', { ...o, type: 'email', auto: 'email', max: 200, hint: 'We send the result here', wide: true })}
<div class="field wide"><label class="box"><input type="checkbox" name="consent" value="yes" required${o.v?.consent && raw(' checked')}> <span>Email me this result. You may reply to me about it. I can unsubscribe at any time.</span></label>${o.errors?.consent && html`<p class="err">${o.errors.consent}</p>`}</div></div>
<button class="btn">Run the free check</button><p class="fine">See how we handle your data in <a href="/privacy">Privacy</a>.</p></form></div>`,
  };
}

export function checkStatus(ctx, c, token) {
  const place = `${c.city}, ${c.state}`;
  const wait = (h, p) => ({ path: `/check/${token}`, title: h, refresh: 30, body: message(h, p, html`<p>This page updates by itself. You can also close it and come back to this address. We email you when there is a result. If we can't find your business or collect enough answers, we don't email you: this page says so.</p>`) });
  if (c.status === 'ready') return { path: `/check/${token}`, title: 'Your result is ready', body: message('Your result is ready', `${c.name}, ${place}.`, html`<p class="actions"><a class="btn" href="/r/${c.reportToken}">See the result</a></p><p>We emailed you this link too.</p>`) };
  if (c.status === 'not_found') return { path: `/check/${token}`, title: 'We could not find that business', body: message('We could not find that business', `Google Maps shows no match for “${c.name}” in ${place} with that website.`, html`<p>Check the name and city exactly as they appear on your Google listing, then try again.</p><p class="actions"><a class="btn" href="/check">Try again</a></p>`) };
  if (c.status === 'failed') return { path: `/check/${token}`, title: 'This check did not finish', body: message('This check did not finish', 'We could not collect enough answers to give you a fair figure, so we are not giving you one.', html`<p class="actions"><a class="btn" href="/check">Try again</a></p>`) };
  if (c.status === 'waiting') return { ...wait('Your check is in line', `We have used up today's free measurements. ${c.name} will be measured after they reset, which happens once a day.`), refresh: 600 };
  return wait('We are asking', `Collecting ChatGPT and Gemini answers about ${c.vertical} in ${place}.`);
}

/** o: {kind, v, errors, notice, csrf, report, business}. */
export function pricingPage(ctx, o) {
  const plan = o.v?.kind === 'monthly' ? 'monthly' : 'report';
  const option = (id, title, price, per, points) => html`<div class="plan"><input type="radio" name="kind" value="${id}" id="p-${id}"${plan === id && raw(' checked')}><label for="p-${id}"><strong>${title}</strong><span class="price">${price} <span>${per}</span></span><ul>${points.map((x) => html`<li>${x}</li>`)}</ul></label></div>`;
  return {
    path: '/pricing', index: true, title: 'Pricing', description: `The full report is ${P.report} once. The monthly plan is ${P.monthly} and measures again each month. Refunds within ${REFUND_DAYS} days.`,
    ld: { '@context': 'https://schema.org', '@type': 'Service', name: 'AI Visibility Report', areaServed: 'US', provider: { '@type': 'Organization', name: ctx.config.brand.name }, offers: ['report', 'monthly', 'whitelabel'].map((k) => ({ '@type': 'Offer', name: PRICES[k].name, price: (PRICES[k].cents / 100).toFixed(2), priceCurrency: 'USD' })) },
    body: html`<div class="wrap page"><h1>Pay once for the answer, or monthly to keep at it</h1><form method="post" action="/checkout">${problem(o)}${hidden(o)}
<fieldset class="choose"><legend class="vh">Choose a plan</legend>
${option('report', 'Report', P.report, 'once', ['200 answers from ChatGPT and Gemini', 'Who is named instead of you, with quotes', 'A review of your website', 'Each fix written out, ready to copy'])}
${option('monthly', 'Monthly plan', P.monthly, 'a month', ['Everything in the report, measured again every month', 'We publish your questions-and-answers page on WordPress once you approve it', 'The other fixes written out with the steps to add them', 'What changed, and whether it is more than chance', 'Which fixes are new, still pending or done', 'Cancel from your account page'])}</fieldset>
<div class="order"><div><h2>Which business?</h2><p>You pay on Stripe's page, and the report goes to the email you use there. We collect 200 answers and read your website before we write it, so it isn't instant. If we can't finish it, we refund you without you asking.</p>
<p>Already bought the report? Start the plan from your account page, linked in your report email, and the ${P.report} comes off the first month.</p></div>
<div class="card">${o.business ? html`<input type="hidden" name="report" value="${o.report}"><p class="chosen"><strong>${o.business.name}</strong><br>${o.business.city}, ${o.business.state}</p><p><a href="/pricing">Use another business</a></p>` : html`<div class="fields">${businessFields(o)}</div>`}
<button class="btn">Continue to payment</button><p class="fine">Any charge can be refunded within ${REFUND_DAYS} days. <a href="/terms">Terms</a></p></div></div></form></div>`,
  };
}

export function agenciesPage(ctx, o) {
  return {
    path: '/agencies', index: true, title: 'White-label AI visibility reports for agencies', description: `Show a client how often ChatGPT and Gemini name them. ${P.whitelabel} per report, with your agency's name on it.`,
    body: html`<div class="wrap formpage"><div><h1>Your agency's name on the report</h1><p class="lead">${P.whitelabel} per client report. Same 200 answers and same website review as the ${P.report} report, without our name.</p>
<ul class="ticks"><li>The report arrives by email as a link you can forward or print to PDF.</li><li>Each fix is written out, so your team can add it and bill for it.</li><li>No subscription and no minimum. Order one when you need one.</li><li>We don't contact your client about the order.</li></ul></div>
<form method="post" action="/checkout" class="card">${problem(o)}${hidden(o)}<input type="hidden" name="kind" value="whitelabel"><div class="fields">
${field('brand', 'Your agency’s name', { ...o, max: 80, hint: 'Printed at the top of the report', wide: true })}
${businessFields({ ...o, nameLabel: 'Client’s business name', verticalLabel: 'What do their customers look for?' })}</div>
<button class="btn">Continue to payment</button><p class="fine">Any charge can be refunded within ${REFUND_DAYS} days. <a href="/terms">Terms</a></p></form></div>`,
  };
}

// ---------- Ciudades ----------

export const citiesPage = (ctx, cities) => ({
  path: '/cities', index: cities.length > 0, title: 'Who AI answers name, city by city', description: 'The businesses ChatGPT and Gemini name most often, by city and service, with the number of answers behind each figure.',
  body: html`<div class="wrap page"><h1>Who AI answers name, city by city</h1>${cities.length ? html`<p class="lead">Businesses can't pay to be listed or to move up.</p><ul class="cities">${cities.map((c) => html`<li><a href="/cities/${c.slug}"><strong>${cap(c.vertical)} in ${c.city}, ${c.state}</strong><span>${c.answers} answers, ${day(c.measuredAt)}</span></a></li>`)}</ul>`
    : html`<p class="lead">We haven't published a city yet. You can check your own business in the meantime.</p><p class="actions"><a class="btn" href="/check">Check my business free</a></p>`}</div>`,
});

export function cityPage(ctx, d) {
  const url = `${ctx.config.baseUrl}/cities/${d.slug}`, title = `${cap(d.vertical)} in ${d.city}, ${d.state}: who AI answers name`;
  return {
    path: `/cities/${d.slug}`, index: true, title, description: `We asked ${d.engines.map((e) => e.name).join(' and ')} about ${d.vertical} in ${d.city} and collected ${d.answers} answers. These are the businesses they named most.`,
    ld: [{ '@context': 'https://schema.org', '@type': 'ItemList', name: title, url, numberOfItems: d.businesses.length, itemListElement: d.businesses.map((b, i) => ({ '@type': 'ListItem', position: i + 1, name: b.name, ...(safeUrl(b.website) ? { url: safeUrl(b.website) } : {}) })) },
      { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'City results', item: `${ctx.config.baseUrl}/cities` }, { '@type': 'ListItem', position: 2, name: title, item: url }] }],
    body: html`<article class="wrap page"><p class="crumb"><a href="/cities">City results</a></p><h1>${title}</h1><p class="lead">Share of answers that named each business, out of ${d.answers} we collected. Measured ${day(d.measuredAt)}.</p>
<table class="bars city"><caption class="vh">Businesses named most often</caption><thead class="vh"><tr><th scope="col">Business</th><th scope="col">Share</th><th scope="col">Answers</th></tr></thead><tbody>${d.businesses.map((b) => html`<tr><th scope="row">${safeUrl(b.website) ? html`<a href="${safeUrl(b.website)}" rel="nofollow noopener">${b.name}</a>` : b.name}${b.rating && html`<small>${b.rating} on Google, ${Number(b.reviews || 0).toLocaleString('en-US')} reviews</small>`}</th><td><svg aria-hidden="true" width="100%" height="16"><rect width="100%" height="16" rx="3" class="t"/><rect width="${b.percent}%" height="16" rx="3"/></svg></td><td class="n">${b.percent}%<small>${b.mentioned} of ${b.total}</small></td></tr>`)}</tbody></table>
<section class="card cta"><h2>Your business isn't on this page?</h2><p>The free check shows how often these answers name you.</p><p class="actions"><a class="btn" href="/check?city=${encodeURIComponent(d.city)}&amp;state=${encodeURIComponent(d.state)}&amp;vertical=${encodeURIComponent(d.vertical)}">Check my business free</a></p></section>
<h2>How we measured</h2><p>${d.method} When we couldn't tell if an answer meant a business, we left that answer out of its percentage, so totals can differ.</p><p>${d.limits}</p><h3>Questions</h3><ol class="questions">${d.questions.map((q) => html`<li>${q}</li>`)}</ol>
<p class="fine">Is this your business and you would rather not be here? <a href="/removal">Ask us to remove it</a>.</p></article>`,
  };
}

// ---------- Baja, retirada, legales ----------

export const unsubscribePage = (o) => ({ path: '/u', title: 'Unsubscribe', body: message('Stop our emails?', html`We will never email <strong>${o.masked}</strong> again about our services.`, html`<form method="post"><button class="btn">Unsubscribe</button></form>`) });
export const unsubscribedPage = () => ({ path: '/u', title: 'You are unsubscribed', body: message('You are unsubscribed', 'It took effect right away. You do not need to do anything else.') });

export const removalPage = (ctx, o) => ({
  path: '/removal', index: true, title: 'Remove my business', description: 'Ask us to take your business off our city pages and never contact it again.',
  body: html`<div class="wrap formpage"><div><h1>Remove my business</h1><p class="lead">We take it off our city pages and never email anyone at that domain again. It's free and needs no reason.</p>
<p>To know the request is yours, we send a link to an email address at the same domain as the website. An address at gmail.com or similar won't work here.${ctx.config.brand.supportEmail && html` If you don't have one, write to <a href="mailto:${ctx.config.brand.supportEmail}">${ctx.config.brand.supportEmail}</a>.`}</p></div>
<form method="post" action="/removal" class="card">${problem(o)}${hidden(o)}<div class="fields">${field('website', 'Website of the business', { ...o, auto: 'url', max: 300, placeholder: 'example.com', wide: true })}${field('email', 'Email at that domain', { ...o, type: 'email', auto: 'email', max: 200, wide: true })}</div><button class="btn">Send me the link</button></form></div>`,
});
export const removalConfirm = (domain) => ({ path: '/removal', title: 'Confirm removal', body: message(`Remove ${domain}?`, 'It will no longer appear on our city pages, and we will not email anyone at that domain about our services. This is permanent.', html`<form method="post"><button class="btn">Remove it</button></form>`) });

export function privacyPage(ctx) {
  const { brand } = ctx.config, write = brand.supportEmail ? html`<a href="mailto:${brand.supportEmail}">${brand.supportEmail}</a>` : 'the address below';
  return {
    path: '/privacy', index: true, title: 'Privacy', description: 'What we collect, why, who handles it and how to have it deleted.',
    body: html`<div class="wrap narrow page prose"><h1>Privacy</h1><p class="lead">We keep what we need to do the work, we don't sell it, and this site uses no cookies, ads or trackers.</p>
<h2>If you ask for a free check</h2><p>We keep your email, the business details you typed and the time you agreed to be emailed. We use them to send the result and to answer you. We delete them after ${LIMITS.keepDays} days unless you become a customer.</p>
<h2>If you buy</h2><p>Stripe takes the payment. We never see your card number. We receive your name, email and what you paid, and we keep them with your reports while you are a customer and as long as tax rules require.</p>
<p>If you connect your website, we store the username and application password you give us, encrypted, and use them only to publish fixes you approved. You can revoke that password in WordPress at any time.</p>
<h2>If we emailed you first</h2><p>We write to some businesses about their own results. We take the business details from public listings and the contact address from the business's website or from a business data supplier. Each email has an unsubscribe link that works at once and for good.</p>
<h2>Business information</h2><p>City pages show public business details such as name, website and Google rating, next to how often AI answers named the business. <a href="/removal">You can have yours removed</a>.</p>
<h2>Who else handles it</h2><p>Stripe for payments, our hosting and email providers, treg for data lookups and for asking the AI assistants, and Anthropic for help reading and writing messages. We send each one only what its job needs. The questions we put to ChatGPT and Gemini never include your name or email.</p>
<h2>Technical data</h2><p>We hold your IP address in memory for a short time to stop abuse. We don't store it in our database.</p>
<h2>Your choices</h2><p>Write to ${write} to see, correct or delete what we hold about you. We may keep payment records, and we keep a note of unsubscribed addresses so that we don't write again.</p>
<p>${brand.name}${brand.postalAddress && html`, ${brand.postalAddress}`}. Our service is for businesses in the United States.</p></div>`,
  };
}

export function termsPage(ctx) {
  const { brand } = ctx.config;
  return {
    path: '/terms', index: true, title: 'Terms', description: 'What you buy, what we do not promise, refunds and cancellation, in plain language.',
    body: html`<div class="wrap narrow page prose"><h1>Terms</h1><p class="lead">These terms apply between you and ${brand.name} when you use this site or buy from us.</p>
<h2>What you get</h2><p><strong>Report, ${P.report} once.</strong> We ask ChatGPT and Gemini 10 questions, 10 times each, and report how often your business is named, who else is named and what we found on your website. If some answers fail, the report shows the number we did collect.</p>
<p><strong>Monthly plan, ${P.monthly} a month.</strong> A new measurement and report for each paid month. We check your website again and mark which fixes are new, still pending or done. Some months there is nothing new to fix. If you move up from a report less than 30 days old, your first month uses that measurement. We publish the questions-and-answers page on your WordPress site once you approve it. The other fixes need access we don't take, such as your Google listing, so you get them written out with the steps. If your site doesn't use WordPress, or its settings block us, you get that page written out too.</p>
<p><strong>White-label report, ${P.whitelabel} each.</strong> The same report about a business you name, with your agency's name on it. You may give it to that client and charge for it.</p>
<h2>What we don't promise</h2><p>We don't control ChatGPT, Gemini or any other assistant. We don't promise that you will be named, that your share will rise, or that you will get more customers. A report describes the answers we collected on the dates it shows.</p>
<h2>Refunds</h2><p>You can have any charge refunded in full within ${REFUND_DAYS} days of paying it. Use the button on your account page or write to us. Refunding a monthly charge ends the plan. If your report's price was taken off the plan, refund the plan first and then the report. If we can't deliver what you paid for, we refund it without you asking.</p>
<h2>Renewal and cancellation</h2><p>The monthly plan renews every month at the same price until you cancel. You can cancel on your account page. You keep the plan until the end of the month you paid for. If your last payment failed, the plan ends right away and we cancel the unpaid invoice.</p>
<h2>Your website</h2><p>If you connect it, you confirm that you may do so. We publish only what you approve. You are responsible for checking that the text is true and meets the rules of your profession.</p>
<h2>Automated service</h2><p>Software does the measuring, the writing and most of our email. It can make mistakes. Tell us and we will correct them or refund you.</p>
<h2>Who can buy</h2><p>Businesses in the United States. Don't use the service to harass anyone or to order reports with false details.</p>
<h2>Our responsibility</h2><p>As far as the law allows, the most we owe you for any claim is what you paid us in the 12 months before it.</p>
<h2>Changes</h2><p>If we change these terms, we post the new version here. A change never applies to something you have already paid for.</p>
<p>${brand.name}${brand.postalAddress && html`, ${brand.postalAddress}`}${brand.supportEmail && html`, <a href="mailto:${brand.supportEmail}">${brand.supportEmail}</a>`}</p></div>`,
  };
}
