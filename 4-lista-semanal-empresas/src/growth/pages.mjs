// HTML del sitio. Solo la portada carga un script, el que dibuja la ciudad; sin él se ve una imagen fija y todo funciona igual.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { esc } from '../core/util.mjs';
import { CSS } from './style.mjs';
import { copyFor } from './copy.mjs';
import { example } from './example.mjs';
import { aggregate, brand, longDate, plural, publicRows, round, safeHref, siteUrl, weekLabel, weekStart } from './shared.mjs';

const LOGO = '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="currentColor" d="M2 3h8v7H2zM13 3h17v7H13zM2 22h8v7H2zM13 22h17v7H13z"/><path class="hi" d="M2 12.5h28v7H2z"/></svg>';
const asset = (name) => `/${name}?v=${createHash('sha256').update(readFileSync(new URL(`../web/public/${name}`, import.meta.url))).digest('hex').slice(0, 10)}`;
const SCENE = asset('scene.js'), CITY = asset('city.webp'), CITYM = asset('citym.webp');

export const ogContact = (env) => env.CONTACT_EMAIL || String(env.MAIL_FROM ?? '').match(/[^\s<>]+@[^\s<>]+/)?.[0] || null;
const operator = (ctx) => ctx.env.OPERATOR_NAME || brand(ctx);
const contactLink = (ctx) => { const c = ogContact(ctx.env); return c ? `<a href="mailto:${esc(c)}">${esc(c)}</a>` : 'the address our emails come from'; };
const money = (n) => `$${n}`;

export function layout(ctx, { title, description = '', path = null, body, scene = false, noindex = false, jsonLd = null }) {
  const canonical = path && !noindex ? `${siteUrl(ctx)}${path}` : null;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ''}
${noindex ? '<meta name="robots" content="noindex, nofollow">' : ''}
${canonical ? `<link rel="canonical" href="${esc(canonical)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:url" content="${esc(canonical)}"><meta property="og:type" content="website">` : ''}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/schibsted.woff2" as="font" type="font/woff2" crossorigin>
<style>${CSS}</style>
${scene ? `<script src="${SCENE}" defer></script>` : ''}
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : ''}
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="top${scene ? ' over' : ''}"><a class="brand" href="/">${LOGO}${esc(brand(ctx))}</a><a class="opt" href="/#example">Example</a><a class="opt" href="/#price">Pricing</a><a class="btn small" href="/#lists">Pick a list</a></header>
<main id="main">${body}</main>
<footer class="foot band"><nav aria-label="Footer"><a href="/#lists">All lists</a><a href="/#price">Pricing</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/remove">Remove my company</a></nav>
<p>Run by ${esc(operator(ctx))}. ${ctx.env.POSTAL_ADDRESS ? `${esc(ctx.env.POSTAL_ADDRESS)}. ` : ''}Contact: ${contactLink(ctx)}.</p></footer>
</body>
</html>`;
}

const upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const withArticle = (s) => `${/^[aeiou]/i.test(s) ? 'an' : 'a'} ${s}`;
const day = (v) => { const d = new Date(v); return v && !Number.isNaN(+d) ? longDate(d) : null; };
const jobLink = (s) => { const u = safeHref(s.url); return u ? `<a href="${esc(u)}" rel="noopener noreferrer nofollow ugc">${esc(s.role)}</a>` : esc(s.role); };
const place = (s) => [s.location || (s.remote ? 'Remote' : ''), day(s.publishedAt) ? `posted ${day(s.publishedAt)}` : ''].filter(Boolean).map(esc).join(', ');

function signalRow(s, { full = false } = {}) {
  const site = safeHref(s.site ? (/^https?:/i.test(s.site) ? s.site : `https://${s.site}`) : '');
  return `<li class="row"><div><h3>${esc(s.company)}</h3><p class="job">${jobLink(s)}</p><p class="small">${place(s)}</p>${full && site ? `<p class="small"><a href="${esc(site)}" rel="noopener noreferrer nofollow">${esc(new URL(site).hostname)}</a></p>` : ''}${full ? `<p class="small">Score <span class="score">${esc(s.score)}</span> of 100</p>` : ''}</div>
<dl><div class="why"><dt>Why it's on the list</dt><dd>${esc(s.why)}</dd></div>${full && s.reasons?.length ? `<div><dt>What the posting shows</dt><dd>${esc(upper(s.reasons.join('; ')))}</dd></div>` : ''}<div><dt>An opening line to adapt</dt><dd>${esc(s.angle)}</dd></div><div><dt>Who to look for</dt><dd>${esc(s.lookFor)}</dd></div>${s.tools?.length ? `<div><dt>Tools named</dt><dd class="tools">${s.tools.map((t) => `<span>${esc(t)}</span>`).join('')}</dd></div>` : ''}</dl></li>`;
}

