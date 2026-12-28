// Contenido de las páginas. Funciones puras: reciben datos y devuelven HTML ya escapado.
import { esc, safeUrl } from '../core/util.mjs';
import { MAX_RIVALS } from './customers.mjs';

export const PRICE = { standard: 199, bundle: 149 };
export const priceOf = (plan) => PRICE[plan === 'bundle' ? 'bundle' : 'standard'];
export const niceDate = (d) => (d ? new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(d)) : '');
const usd = (n) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
const hidden = (o) => Object.entries(o).filter(([, v]) => v).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('');
// Trampa para robots: fuera de la vista y del teclado, y con autocompletado apagado.
const honeypot = '<div class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="company_fax" tabindex="-1" autocomplete="off"></label></div>';

export const simple = (title, inner) => `<section class="wrap narrow page"><h1>${esc(title)}</h1>${inner}</section>`;

function field({ id, name = id, label, hint, value = '', error, type = 'text', required, attrs = '' }) {
  const by = [hint && `${id}-h`, error && `${id}-e`].filter(Boolean).join(' ');
  return `<div class="field"><label for="${id}">${esc(label)}</label>${hint ? `<p class="hint" id="${id}-h">${esc(hint)}</p>` : ''}
<input id="${id}" name="${name}" type="${type}" value="${esc(value)}"${required ? ' required' : ''}${by ? ` aria-describedby="${by}"` : ''}${error ? ' aria-invalid="true"' : ''} ${attrs}>${error ? `<p class="err" id="${id}-e">${esc(error)}</p>` : ''}</div>`;
}

export function rivalFields(rivals = [], error, legend = 'Competitors to watch', hint = 'One to five Shopify stores. You can change them later.') {
  const rows = Array.from({ length: MAX_RIVALS }, (_, i) => `<li><input name="rival" type="text" value="${esc(rivals[i] || '')}" aria-label="Competitor ${i + 1}" placeholder="${i ? '' : 'theirstore.com'}" ${error ? 'aria-invalid="true" aria-describedby="rivals-e" ' : ''}autocapitalize="none" autocomplete="off" spellcheck="false" maxlength="200"></li>`).join('');
  return `<fieldset class="field"><legend>${esc(legend)}</legend><p class="hint">${esc(hint)}</p><ol class="rivals">${rows}</ol>${error ? `<p class="err" id="rivals-e">${esc(error)}</p>` : ''}</fieldset>`;
}

export function signupForm(v = {}, errors = {}) {
  const site = 'inputmode="url" autocapitalize="none" spellcheck="false" maxlength="200"';
  return `<form method="post" action="/signup" class="card-form">
${errors.form ? `<p class="err" role="alert">${esc(errors.form)}</p>` : Object.keys(errors).length ? '<p class="err" role="alert">Fix the fields marked below and send it again.</p>' : ''}
${field({ id: 'email', label: 'Your email', type: 'email', value: v.email, error: errors.email, required: true, attrs: 'autocomplete="email" maxlength="254"' })}
${field({ id: 'store', label: 'Your store', value: v.store, error: errors.store, required: true, attrs: `${site} placeholder="yourstore.com"` })}
${rivalFields(v.rivals, errors.rivals)}
${field({ id: 'code', label: 'Partner code (optional)', value: v.code, error: errors.code, attrs: 'autocomplete="off" maxlength="60"' })}
${hidden({ src: v.src, ref: v.ref })}${honeypot}
<button class="btn" data-busy="Sending…">Start the free trial</button>
<p class="fine">No card. We'll email you a link to confirm. By starting you accept the <a href="/terms">terms</a> and <a href="/privacy">privacy policy</a>.</p>
</form>`;
}

