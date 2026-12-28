// HTML de las páginas de captación. Funciones puras; usan las clases de /style.css de la web.
// Tono neutro: qué se ve en la página pública de cada marca, con su enlace, sin juzgar a nadie.
import { esc, safeUrl } from '../core/util.mjs';

const usd = (n) => `$${n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const int = (n) => n.toLocaleString('en-US');
export const plural = (n, one, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`;
export const longDate = (w) => new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${String(w).slice(0, 10)}T00:00:00Z`));
const shortDate = (w) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${String(w).slice(0, 10)}T00:00:00Z`));
const out = (url, label) => (safeUrl(url) === '#' ? esc(label) : `<a href="${esc(safeUrl(url))}" rel="noopener nofollow">${esc(label)}</a>`);
const share = (a, b) => `${Math.round((a / b) * 100)}%`;
const honeypot = '<div class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="company_fax" tabindex="-1" autocomplete="off"></label></div>';
const field = (id, label, { type = 'text', value = '', error, attrs = '' } = {}) => `<div class="field"><label for="${id}">${esc(label)}</label><input id="${id}" name="${id}" type="${type}" value="${esc(value)}" required maxlength="254"${error ? ` aria-invalid="true" aria-describedby="${id}-e"` : ''} ${attrs}>${error ? `<p class="err" id="${id}-e">${esc(error)}</p>` : ''}</div>`;
const page = (inner, narrow = false) => `<section class="wrap ${narrow ? 'narrow ' : ''}page">${inner}</section>`;

/** Titular por regla: solo cifras de `agg`. */
export function headline(niche, agg) {
  if (!agg.compared) return `The median ${niche.noun} product costs ${usd(agg.medianPrice)}`;
  const parts = [[agg.drops, 'price cut'], [agg.rises, 'price increase'], [agg.launches, 'new product']].filter(([n]) => n > 0).map(([n, w]) => plural(n, w));
  if (!parts.length) return `The median ${niche.noun} product costs ${usd(agg.medianPrice)}`;
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
  return `${list} across ${agg.compared} ${niche.noun} brands`;
}
export const summaryLine = (niche, r) => `Week of ${longDate(r.week)}: ${plural(r.agg.products, 'product')} from ${r.agg.brands} ${niche.noun} brands. Median price ${usd(r.agg.medianPrice)}, ${share(r.agg.outOfStock, r.agg.products)} sold out.`;