function bars(caption, rows, max) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.n));
  return `<table class="bars"><caption>${esc(caption)}</caption><tbody>${rows.map((r) => `<tr${r.now ? ' class="now"' : ''}><th scope="row">${esc(r.name)}</th><td><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect width="${Math.max(0.6, (r.n / top) * 100).toFixed(1)}" height="10" fill="currentColor"/></svg></td><td>${esc(r.n)}</td></tr>`).join('')}</tbody></table>`;
}

const signupForm = (n, source, label) => `<form class="signup" method="post" action="/subscribe" id="sample"><input type="hidden" name="niche" value="${esc(n.id)}"><input type="hidden" name="source" value="${esc(source)}"><div class="field"><label for="email">Work email</label><input id="email" type="email" name="email" autocomplete="email" required maxlength="254"></div><button>${esc(label)}</button><p class="small">We send a link to confirm first. After that, one email a week. Every one has an unsubscribe link.</p></form>`;

// Por qué no se puede comprar, dicho tal cual.
export function blockedReason(n, sale) {
  if (sale.reason === 'volume') return sale.avg > 0
    ? `Not for sale yet. The weekly average is ${round(sale.avg)} companies, and we don't sell this list below ${n.minWeekly} a week.`
    : 'Not for sale yet. We are still measuring how many companies this list finds in a week.';
  if (sale.reason === 'seats') return `All ${n.seats} seats for this list are taken.`;
  if (sale.reason === 'stripe') return 'Payments are not switched on yet, so nobody can buy this list today.';
  return 'This list can\'t be bought right now.';
}

function offerBlock(n, sale, source) {
  const included = [
    `Every company on the weekly list, up to ${n.maxItems}`,
    'The job posting, with a link to it on the company\'s own board',
    'Why it matters, an opening line to adapt and the job title to look for',
    'A web page and a CSV file each week, and every issue since you joined',
  ];
  const not = [
    'No names, emails or phone numbers of people. You know who buys your service; we tell you the title to search for at each company.',
    'No promise that a company wants an agency. A job opening is a reason to ask, and that is all it is.',
    `The list isn't secret. Three companies a week are shown on this page and free subscribers see a few more. The full list goes to ${n.seats} buyers.`,
  ];
  const action = sale.ok
    ? `<form class="buy" method="post" action="/checkout"><input type="hidden" name="niche" value="${esc(n.id)}"><input type="hidden" name="source" value="${esc(source)}"><p class="status">${plural(sale.seatsLeft, 'seat')} of ${n.seats} open</p><label class="check"><input type="checkbox" name="terms" value="yes" required><span>I agree to the <a href="/terms">terms</a>. I'll be charged ${money(n.priceUsd)} today and every month until I cancel.</span></label><button>Subscribe for ${money(n.priceUsd)} a month</button><p class="small">Card payment on Stripe. Cancel anytime from the link in your weekly email.</p></form>`
    : `<div class="buy"><p class="status">${esc(blockedReason(n, sale))}</p><a class="btn" href="#sample">${sale.reason === 'seats' ? 'Join the free email and hear when one opens' : 'Get the free email meanwhile'}</a></div>`;
  return `<section class="band offer" id="price"><div class="split"><div><h2 class="price">${money(n.priceUsd)}</h2><p>a month for one niche, one company. Refund on request within 14 days of your first payment.</p>${action}</div><div class="ledger"><div><h3>What you get</h3><ul>${included.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div><div><h3>What you don't</h3><ul>${not.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div></div></div></section>`;
}