const FAQ = [
  ['Which stores can you monitor?', 'Prices, stock and new products work for Shopify stores that publish their product feed, which most do. For other stores, or a Shopify store that has closed its feed, we can still look for their ads and public reviews, and the report says prices were not available.'],
  ['How complete is the ad data?', 'We read the public Meta ad library and Google\'s ads transparency pages. Each check returns at most 30 Meta ads per competitor, and up to 40 from Google. When a competitor runs more than that, the report says "30+" instead of guessing a total.'],
  ['Is this real time?', 'No. We look once a week and write on Monday. A flash sale that starts on Tuesday and ends on Thursday can slip past us.'],
  ['Where does the information come from?', 'Only from pages anyone can open: store catalogs, ad libraries and public reviews. We don\'t see a competitor\'s sales, ad spend, traffic or margins, and we don\'t estimate them.'],
  ['What happens when a source fails?', 'The report names the gap. "We couldn\'t read their Google ads this week" is never written as "no changes".'],
  ['How does the trial work?', 'You get a first report showing where each competitor stands now, then the next Monday\'s report with what changed. Both are free and we don\'t ask for a card. After that, you pick the plan or the reports stop.'],
  ['How do I cancel?', 'Every email has a link to your account page. One button cancels. If you\'ve already paid for the month, reports keep coming until it ends, then nothing more is charged.'],
  ['Do my competitors find out?', 'We don\'t contact them or tell them who is watching. We only open their public pages.'],
];

// La calle en 3D (escenas/rivales.js) usa los mismos datos inventados que el informe de muestra.
const chapter = (h2, p, extra = '') => `<div class="cap" data-capitulo><div class="txt"><h2>${h2}</h2><div><p>${p}</p>${extra}</div></div></div>`;
const street = ({ monday, start }) => `<section class="viaje" data-viaje>
<div class="fijo" aria-hidden="true"><picture><source media="(max-aspect-ratio: 19/20)" srcset="/streetm.webp"><img src="/street.webp" alt="" width="1600" height="1000" fetchpriority="high"></picture><canvas></canvas>
<div class="rotulos"><div class="bocadillo" data-rotulo="queja">“Nobody answers.”<small>1 of 2 new bad reviews</small></div></div></div>
<p class="ejemplo">Example with invented stores</p>
<div class="cap primero" data-capitulo><div class="txt"><h1>What did your rivals change?</h1><div><p class="lede">Every Monday, one email with the week’s price, product, ad and review changes at up to five Shopify competitors.</p>
${start}<p class="fine">No card for the trial. Next edition: ${esc(monday).replace(/ (\d+)$/, '&nbsp;$1')}.<br><a href="/free-check">Or check one store now</a></p></div></div></div>
${chapter('A price drops', 'Tidewater’s best-known kettle went from $95 to $76. We compare the public catalog, product by product.')}
${chapter('A product launches', 'A travel dripper, launched at $34. You see it the Monday after, with the price it launched at.')}
${chapter('An ad keeps running', 'This one has been live for 99 days. Brands tend to switch off ads that lose money.')}
${chapter('A shelf empties', 'Oddfellow’s server is sold out, and two buyers complained about slow replies. That is your opening.')}
${chapter('Monday, you know', 'All of it in one email, with what to do about it.', '<p class="acts"><a class="btn" href="#start">Start free trial</a> <a class="more" href="#sample">Read the example</a></p>')}
</section>`;

const READS = [
  ['Prices and stock', 'Cuts, increases, sellouts and restocks across the public catalog.', '<s>$95</s> <b class="hl">$76</b>', 'Harbor Gooseneck Kettle'],
  ['New products', 'What they launched this week and the price they launched it at.', '<b>$34</b>', 'Harbor Travel Dripper'],
  ['Ads', 'New Meta and Google ads, plus the ones that have been running for months.', '<b>99 days</b>', '“Boils in 3 minutes. Pours like a pro.”'],
  ['Complaints', 'Fresh low-star reviews. Their unhappy customers tell you what to promise yours.', '<b>2 reviews</b>', 'Slow replies to customers'],
  ['What to do', 'A short list of moves for the week, each tied to the change that prompted it.', '<b>Hold</b>', 'Don’t match a cut that may be a short sale'],
];