// Con tres columnas la última va sin `num`: en el móvil cae bajo la primera y alineada a la izquierda.
const table = (caption, head, rows) => `<div class="table-box"><table class="bulletin"><caption>${esc(caption)}</caption><thead><tr>${head.map((h, i) => `<th scope="col"${i === 3 ? ' class="num"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
const moveRow = (m) => `<tr><th scope="row">${out(m.url, m.title)}</th><td class="kind">${esc(m.brand)}</td><td><s>${usd(m.from)}</s> ${usd(m.to)} (${m.pct > 0 ? '+' : '−'}${Math.abs(m.pct)}%)</td></tr>`;

function cta(niche, week) {
  const q = `src=niche&amp;ref=${esc(niche.slug)}`;
  return `<aside class="next"><h2>Watch the brands you compete with</h2><p>This page follows a fixed list. Check any Shopify store yourself for free, or get a report on up to five of your own competitors every Monday.</p>
<p class="acts"><a class="btn" href="/free-check?${q}">Check a competitor free</a> <a class="more" href="/?${q}#start">Start a free trial</a></p>
<p class="fine">The trial needs no card. After that it's $199 a month.</p></aside>`;
}

export function reportPage({ niche, report: r, previousWeek, nextWeek, brand }) {
  const a = r.agg;
  const sources = r.brands.filter((b) => b.ok);
  const missing = r.brands.filter((b) => !b.ok);
  const notCompared = a.compared ? sources.filter((b) => !b.compared) : [];
  const figures = [
    ['Median price', usd(a.medianPrice), `across ${plural(a.products, 'product')}`],
    ['Sold out', share(a.outOfStock, a.products), `${plural(a.outOfStock, 'product')} listed as unavailable`],
    ...(a.compared ? [
      ['Price cuts', int(a.drops), `since the week of ${shortDate(r.comparedWith)}`],
      ['Price increases', int(a.rises), `since the week of ${shortDate(r.comparedWith)}`],
      ['New products', int(a.launches), 'not listed the week before'],
    ] : []),
  ];
  const moves = (list, total, title) => (list.length ? `<h2>${title}</h2>${table(total > list.length ? `The ${list.length} largest of ${int(total)}` : 'Every one we found', ['Product', 'Brand', 'Price'], list.map(moveRow))}` : '');
  return page(`<p class="kicker">${esc(niche.name)}, week of ${longDate(r.week)}</p><h1>${esc(headline(niche, a))}</h1>
<p class="lede">We read the public product pages of ${a.brands} brands and compared them${a.compared ? ' with the week before' : '. This is the first reading, so price moves start next week'}.</p>
<dl class="figures">${figures.map(([k, v, d]) => `<div><dt>${esc(k)}</dt><dd><b>${esc(v)}</b><span>${esc(d)}</span></dd></div>`).join('')}</dl>
${missing.length ? `<p class="gap">We couldn't read ${esc(missing.map((b) => b.name).join(', '))} this week, so ${missing.length === 1 ? "it isn't" : "they aren't"} in these numbers.</p>` : ''}
${notCompared.length ? `<p class="gap">We have no reliable reading from last week for ${esc(notCompared.map((b) => b.name).join(', '))}. ${notCompared.length === 1 ? 'Its' : 'Their'} price moves aren't counted.</p>` : ''}
${moves(a.topDrops, a.drops, 'Price cuts')}${moves(a.topRises, a.rises, 'Price increases')}
${a.newProducts.length ? `<h2>New products</h2>${table(a.launches > a.newProducts.length ? `${a.newProducts.length} of ${int(a.launches)}` : 'Every one we found', ['Product', 'Brand', 'Price'], a.newProducts.map((p) => `<tr><th scope="row">${out(p.url, p.title)}</th><td class="kind">${esc(p.brand)}</td><td>${usd(p.price)}</td></tr>`))}` : ''}
${a.oldestAds.length ? `<h2>Longest-running ads</h2><p>The oldest active ad we saw for each brand in Meta's public ad library.</p>${table('We read up to about 30 ads per brand, so an older one may exist', ['Brand', 'Started', 'Running'], a.oldestAds.map((x) => `<tr><th scope="row">${out(x.url, x.brand)}</th><td class="kind">${shortDate(x.startDate)}</td><td>${plural(x.days, 'day')}</td></tr>`))}` : ''}
<h2>By brand</h2>${table('Each brand name links to the catalog we read', ['Brand', 'Products', 'Sold out', 'Median price'], sources.map((b) => `<tr><th scope="row">${out(`https://${b.domain}/collections/all`, b.name)}</th><td>${int(b.prices.length)}${b.complete ? '' : '+'} products</td><td class="kind">${share(b.outOfStock, b.prices.length)} sold out</td><td class="num">${usd(median(b.prices))}</td></tr>`))}
${cta(niche, r.week)}
<h2>How we count</h2><p>Prices are the lowest listed option of each product, in US dollars, read around ${longDate(r.publishedAt)}. They include bundles and multipacks, and leave out gift cards, merchandise and items outside this category. A price can change for many reasons, and we don't guess which.</p>
<p>Brands were picked because they sell in this category and publish a product feed. ${esc(brand)} isn't affiliated with any of them, and nobody pays to be here. Product names belong to their owners.</p>
<p>Is something wrong, or do you want your brand taken out? <a href="/reports/corrections">Ask for a correction or removal</a>.</p>
<p class="fine">${[previousWeek && `<a href="/reports/${esc(niche.slug)}/${previousWeek}">Week before</a>`, nextWeek && `<a href="/reports/${esc(niche.slug)}/${nextWeek}">Week after</a>`, `<a href="/reports/${esc(niche.slug)}">All ${esc(niche.name.toLowerCase())} reports</a>`, `<a href="/reports/${esc(niche.slug)}/feed.xml">RSS</a>`].filter(Boolean).join(' · ')}</p>`);
}
const median = (xs) => { const s = [...xs].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : Math.round(((s[m - 1] + s[m]) / 2) * 100) / 100; };

export const nichePage = ({ niche, reports }) => page(`<p class="kicker"><a href="/reports">Niche reports</a></p><h1>${esc(niche.name)}: weekly prices and launches</h1>
<p class="lede">What changed each week on the public pages of ${niche.brands.length} US ${esc(niche.noun)} brands.</p>
<ul class="list">${reports.map((r) => `<li><a href="/reports/${esc(niche.slug)}/${r.week}">${esc(headline(niche, r.agg))}</a><span>${esc(summaryLine(niche, r))}</span></li>`).join('')}</ul>
<p class="fine"><a href="/reports/${esc(niche.slug)}/feed.xml">RSS</a> · <a href="/reports/corrections">Corrections and removals</a></p>${cta(niche)}`);

export const indexPage = ({ niches }, defs) => page(`<h1>What Shopify brands changed this week</h1>
<p class="lede">Weekly readings of public store pages, by category: prices, stock, launches and long-running ads.</p>
${niches.length ? `<ul class="list">${niches.map((n) => `<li><a href="/reports/${esc(n.slug)}">${esc(n.name)}</a><span>${esc(summaryLine(defs.find((d) => d.slug === n.slug), n.latest))}</span></li>`).join('')}</ul>
<p class="fine"><a href="/reports/feed.xml">RSS</a> · <a href="/reports/corrections">Corrections and removals</a></p>` : '<p>The first reports come out on Monday. Until then you can <a href="/free-check?src=niche">check one store for free</a>.</p>'}`);

export const correctionsPage = ({ errors = {}, v = {}, contact }) => page(`<h1>Corrections and removals</h1>
<p>Our reports use public store pages. If you work for a brand we list, you can have a week corrected or the brand taken out.</p>
<p>Use an email address at the brand's own domain. We'll send it a link, and the change is made when you open it and confirm.</p>
<form method="post" action="/reports/corrections" class="card-form">
${field('domain', "Brand's website", { value: v.domain, error: errors.domain, attrs: 'placeholder="yourbrand.com" autocapitalize="none" spellcheck="false"' })}
${field('email', 'Your email at that brand', { type: 'email', value: v.email, error: errors.email, attrs: 'autocomplete="email"' })}
<fieldset class="field"><legend>What do you need?</legend><p><label><input type="radio" name="what" value="correct"${v.what === 'remove' ? '' : ' checked'}> Something is wrong in the latest report. Take our brand out of it.</label></p><p><label><input type="radio" name="what" value="remove"${v.what === 'remove' ? ' checked' : ''}> Take our brand out of every report, for good.</label></p></fieldset>
${honeypot}<button class="btn" data-busy="Sending…">Send me the link</button></form>
${contact ? `<p>No address at the brand's domain, or a different question? Write to <a href="mailto:${esc(contact)}">${esc(contact)}</a>.</p>` : ''}`, true);

export const notice = (title, inner) => page(`<h1>${esc(title)}</h1>${inner}`, true);
export const confirmHide = ({ domain, week, token }) => notice(week ? 'Take this brand out of the report?' : 'Take this brand out of every report?', `<p>${week ? `We'll remove ${esc(domain)} from the report for the week of ${longDate(week)} and recalculate the totals.` : `We'll remove ${esc(domain)} from every report, stop reading its pages for them, and recalculate the totals.`}</p>
<form method="post" action="/reports/corrections/confirm"><input type="hidden" name="t" value="${esc(token)}"><button class="btn" data-busy="Removing…">Yes, take it out</button></form>`);

export const adsClientsPage = ({ code, tried }) => {
  const q = new URLSearchParams({ src: 'ads-client', ...(code ? { ref: code, code } : {}) }).toString().replaceAll('&', '&amp;');
  return page(`${code ? `<p class="kicker">Price for our image ad clients</p>` : ''}<h1>Know what your competitors change before you brief the next ad</h1>
<p class="lede">One email every Monday: price moves, new products, new ads and complaints at up to five Shopify competitors, and what to do about them.</p>
${tried && !code ? '<p class="gap">That code isn\'t valid, so the standard price applies. Check the link in your last delivery.</p>' : ''}
<p class="price"><b>${code ? '$149' : '$199'}</b> a month</p>
<ul class="ticks">${code ? '<li>Your code is applied. The standard price is $199.</li>' : ''}<li>See which offers and messages your competitors keep paying to run</li><li>A free trial with two reports, no card</li><li>Cancel any time from your account page</li></ul>
<p class="acts"><a class="btn" href="/?${q}#start">Start the free trial</a> <a class="more" href="/free-check?src=ads-client${code ? `&amp;ref=${esc(encodeURIComponent(code))}` : ''}">Check one competitor now</a></p>
<p class="fine">This is a separate service from your image ads, with its own billing.</p>`, true);
};

export const partnersPage = ({ v = {}, errors = {}, pct }) => page(`<h1>For agencies that work with Shopify brands</h1>
<p class="lede">Send clients to us with your own link, and we'll keep track of who came from you.</p>
<h2>What your clients get</h2><p>A Monday email with what changed at up to five competitors, for $199 a month after a free trial. The link doesn't change their price.</p>
<h2>What you get</h2><p>We're considering a ${pct}% recurring commission. It isn't active yet: getting a link today doesn't entitle you to payment. If we open payouts, we'll email you the written terms first and you can decide then.</p>
<p>If you recommend us and later earn a commission, tell your clients. US rules require it.</p>
<form method="post" action="/partners" class="card-form">${field('email', 'Your email', { type: 'email', value: v.email, error: errors.email, attrs: 'autocomplete="email"' })}${field('site', "Your agency's website", { value: v.site, error: errors.site, attrs: 'placeholder="youragency.com" autocapitalize="none" spellcheck="false"' })}${honeypot}<button class="btn" data-busy="Creating…">Get my link</button>
<p class="fine">We use your email only for this. See the <a href="/privacy">privacy policy</a>.</p></form>`, true);
export const partnerDone = ({ code, link }) => notice('Your partner link', `<p>Share this link. Save it now, because we show it only once.</p><p><a href="${esc(link)}">${esc(link)}</a></p><p>Your code is <b>${esc(code)}</b>. Commission payouts aren't active yet.</p>`);

// ---------- formatos para máquinas ----------
export function articleLd({ niche, report: r, url, brand, baseUrl }) {
  const org = { '@type': 'Organization', name: brand, url: `${baseUrl}/` };
  return {
    '@context': 'https://schema.org', '@type': 'Article', headline: headline(niche, r.agg).slice(0, 110), description: summaryLine(niche, r),
    datePublished: r.publishedAt, mainEntityOfPage: url, author: org, publisher: org, isAccessibleForFree: true,
    isBasedOn: r.brands.filter((b) => b.ok).map((b) => `https://${b.domain}/collections/all`),
  };
}
export function rss({ title, link, self, items }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${esc(title)}</title><link>${esc(link)}</link><description>${esc('Weekly readings of public Shopify store pages.')}</description><language>en-us</language><atom:link href="${esc(self)}" rel="self" type="application/rss+xml"/>
${items.map((i) => `<item><title>${esc(i.title)}</title><link>${esc(i.link)}</link><guid isPermaLink="true">${esc(i.link)}</guid><pubDate>${new Date(i.at).toUTCString()}</pubDate><description>${esc(i.text)}</description></item>`).join('\n')}
</channel></rss>`;
}