export function nichePage(ctx, { niche: n, issue, history, avg, weeks, sale, source, notice = null }) {
  const c = copyFor(n), path = `/n/${n.id}`;
  const over = weeks >= 4 ? 'over the last four weeks' : `over the ${weeks} weeks measured so far`;
  const measured = avg > 0 && (weeks === 1 ? [plural(round(avg), 'company', 'companies'), 'in the only week measured so far.'] : [`${plural(round(avg), 'company', 'companies')} a week`, `on average ${over}.`]);
  const banner = notice ? `<div class="band note-bar" role="status"><p><strong>${esc(notice.title)}</strong> ${esc(notice.text)}</p></div>` : '';
  const faq = `<section class="band wash"><h2>Before you pay for it</h2><div class="faq">
<div><h3>Where do the companies come from?</h3><p>From the job boards companies run themselves on Greenhouse, Lever and Ashby. We read the public postings for US roles, keep the ones that match this niche and link back to each one. We don't use LinkedIn or Indeed.</p></div>
<div><h3>Why are there no contacts?</h3><p>We don't collect data about people. Each row says which title to look for, usually ${esc(n.lookFor)}, and you can find that person with the tools you already use.</p></div>
<div><h3>How many companies will I get?</h3><p>${avg > 0 ? `${measured.join(' ').replace(/^./, (x) => x.toUpperCase())} Some weeks are lower. If the average falls under ${n.minWeekly}, we stop selling the list to new buyers.` : `We don't know yet, so we don't sell it yet. The list goes on sale once it averages at least ${n.minWeekly} companies a week.`}</p></div>
<div><h3>Can I use it for my clients?</h3><p>Yes. Use the list to win work for your own company or for clients you do prospecting for. You can't resell or republish it.</p></div>
</div></section>`;

  if (!issue) {
    return layout(ctx, {
      title: `${n.name}: weekly list for ${n.buyer}`, description: `A weekly list of US job openings in ${c.noun}, for ${n.buyer}. We are measuring how many companies it finds before we sell it.`, path, noindex: true,
      body: `${banner}<section class="band hero"><div><h1>We're still counting ${esc(c.noun)} openings</h1><p class="lede">This will be a weekly list of companies hiring in the US that just opened ${esc(withArticle(c.noun))} role, for ${esc(n.buyer)}. There is no issue to show you yet, so there is nothing to buy yet either.</p><p><a href="/#example">See what a list looks like</a></p></div>
<div class="join"><h2>Get the first issue free</h2><p>Leave your email and you'll get up to 10 companies from the first issue, free.</p>${signupForm(n, source, 'Join the waitlist')}</div></section>${faq}`,
    });
  }

  const a = aggregate(issue), rows = publicRows(issue), [hero, ...more] = rows, t = a.tools[0];
  const finding = t && t.n > 1 ? `${t.name} came up in ${t.n} of ${a.rows} postings` : `${plural(a.companies, 'company', 'companies')}, from ${a.boards ? `${a.boards.toLocaleString('en-US')} job boards` : 'public job boards'}`;
  const facts = [
    a.several ? `${a.several} of the ${a.rows} companies have more than one related role open. One opening can be a replacement; several look more like a team being built.` : null,
    a.remote ? `${a.remote} of the ${a.rows} roles are remote.` : null,
    a.boards ? `We read ${a.boards.toLocaleString('en-US')} public job boards to make this issue.` : null,
  ].filter(Boolean);
  const h1 = `${a.companies === 1 ? '1 company' : `${a.companies} companies`} opened ${withArticle(c.noun)} role`;
  const url = `${siteUrl(ctx)}${path}`;
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'Service', name: `${n.name} weekly list`, serviceType: 'Business data subscription', url,
    description: `Weekly list of companies hiring in the US, each with a new ${c.noun} opening, for ${n.buyer}.`, areaServed: 'US', provider: { '@type': 'Organization', name: brand(ctx), url: siteUrl(ctx) },
    ...(sale.ok || sale.reason === 'seats' ? { offers: { '@type': 'Offer', price: String(n.priceUsd), priceCurrency: 'USD', url, availability: `https://schema.org/${sale.ok ? 'LimitedAvailability' : 'SoldOut'}` } } : {}),
  };
  return layout(ctx, {
    title: `${n.name}: weekly list of companies hiring in the US, for ${n.buyer}`,
    description: `${plural(a.companies, 'company hiring in the US', 'companies hiring in the US')} with ${withArticle(c.noun)} opening in the week of ${weekLabel(issue.week)}. See three of them, and the week's numbers, free.`,
    path, jsonLd,
    body: `${banner}<section class="band hero"><div><h1>${esc(h1)}</h1><p class="lede">A new list every week for ${esc(n.buyer)}: which companies hiring in the US just posted the job, what the posting gives away, and whose job title to look for.</p>
<p>${measured ? `<strong>${measured[0]}</strong> ${measured[1]}` : 'We have no weekly average yet.'}</p>
<div class="acts"><a class="btn" href="#sample">Send me ${plural(Math.min(10, a.rows), 'company', 'companies')} free</a><a href="#price">${sale.ok ? `Full list, ${money(n.priceUsd)} a month` : 'Price and availability'}</a></div></div>
<div class="card"><p class="mark"><strong>${esc(hero.company)}</strong> is hiring</p><h2>${jobLink(hero)}</h2><p class="small">${place(hero)}</p>
<dl><div><dt>Why it's on the list</dt><dd>${esc(hero.why)}</dd></div><div><dt>Who to look for</dt><dd>${esc(hero.lookFor)}</dd></div></dl>
<p class="small">A real row from the list of ${esc(day(issue.publishedAt) ?? weekLabel(issue.week))}, as written that day.</p></div></section>
${more.length ? `<section class="band"><div class="split"><div><h2>${more.length === 1 ? 'One more row' : 'Two more rows'} from the same week</h2><p>Picked from further down the list, not only the top. The full issue has ${a.rows}.</p></div><ul>${more.map((s) => signalRow(s)).join('')}</ul></div></section>` : ''}
<section class="band wash"><h2>${esc(finding)}</h2>${facts.map((f) => `<p>${esc(f)}</p>`).join('')}<div class="charts">${a.tools.length ? bars('Tools named in this week\'s postings', a.tools) : ''}${history.length ? `<div>${bars('Companies on the list, by week', history.map((h) => ({ name: longDate(weekStart(h.week)).replace(/, \d{4}$/, ''), n: h.n, now: h.week === issue.week })))}<p class="small min">We sell this list only while it averages ${n.minWeekly} or more.</p></div>` : ''}</div></section>
<section class="band"><div class="split"><div><h2>Get ${plural(Math.min(10, a.rows), 'company', 'companies')} free</h2><p>Up to 10 rows from the current list now, then 3 new ones a week.</p></div>${signupForm(n, source, 'Send the sample')}</div></section>
${offerBlock(n, sale, source)}${faq}`,
  });
}