export function landing({ sampleHtml, form, monday, rival = '', from = {} }) {
  // El primer paso se da en la portada: la tienda escrita llega puesta al alta.
  const start = (id) => `<form class="empezar" method="get" action="/signup"><label class="vh" for="${id}">A competitor’s store address</label><input id="${id}" name="rival" type="text" value="${esc(rival)}" required inputmode="url" autocapitalize="none" autocomplete="off" spellcheck="false" maxlength="200" placeholder="theirstore.com">${hidden(from)}<button class="btn">Start free trial</button></form>`;
  return `${street({ monday, start: start('h-rival') })}
${sampleHtml ? `<section class="sample" id="sample"><div class="wrap"><div class="head"><h2>Read a whole report</h2><p>These stores, products and numbers are invented to show the format. Yours uses your real competitors.</p></div>
<div class="correo"><div class="sobre"><span class="tag">Sample</span><p><b>Tidewater Kettle cut its best-known kettle by 20%</b></p><p>To: you, every Monday</p></div><div class="paper">${sampleHtml}</div></div></div></section>` : '<div id="sample"></div>'}
<section class="reads"><div class="wrap"><h2>What we read for you</h2><ul>${READS.map(([t, d, v, x]) => `<li><h3>${t}</h3><p>${d}</p><div class="valor">${v}<span>${x}</span></div></li>`).join('')}</ul><p class="fine">Figures from the invented example above.</p></div></section>
<section class="honest"><div class="wrap"><p class="frase">Only what anyone can open.</p><p>Store catalogs, ad libraries and public reviews. We don’t see a competitor’s sales, ad spend, traffic or margins, and we don’t estimate them. When a source fails, the report says so.</p></div></section>
<section class="precio" id="price"><div class="wrap"><div class="etiqueta"><p>One plan</p><p class="price"><b>$${PRICE.standard}</b> a month</p></div><div>
<h2>Two reports free, then one price</h2>
<ul class="ticks"><li>Up to five competitors, all sources, every Monday</li><li>Past reports stay on your account page</li><li>Change competitors whenever you want</li><li>Month to month, cancel with one button</li></ul>
<p><strong>The trial is two reports:</strong> one on where your competitors stand today, one the following Monday on what moved. No card, and nothing starts charging by itself.</p>
<p>Have a partner code? It brings the price to $${PRICE.bundle} a month. Enter it when you sign up.</p></div></div></section>
<section class="faq" id="faq"><div class="wrap"><h2>Straight answers</h2><div>${FAQ.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}</div></div></section>
<section class="start" id="start"><div class="wrap split"><div><h2>Start with your closest rival</h2><p>Add one now and the rest later. We start on the first report as soon as you confirm your email.</p></div>${form}</div></section>`;
}

export const faqJsonLd = (brand, baseUrl) => ({
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'Service', name: brand, url: `${baseUrl}/`, serviceType: 'Competitor price monitoring', areaServed: 'US', offers: { '@type': 'Offer', price: String(PRICE.standard), priceCurrency: 'USD' } },
    { '@type': 'FAQPage', mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
  ],
});

export function freeCheckForm({ value = '', error, src, ref } = {}) {
  return `<form method="post" action="/free-check" class="check">
${field({ id: 'domain', label: "Competitor's store address", value, error, required: true, attrs: 'inputmode="url" autocapitalize="none" spellcheck="false" maxlength="200" placeholder="theirstore.com"' })}
${hidden({ src, ref })}${honeypot}<button class="btn" data-busy="Reading their store…">Check this store</button></form>`;
}

export const freeCheck = (form) => `<section class="wrap narrow page"><h1>Free Shopify competitor check</h1>
<p class="lede">Enter one competitor. You'll see how many products they sell, their price range, the Meta ads they're running and which one has run the longest. No email needed.</p>${form}
<p class="fine">It takes up to a minute. We read public pages only, and each store is read at most once a week, so results can be a few days old.</p></section>
<section class="wrap narrow"><h2>How to read the result</h2>
<p><strong>Price range.</strong> The middle price tells you more than the cheapest or the dearest item. If yours sits far above it, your product page has to explain why.</p>
<p><strong>Oldest running ad.</strong> Ads cost money every day. One that has run for months is probably earning its keep, so read its opening line closely.</p>
<p><strong>What it can't tell you.</strong> One look shows where a store stands, not where it's heading. Price moves only show up when you compare week against week, which is what the <a href="/">Monday report</a> does.</p></section>`;