const chips = (cards) => cards.map(({ niche: n }) => `<a href="/n/${esc(n.id)}">${esc(upper(copyFor(n).noun))}</a>`).join('');

/** El viaje: la ciudad de la portada y los textos que bajan por encima (escenas/senales.js). */
function journey(cards, total) {
  const [a, , c, , , , g] = example(), tag = (id, row) => `<div class="tag" data-rotulo="${id}"><b>${esc(row.company)}</b>${esc(row.role)}</div>`;
  return `<section class="viaje" data-viaje>
<div class="fijo" aria-hidden="true"><picture><source media="(max-aspect-ratio: 19/20)" srcset="${CITYM}"><img src="${CITY}" alt="" width="1600" height="1000" fetchpriority="high"></picture><canvas></canvas>
<div class="rotulos"><div class="slip" data-rotulo="vacante"><b>${esc(a.company)}</b>${esc(a.role)}<br>${esc(a.location)}, posted ${esc(a.posted)}</div>${tag('uno', c)}${tag('dos', g)}${tag('tres', a)}<div class="tag" data-rotulo="entra"><b>${esc(a.company)}</b>On the list</div><div class="tag out" data-rotulo="fuera"><b>A staffing firm</b>Left out</div></div></div>
<div class="cap primero" data-capitulo><div class="txt"><h1>Know which companies just started hiring</h1><p class="lead">Every week, a list of US companies that just posted a job your agency could do.${total ? '' : ' We are counting the first issues now.'}</p><div class="pick"><p>What does your agency sell?</p><div class="chips">${chips(cards)}</div></div></div></div>
<div class="cap" data-capitulo><div class="txt"><h2>A company posts a job</h2><p>It needs the work your agency does, and the seat is still empty.</p></div></div>
<div class="cap" data-capitulo><div class="txt"><h2>We read the boards</h2><p>The public ones companies run themselves on Greenhouse, Lever and Ashby. We keep the US roles that match your field.</p></div></div>
<div class="cap" data-capitulo><div class="txt"><h2>Your competitors stay out</h2><p>We drop staffing firms and other agencies when we can spot them.</p></div></div>
<div class="cap" data-capitulo><div class="txt"><h2>What’s left is your list</h2><p>One row per company, a new issue every week. The companies in this example are invented.</p></div></div>
</section>`;
}

const exampleRow = (s, open) => `<details${open ? ' open' : ''}><summary><b>${esc(s.company)}</b><span class="job">${esc(s.role)}</span><span class="where">${esc(s.location)}</span><span class="date">${esc(s.posted)}</span><span class="n">${esc(s.score)}</span></summary>
<dl><div><dt>Why it's on the list</dt><dd>${esc(s.why)}</dd></div><div><dt>An opening line to adapt</dt><dd>${esc(s.angle)}</dd></div><div><dt>Who to look for</dt><dd>${esc(s.lookFor)}</dd>${s.tools.length ? `<dt>Tools named</dt><dd>${esc(s.tools.join(', '))}</dd>` : ''}</div></dl></details>`;

export function homePage(ctx, { cards, source }) {
  const total = cards.reduce((s, c) => s + (c.companies ?? 0), 0);
  const any = cards[0].niche;
  return layout(ctx, {
    title: `${brand(ctx)}: weekly lists of companies that just started hiring`, path: '/', scene: true,
    description: 'Weekly lists for US B2B agencies of companies that just posted a job opening in the thing the agency does. No personal contacts, three buyers per list.',
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebSite', name: brand(ctx), url: siteUrl(ctx) },
    body: `${journey(cards, total)}
<section class="band sheet" id="example"><div class="head"><h2>Read one issue</h2><p>Open any row. The companies are invented; the notes are what our software writes from facts like these.</p></div>
<div class="cols" aria-hidden="true"><span>Company</span><span>Opening</span><span>Where</span><span>Posted</span><span>Score</span></div>
${example().map((s, i) => exampleRow(s, i === 0)).join('')}
<p class="small">Example issue, customer support list. A full issue has up to ${any.maxItems} companies, each with a link to its posting, and a CSV file.</p></section>
<section class="band lists" id="lists"><div class="head"><h2>Five lists. Pick yours.</h2><p>${total ? `${total} rows across the current issues.` : 'The first issues are being measured now.'}</p></div>
<ul>${cards.map(({ niche: n, companies }) => `<li><a href="/n/${esc(n.id)}"><b>${esc(upper(copyFor(n).noun))}</b><span>For ${esc(n.buyer)}</span><i>${companies ? `${plural(companies, 'company', 'companies')} in the latest issue` : 'Still counting, no issue yet'}</i></a></li>`).join('')}</ul></section>
<section class="band terms" id="price"><div class="cost"><h2>${money(any.priceUsd)}</h2><p>a month for one list${total ? '' : ', once it goes on sale'}. Cancel anytime, and get your first payment back on request within 14 days.</p></div>
<div class="seats"><svg viewBox="0 0 330 150" aria-hidden="true">${Array.from({ length: any.seats }, (_, i) => { const y = [26, 0, 48][i % 3], x = i * 115; return `<rect x="${x}" y="${y}" width="100" height="${150 - y}"/>${Array.from({ length: Math.floor((140 - y) / 12) }, (_, k) => `<rect class="hueco" x="${x + 4}" y="${y + 10 + k * 12}" width="92" height="4"/>`).join('')}`; }).join('')}</svg><h3>${any.seats === 3 ? 'Three' : any.seats} buyers per list, then it closes</h3><p>We only sell a list while it averages at least ${any.minWeekly} companies a week.</p></div>
<div class="nope"><h3>No names, emails or phone numbers of people</h3><p>We tell you the job title to look for at each company. You find the person with the tools you already use.</p></div></section>
<section class="band try" id="free"><div><h2>Try one list free</h2><p>${total ? 'Up to 10 companies now, then 3 a week.' : 'Join now and get up to 10 companies from the first issue, then 3 a week.'}</p></div>
<form class="signup pickform" method="post" action="/subscribe"><input type="hidden" name="source" value="${esc(source)}"><div class="field"><label for="niche">List</label><select id="niche" name="niche">${cards.map(({ niche: n }) => `<option value="${esc(n.id)}">${esc(n.name)}</option>`).join('')}</select></div><div class="field"><label for="email">Work email</label><input id="email" type="email" name="email" autocomplete="email" required maxlength="254"></div><button>${total ? 'Send the sample' : 'Join the waitlist'}</button><p class="small">We send a link to confirm first. After that, one email a week. Every one has an unsubscribe link.</p></form></section>`,
  });
}