const median = (a) => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function snapshotResult(snap, now, signupHref) {
  const p = snap.sources?.products; const m = snap.sources?.metaAds; const r = snap.sources?.reviews;
  const cells = []; const notes = [];
  const priced = (p?.items || []).filter((i) => Number.isFinite(i.price) && i.price > 0);
  if (p?.status === 'ok' && p.items.length) {
    cells.push(['Products', `${p.items.length}${p.complete ? '' : '+'}`, p.complete ? 'in their public catalog' : 'read so far; the catalog is larger']);
    if (priced.length) {
      const lo = Math.min(...priced.map((i) => i.price)); const hi = Math.max(...priced.map((i) => i.price));
      cells.push(['Price range', lo === hi ? usd(lo) : `${usd(lo)} to ${usd(hi)}`, `middle price ${usd(median(priced.map((i) => i.price)))}, in the store's own currency`]);
    }
    const out = p.items.filter((i) => i.available === false).length;
    if (out) cells.push(['Sold out', String(out), out === 1 ? 'product right now' : 'products right now']);
  } else if (p?.status === 'empty') notes.push("We found no public Shopify product feed here. The store may not run on Shopify, or it may have closed the feed, so we can't read its prices.");
  else notes.push("We couldn't read their catalog this time. That says nothing about their prices; try again later.");

  let oldest = null;
  if (m?.status === 'ok') {
    const live = m.items.filter((a) => a.active !== false);
    cells.push(['Active Meta ads', `${live.length}${m.complete ? '' : '+'}`, m.complete ? 'on Facebook and Instagram' : 'we read up to 30 per check']);
    oldest = live.filter((a) => a.startDate).sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
  } else if (m?.status === 'empty') cells.push(['Active Meta ads', '0', 'none found in the public ad library']);
  else notes.push("We couldn't match their Meta ads with confidence this time, so we're not showing a number.");

  const days = oldest ? Math.max(0, Math.floor((now - new Date(oldest.startDate)) / 86400000)) : 0;
  const words = oldest ? String(oldest.body || oldest.title || '').slice(0, 280) : '';
  const low = r?.status === 'ok' ? r.items.filter((i) => i.rating && i.rating <= 2).slice(0, 3) : [];
  return `<section class="wrap page"><p class="kicker">Read ${esc(niceDate(snap.takenAt))}</p><h1>${esc(snap.domain)} at a glance</h1>
${cells.length ? `<dl class="figures">${cells.map(([k, v, d]) => `<div><dt>${esc(k)}</dt><dd><b>${esc(v)}</b><span>${esc(d)}</span></dd></div>`).join('')}</dl>` : ''}
${notes.map((n) => `<p class="gap">${esc(n)}</p>`).join('')}
${oldest ? `<h2>Their oldest running ad${m.complete ? '' : ' among those we read'}</h2><p>Running since ${esc(niceDate(oldest.startDate))}, ${days === 1 ? '1 day' : `${days} days`}.</p>${words ? `<blockquote>${esc(words)}</blockquote>` : ''}${safeUrl(oldest.url) !== '#' ? `<p><a href="${esc(safeUrl(oldest.url))}" rel="noopener nofollow">See it in the Meta ad library</a></p>` : ''}` : ''}
<h2>What their customers complain about</h2>
${low.length ? `<ul class="complaints">${low.map((i) => `<li><b>${esc(i.title || 'Untitled review')}</b> ${esc(i.rating)}-star public review${i.date ? `, ${esc(niceDate(i.date))}` : ''}</li>`).join('')}</ul>`
    : r?.status === 'ok' ? '<p>We found no 1- or 2-star reviews among the recent public ones.</p>' : '<p>Reviews and Google ads aren\'t part of the free check. They\'re in the Monday report.</p>'}
<aside class="next"><h2>This is today. What will they change by Monday?</h2><p>Start a free trial with ${esc(snap.domain)} already filled in. You'll get a full first report and then next Monday's changes, no card needed.</p>
<p class="acts"><a class="btn" href="${esc(signupHref)}">Watch this store</a> <a class="more" href="/free-check">Check another store</a></p></aside></section>`;
}

const STATUS = {
  pending: () => 'Waiting for you to confirm your email.',
  trial: () => 'Free trial. No card on file and nothing to pay.',
  expired: () => "Your trial has ended and reports are paused. You haven't been charged.",
  cancelled: (c) => `Cancelled${c.cancelledAt ? ` on ${niceDate(c.cancelledAt)}` : ''}. You won't be charged again.`,
  past_due: () => "Your last payment didn't go through. Update your card to keep the reports coming.",
  active: (c) => (c.cancelAtPeriodEnd
    ? `Cancelled. Reports continue until ${niceDate(c.accessEndsAt) || 'the end of the period you paid for'}, and you won't be charged again.`
    : `Active at $${priceOf(c.plan)} a month${c.currentPeriodEnd ? `. Next charge on ${niceDate(c.currentPeriodEnd)}` : ''}.`),
};
export const statusLine = (c) => (STATUS[c.status] || STATUS.trial)(c);