// Página corta: título, texto y, si hace falta, un botón que hace POST.
export function messagePage(ctx, { title, lines = [], form = '', link = null }) {
  return layout(ctx, { title: `${title} | ${brand(ctx)}`, noindex: true, body: `<section class="band"><div class="single"><h1>${esc(title)}</h1>${lines.map((l) => `<p>${esc(l)}</p>`).join('')}${form}${link ? `<p><a href="${esc(link.href)}">${esc(link.label)}</a></p>` : ''}</div></section>` });
}
export const actionForm = (action, token, label, extra = '') => `<form class="stackform" method="post" action="${esc(action)}"><input type="hidden" name="token" value="${esc(token)}">${extra}<button>${esc(label)}</button></form>`;

export function listPage(ctx, { niche: n, sub, issue, weeks, token }) {
  const q = `t=${encodeURIComponent(token)}`, wq = `${q}&week=${encodeURIComponent(issue?.week ?? '')}`;
  const account = `<a href="/account?${esc(q)}">Billing and refund</a>`;
  if (!issue) return layout(ctx, { title: `${n.name} | ${brand(ctx)}`, noindex: true, body: `<section class="band"><div class="single"><h1>Your first issue isn't out yet</h1><p>We'll email you when the ${esc(n.name)} list is published. This link will show it too.</p><p>${account}</p></div></section>` });
  const a = aggregate(issue);
  return layout(ctx, {
    title: `${n.name}, week of ${weekLabel(issue.week)} | ${brand(ctx)}`, noindex: true,
    body: `<section class="band wash"><h1>${esc(plural(a.companies, 'company', 'companies'))} opened ${esc(withArticle(copyFor(n).noun))} role</h1><p>${esc(n.name)}, week of ${esc(weekLabel(issue.week))}. Highest score first. Notes were written on ${esc(day(issue.publishedAt) ?? '')}. Check the posting before you write: roles close.</p>
<div class="bar"><a class="btn" href="/list.csv?${esc(wq)}">Download CSV</a>${account}</div>
${weeks.length > 1 ? `<nav class="weeks" aria-label="Past issues">${weeks.map((w) => (w === issue.week ? `<strong aria-current="page">${esc(weekLabel(w))}</strong>` : `<a href="/list?${esc(`${q}&week=${encodeURIComponent(w)}`)}">${esc(weekLabel(w))}</a>`)).join('')}</nav>` : ''}</section>
<section class="band"><ul>${issue.items.map((s) => signalRow(s, { full: true })).join('')}</ul></section>`,
  });
}

export function accountPage(ctx, { niche: n, sub, token, refundable }) {
  const tokenInput = `<input type="hidden" name="t" value="${esc(token)}">`;
  return layout(ctx, {
    title: `Your subscription | ${brand(ctx)}`, noindex: true,
    body: `<section class="band"><div class="single"><h1>Your subscription</h1><p>${esc(n.name)}, ${money(n.priceUsd)} a month. ${sub.status === 'past_due' ? 'Your last payment failed. Update your card to keep the list.' : `Started ${esc(day(sub.startedAt) ?? '')}.`}</p><p><a href="/list?t=${encodeURIComponent(token)}">Back to the list</a></p>
<div class="block"><h2>Card, invoices, cancel</h2><p>This opens Stripe, where you can change your card, download invoices or cancel.</p><form class="stackform" method="post" action="/account/portal">${tokenInput}<button>Manage billing</button></form></div>
<div class="block"><h2>14-day refund</h2>${refundable
    ? `<p>You can get your first payment back until ${esc(longDate(new Date(new Date(sub.startedAt).getTime() + 14 * 864e5)))}. It also cancels the subscription and frees your seat.</p><details><summary>Refund my first payment</summary><p>We refund ${money(n.priceUsd)} to your card and you lose access to the list right away.</p><form class="stackform" method="post" action="/account/refund">${tokenInput}<button class="quiet">Refund and cancel</button></form></details>`
    : `<p>${sub.refundedAt ? 'Your first payment was refunded.' : 'The 14 days after your first payment are over. You can still cancel at any time.'}</p>`}</div></div></section>`,
  });
}

export function removePage(ctx, { error = null, email = '', site = '' } = {}) {
  return layout(ctx, {
    title: `Remove a company | ${brand(ctx)}`, path: '/remove', description: 'Ask us to stop listing your company.', noindex: Boolean(error),
    body: `<section class="band"><div class="single"><h1>Take your company off our lists</h1><p>We list companies because of the jobs they post in public. If you'd rather not appear, tell us from an email address at the company's own domain. We send a link to confirm, then remove the company from current lists and leave it out of new ones. If we don't have your website on file, we first check that the listing is yours, which can take about a week.</p>${error ? `<p class="status" role="alert">${esc(error)}</p>` : ''}
<form class="stackform" method="post" action="/remove"><div class="field"><label for="site">Company website</label><input id="site" type="text" name="site" value="${esc(site)}" placeholder="example.com" required maxlength="253" autocapitalize="none" spellcheck="false"></div><div class="field"><label for="email">Your email at that domain</label><input id="email" type="email" name="email" value="${esc(email)}" autocomplete="email" required maxlength="254"></div><button>Send the confirmation link</button></form></div></section>`,
  });
}