const NOTICES = {
  confirmed: "You're in. We're preparing your first report and will email it to you when it's ready. Most arrive the same day.",
  rivals: 'Competitors saved. The next Monday report uses this list; a new competitor starts with a snapshot of where it stands.',
  code: 'Partner code applied.', kept: 'Your plan stays on. The cancellation was undone.', emails: 'Report emails are back on.',
  refunded: 'Refund sent. Your bank usually shows it in 5 to 10 days. Your plan has ended.',
  links: 'Older links no longer work. This page now has a new one, so bookmark it again if you saved it.',
  cancelled: 'Done, cancelled. The status below shows exactly where that leaves you.',
};

export function manage({ c, token, reports, emailsOff, checkoutHref, billing, done, errors = {}, rivals }) {
  const live = ['active', 'past_due'].includes(c.status);
  const act = (action, inner, cls = '') => `<form method="post" action="/manage" class="${cls}">${hidden({ t: token, action })}${inner}</form>`;
  const notice = Object.hasOwn(NOTICES, done || '') ? NOTICES[done] : '';
  return `<section class="wrap page"><h1>Your account</h1>
${notice ? `<p class="ok" role="status">${esc(notice)}</p>` : ''}${errors.form ? `<p class="err" role="alert">${esc(errors.form)}</p>` : ''}
<div class="status s-${esc(c.status)}"><p><b>${esc(statusLine(c))}</b></p><p>${esc(c.email)} for ${esc(c.storeDomain)}</p></div>
${emailsOff ? `<div class="gap"><p>You unsubscribed, so we aren't emailing reports.${live && !c.cancelAtPeriodEnd ? ' Your plan is still running and still charges; cancel below if you want it to stop.' : ''}</p>${act('emails_on', '<button class="btn alt">Turn emails back on</button>')}</div>` : ''}
<div class="cols"><div>
${act('rivals', `${rivalFields(rivals || c.rivals.map((r) => r.domain), errors.rivals, 'Competitors', 'One to five Shopify stores. Clear a box to stop watching that store.')}<button class="btn" data-busy="Saving…">Save competitors</button>`)}
</div><div>
<h2>Past reports</h2>${reports.length ? `<ul class="list">${reports.map((r) => `<li><a href="${esc(r.href)}">Week of ${esc(niceDate(r.week))}</a>${r.headline ? `<span>${esc(r.headline)}</span>` : ''}</li>`).join('')}</ul>` : '<p>None yet. Your first one will show up here.</p>'}
<h2>Plan</h2>
${live ? `<p>${c.stripeCustomerId ? 'Change your card or download invoices on Stripe.' : ''}</p>${c.stripeCustomerId ? act('portal', '<button class="btn alt">Card and invoices</button>') : ''}
${c.cancelAtPeriodEnd ? act('keep', '<button class="btn">Keep my plan</button>') : ''}`
    : `<p>$${priceOf(c.plan)} a month, up to five competitors, cancel anytime.</p>${billing ? `<p><a class="btn" href="${esc(checkoutHref)}">Start the plan</a></p>` : "<p class=\"gap\">Paid plans aren't open yet, so there is nothing to pay.</p>"}
${c.plan === 'bundle' ? '<p class="fine">Partner price applied.</p>' : act('code', `${field({ id: 'code', label: 'Partner code', error: errors.code, attrs: 'autocomplete="off" maxlength="60"' })}<button class="btn alt">Apply code</button>`, 'inline')}`}
</div></div>
${c.status === 'cancelled' || c.cancelAtPeriodEnd ? '' : `<section class="leave"><h2>Cancel</h2><p>${c.status === 'active' ? 'Reports continue until the end of the month you paid for. After that, no more charges.' : c.status === 'past_due' ? "Your plan ends right away and we stop trying to charge the unpaid invoice." : 'Your reports stop right away. There is nothing to pay.'}</p>
${act('cancel', '<div class="field"><label for="reason">What made you leave? (optional)</label><textarea id="reason" name="reason" rows="2" maxlength="500"></textarea></div><button class="btn danger" data-busy="Cancelling…">Cancel now</button>')}</section>`}
${live && c.stripeSubscriptionId && !c.refundedAt ? `<section class="leave"><h2>Refund</h2><p>If your latest charge is 7 days old or less, you get all of it back and your plan ends right away. One refund per account.</p>
${act('refund', '<button class="btn danger" data-busy="Refunding…">Refund and end my plan</button>')}</section>` : ''}
<section class="leave"><h2>Account links</h2><p>Anyone with a link to this page can open your account. If you forwarded one of our emails or shared a link, turn the old ones off. You can always ask for a new link with your email.</p>
${act('revoke', '<button class="btn alt">Turn off older links</button>')}</section></section>`;
}

export const checkout = ({ c, token, open }) => simple('Start your plan', `
<p class="price"><b>$${priceOf(c.plan)}</b> a month</p>
<p>A report on ${c.rivals.length === 1 ? 'your competitor' : `your ${c.rivals.length} competitors`} every Monday, sent to ${esc(c.email)}. You're charged today and then monthly until you cancel, which takes one button on your account page.</p>
${open ? `<form method="post" action="/checkout">${hidden({ t: token })}<button class="btn" data-busy="Opening Stripe…">Continue to secure payment</button></form><p class="fine">Payment happens on Stripe. We never see your card number.</p>`
    : "<p class=\"gap\">Paid plans aren't open yet. You haven't been charged. This page will have the payment button once they open.</p>"}`);

export function privacy({ brand, contact }) {
  return simple('Privacy policy', `<p>Last updated December 28, 2026.</p>
<h2>What we keep about you</h2><p>Your email address, your store's address, the competitors you choose, your reports, how you found us, and what you write to us. If you pay, Stripe handles the card and gives us only an identifier and the state of your subscription. We never see the card number.</p>
<h2>What we don't do</h2><p>We don't sell or rent your data, and there are no advertising or analytics cookies on this site. To limit abuse, we keep a scrambled form of your network address for a few days; it can't be read back as an address.</p>
<h2>Data about other stores</h2><p>${esc(brand)} reads public pages: store catalogs, ad libraries and customer reviews. We don't store the names of people who write reviews.</p>
<h2>Who processes it for us</h2><p>Vercel (hosting), Supabase (database), Resend (email), Stripe (payments), treg and the sources it queries (public store data), and Anthropic, whose AI model helps write report summaries and answer support email. Each gets only what its job needs.</p>
<h2>How long we keep it</h2><p>While you have an account, and up to 90 days after it ends unless you ask us to delete it sooner. Signups that are never confirmed go after about two weeks, and messages to our inbox after 30 days. We keep payment records as long as tax law requires, and a scrambled copy of unsubscribed addresses so we don't write to them again.</p>
<h2>Your choices</h2><p>You can see, correct or delete your data${contact ? ` by writing to <a href="mailto:${esc(contact)}">${esc(contact)}</a>` : ' by replying to any of our emails'}. Every report has an unsubscribe link, and you can cancel from your account page.</p>`);
}

export function terms({ brand, contact }) {
  return simple('Terms of service', `<p>Last updated December 28, 2026.</p>
<h2>The service</h2><p>${esc(brand)} reads public web pages of the stores you name and emails you a weekly report. Reports are prepared by software, including AI, without a person reviewing each one. Check a change at its link before you make a big decision on it.</p>
<h2>What we can't promise</h2><p>Sources change, block access or fail. We say so in the report when it happens, but we can't guarantee that a report catches every change or that every source is available each week. ${esc(brand)} isn't affiliated with Shopify, Meta, Google, or the stores in your reports.</p>
<h2>Trial and price</h2><p>The trial includes a first report and the following Monday's report. It needs no card and never turns into a paid plan by itself. The plan costs $${PRICE.standard} a month, or $${PRICE.bundle} with a valid partner code, charged monthly in advance until you cancel. Taxes may apply.</p>
<h2>Cancelling</h2><p>You can cancel at any time from your account page. If your payments are up to date, reports continue until the end of the month you paid for and you aren't charged again. If a payment is overdue, the plan ends right away. Within 7 days of a charge you can get it back in full, once per account, with the refund button on your account page; your plan then ends right away. Older charges aren't refundable.</p>
<h2>Fair use</h2><p>One account covers one business. Don't resell the reports, overload the site, or use it to harass anyone.</p>
<h2>Liability</h2><p>The service is provided as is. To the extent the law allows, our total liability is limited to what you paid us in the three months before the claim.</p>
<h2>Changes and contact</h2><p>If we change the price or these terms in a way that affects you, we'll email you before it applies.${contact ? ` Questions: <a href="mailto:${esc(contact)}">${esc(contact)}</a>.` : ' For questions, reply to any of our emails.'}</p>`);
}