export function termsPage(ctx, { niches }) {
  const n = niches[0], o = esc(operator(ctx)), min = Math.min(...niches.map((x) => x.minWeekly));
  return layout(ctx, {
    title: `Terms | ${brand(ctx)}`, path: '/terms', description: `What you buy from ${brand(ctx)}, what you may do with it and how refunds work.`,
    body: `<section class="band"><article class="prose"><h1>Terms</h1><p>These are the terms between you and ${o}, who runs ${esc(brand(ctx))}. The service is for businesses in the United States.</p>
<h2>What you buy</h2><p>A subscription to one weekly list, in one niche, for one company. Each issue has up to ${n.maxItems} companies that posted a matching job in public, with our notes. You get it by email as a private link to a web page and a CSV file. We sell each list to at most ${n.seats} customers at a time.</p>
<h2>Price, renewal and canceling</h2><p>The price is ${money(n.priceUsd)} a month, charged by Stripe when you subscribe and each month after that until you cancel. You can cancel at any time from the billing page linked in your weekly email. Canceling stops the next charge.</p>
<h2>Refund</h2><p>Within 14 days of your first payment you can press the refund button on your account page. We return the first payment in full, cancel the subscription and close your access. It works once per customer and doesn't cover later payments.</p>
<h2>What you may do with the list</h2><ul><li>Use it to find work for your own company.</li><li>Use it to do prospecting for your clients.</li></ul>
<h2>What you may not do</h2><ul><li>Resell, publish or hand over the list, or a substantial part of it, as a list or dataset.</li><li>Share your private link outside your company.</li><li>Use it to break the law. How you contact companies is up to you, including following the rules on commercial email and calls.</li></ul>
<h2>What we can't promise</h2><p>The rows come from public job postings read by software. Postings close, change or are described badly, and our notes are an interpretation. We don't promise that a company needs your service, that a row is free of mistakes, or a fixed number of companies. The site shows the real average of the last four weeks, and we stop selling a list to new customers when that average is under ${min}.</p><p>As far as the law allows, our total liability to you is limited to what you paid us in the three months before the problem.</p>
<h2>Companies that don't want to be listed</h2><p>Anyone with an email at a company's domain can use the <a href="/remove">removal page</a>. A company can disappear from a list you already have access to for that reason.</p>
<h2>Changes and contact</h2><p>If we change these terms in a way that affects what you pay or get, we'll email you before it applies to you. Questions: ${contactLink(ctx)}.</p></article></section>`,
  });
}

export function privacyPage(ctx) {
  return layout(ctx, {
    title: `Privacy | ${brand(ctx)}`, path: '/privacy', description: 'What personal data we hold: only that of subscribers and customers.',
    body: `<section class="band"><article class="prose"><h1>Privacy</h1><p>We keep personal data about two groups: people who sign up for the free email and customers. Our lists contain companies and job postings, with no names, emails or phone numbers of people.</p>
<h2>If you sign up for the free email</h2><p>We keep your email address, the list you chose, which kind of link you came from, the dates you signed up and confirmed, and which companies we already sent you. If you never confirm, we delete the record after 30 days. If you unsubscribe, we keep your address marked as unsubscribed so the weekly email stops. If someone enters your address in the form again, you may get one confirmation email, at most once a month.</p>
<h2>If you buy</h2><p>We keep your email, the list you bought, the Stripe reference numbers, the status of the subscription and when you accepted the terms. Stripe handles the payment. We never see your card number.</p>
<h2>If you ask us to remove a company</h2><p>We use your email once to send the confirmation link. We keep the company's domain on a list of companies to leave out, and a scrambled version of your address for up to a few days to limit repeated requests.</p>
<h2>If you only visit</h2><p>There are no cookies or analytics services on this site. The home page runs one script of ours, which draws the city and sends nothing. We count page views per day, list and type of link, with nothing about who the visitor is. When you send a form we keep a scrambled code made from your IP address for up to two days, to stop abuse. Our hosting provider keeps its own short-term technical logs, which include IP addresses.</p>
<h2>Who processes the data for us</h2><p>Vercel hosts the site, Supabase stores the records, Resend sends the email and Stripe takes payments. We don't sell personal data or share it for advertising.</p>
<h2>Your choices</h2><p>Every free email has an unsubscribe link. To see, correct or delete what we hold about you, write to ${contactLink(ctx)}.</p><p>Responsible for this data: ${esc(operator(ctx))}.</p></article></section>`,
  });
}
