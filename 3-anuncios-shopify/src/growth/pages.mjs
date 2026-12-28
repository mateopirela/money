import { config } from '../core/config.mjs';
import { layout } from '../shop/views.mjs';
import { esc, plural } from '../shop/html.mjs';
import { siteName, switches } from '../shop/settings.mjs';
import { HOOKS, MIN_ADS, MIN_ADVERTISERS, MAX_PER_ADVERTISER, takeaways } from './analysis.mjs';
import { RATE, MONTHS, HOLD_DAYS, balance, entries } from './partners.mjs';

export const CSS = `.data{font-size:1rem;margin:0 0 8px}.data td,.data td:first-child{width:auto;vertical-align:middle}.data td:first-child{width:46%}.data td.v{width:64px;font-variant-numeric:tabular-nums;font-weight:600;white-space:nowrap}.data .d{display:block;font-weight:400;color:var(--soft);font-size:.9rem;line-height:1.4}
.data svg{display:block;width:100%;height:14px}.data rect{fill:var(--link)}.data th.mt,.data td.mt{text-align:right;width:96px;padding-right:0;font-variant-numeric:tabular-nums}
.facts{display:grid;grid-template-columns:repeat(3,1fr);gap:0 28px;margin:28px 0 8px}.facts div{border-top:3px solid var(--ink);padding:14px 0 18px}.facts dt{color:var(--soft);font-size:.95rem}.facts dd{margin:0;font-size:2rem;font-weight:800;letter-spacing:-.02em;line-height:1.15}
.list{list-style:none;padding:0;margin:24px 0}.list li{border-top:1px solid var(--line);padding:18px 0}.list a{font-weight:700;font-size:1.2rem}.list p{margin:4px 0 0;color:var(--soft)}
.page li{margin-bottom:10px;max-width:64ch}.code{display:block;overflow-wrap:anywhere;background:#fff;border:1.5px solid #7f8ca5;border-radius:4px;padding:14px;font-weight:600}
@media(max-width:560px){.facts{grid-template-columns:1fr}.facts div{display:flex;justify-content:space-between;align-items:baseline;gap:16px;padding:10px 0}.facts dd{font-size:1.5rem;order:2;white-space:nowrap}
.data tr{display:grid;grid-template-columns:1fr auto;gap:4px 12px}.data td,.data td:first-child{width:auto}.data td.b{grid-column:1/-1;order:3}.data td.mt{grid-column:1/-1;order:4;text-align:left;width:auto;color:var(--soft)}.data td.mt::before{content:attr(data-l) ": "}.data td.v{text-align:right;width:auto}}`;
const sheet = '<link rel="stylesheet" href="/ideas/growth.css">';
const abs = (p) => config().publicUrl + p;
export const longDate = (iso) => new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(iso));
const cap = (s) => s[0].toUpperCase() + s.slice(1);
// `<` escapado: el JSON va dentro de <script>
const jsonLd = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const wrap = (inner, cls = 'narrow') => `${sheet}<div class="page"><div class="wrap ${cls}">${inner}</div></div>`;
const bar = (pct) => `<svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect width="${Number(pct)}" height="10"/></svg>`;
const table = (caption, rows, last) => `<table class="data"><caption class="skip">${esc(caption)}</caption><thead><tr><th scope="col">${esc(caption)}</th><th scope="col">Share</th><th scope="col"></th>${last ? `<th scope="col" class="mt">${esc(last)}</th>` : ''}</tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.label)}${r.desc ? `<span class="d">${esc(r.desc)}</span>` : ''}</td><td class="v">${Number(r.pct)}%</td><td class="b">${bar(r.pct)}</td>${last ? `<td class="mt" data-l="${esc(last)}">${esc(r.last ?? 'n/a')}</td>` : ''}</tr>`).join('')}</tbody></table>`;

export const nicheTitle = (n) => `${cap(n.one || n.name)} ads on Meta: formats, hooks and how long they run`;
export const nicheSummary = (n, r) => `We read ${r.sample} live US ads from ${r.advertisers} ${n.one || n.name} advertisers. ${r.formats.video.pct}% are video only, ${r.formats.image.pct}% are images only, and the median ad has run for ${r.medianDays} days.`;

export function nichePage({ niche: n, report: r }, all) {
  const url = abs(`/ideas/${n.slug}`), title = nicheTitle(n), others = all.filter((x) => x.niche.slug !== n.slug);
  const avg = (f) => Math.round(others.reduce((s, x) => s + f(x.report), 0) / others.length);
  const hooks = HOOKS.map(([key, label, desc]) => ({ ...r.hooks.find((h) => h.key === key), key, label, desc })).filter((h) => h.count >= 2).sort((a, b) => (a.key === 'plain') - (b.key === 'plain') || b.count - a.count);
  const rare = r.sample - hooks.reduce((s, h) => s + h.count, 0);
  const sample = switches().samples.on;
  return layout({ path: `/ideas/${n.slug}`, title: `${title} | ${siteName()}`, description: nicheSummary(n, r), body: wrap(`
<p class="small"><a href="/ideas">All reports</a></p>
<h1>${esc(title)}</h1>
<p class="lede">${esc(nicheSummary(n, r))}</p>
<p class="small soft">Sampled ${esc(longDate(r.sampledAt))}. <a href="#method">How we did it</a>, and what these numbers cannot tell you.</p>
<dl class="facts"><div><dt>Still running after 60 days</dt><dd>${r.longRun}%</dd></div><div><dt>Mention an offer</dt><dd>${r.offerPct}%</dd></div><div><dt>Mention a guarantee</dt><dd>${r.guaranteePct}%</dd></div></dl>
<h2>What stands out</h2><ul>${takeaways(r).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
<h2>How ${esc(n.one || n.name)} ads open</h2><p>We put each ad in one group, from its first lines. Those are what people see before “See more”.</p>
${table('Opening', hooks.map((h) => ({ ...h, last: h.medianDays === null ? 'too few' : `${h.medianDays} days` })), 'Median time live')}
${rare ? `<p class="small soft">${plural(rare, 'more ad')} opened in a way that only appeared once, so ${rare === 1 ? 'it is' : 'they are'} not listed.</p>` : ''}
<h2>Image or video</h2>${table('Format', [['Video only', 'video'], ['Images only', 'image'], ['Mix of both', 'both'], ['Could not tell', 'unknown']].filter(([, k]) => r.formats[k].count).map(([label, k]) => ({ label, pct: r.formats[k].pct })))}
${r.medianDaysImage !== null && r.medianDaysVideo !== null ? `<p>Median time live: ${r.medianDaysImage} days for image ads and ${r.medianDaysVideo} days for video ads.</p>` : ''}
<h2>How long the ads have been live</h2>${table('Time live', r.buckets)}
${others.length >= 2 ? `<h2>Compared with other niches</h2><p>Across the other ${others.length} niches we track, ${avg((x) => x.formats.image.pct)}% of ads are images only (${r.formats.image.pct}% here), ${avg((x) => x.offerPct)}% mention an offer (${r.offerPct}% here) and ${avg((x) => x.longRun)}% have been live for 60 days or more (${r.longRun}% here).</p>` : ''}
<h2>Doubts worth answering in a ${esc(n.one || n.name)} ad</h2><p>These come from us, not from the sample. Check them against your own reviews: the doubt your buyers repeat most is the one to answer first.</p>
<ul>${n.doubts.map((d) => `<li>${esc(d)}</li>`).join('')}</ul><p class="notice">${esc(n.careful)}</p>
<h2 id="method">How we did it</h2>
<p>We searched the public Meta Ad Library for ${plural(n.queries.length, 'phrase')} (${esc(n.queries.map((q) => `“${q}”`).join(', '))}) among active ads shown in the United States. That returned ${r.collected} results. We removed duplicates and off-topic ads, and kept at most ${MAX_PER_ADVERTISER} ads per advertiser so that one large brand could not decide the result. ${r.sample} ads were left. Software sorted them by wording, so a few will sit in the wrong group. We do not publish a report with fewer than ${MIN_ADS} ads or ${MIN_ADVERTISERS} advertisers.</p>
<p>Limits: the search shows ads with the most impressions first, so large spenders are over-represented. Only live ads appear, so ads that failed and were stopped are missing. We cannot see spend or sales. With a sample this size, treat gaps of under 15 points as noise.</p>
<h2>See two ads for your own store</h2><p>We make static ads for Shopify stores from their real reviews, with the source next to every claim. We are a new company, so judge us on the work: the first two are free.</p>
<p><a class="btn" href="/${sample ? 'free' : ''}?src=ideas-${n.slug}">${sample ? 'Get 2 free ads' : 'See how it works'}</a></p>
${others.length ? `<h2>Other reports</h2><p>${others.map((x) => `<a href="/ideas/${x.niche.slug}">${esc(cap(x.niche.name))}</a>`).join(', ')}</p>` : ''}
${jsonLd({ '@context': 'https://schema.org', '@type': 'Dataset', name: title, description: nicheSummary(n, r), url, dateModified: r.sampledAt, temporalCoverage: r.sampledAt.slice(0, 10), spatialCoverage: 'United States', isAccessibleForFree: true, creator: { '@type': 'Organization', name: siteName(), url: abs('/') }, measurementTechnique: 'Keyword search of active ads in the Meta Ad Library, deduplicated and classified by wording',
    variableMeasured: [['Ads sampled', r.sample], ['Advertisers', r.advertisers], ['Video-only ads (%)', r.formats.video.pct], ['Image-only ads (%)', r.formats.image.pct], ['Median days live', r.medianDays]].map(([name, value]) => ({ '@type': 'PropertyValue', name, value })) })}`) });
}
export function ideasIndex(all) {
  return layout({ path: '/ideas', title: `What stores run on Meta, by niche | ${siteName()}`, description: 'Data reports on live Meta ads for ecommerce niches: image or video, how ads open and how long they run. Aggregate numbers, dated, with the method.', body: wrap(`
<h1>What stores run on Meta, by niche</h1><p class="lede">Each report reads live US ads in one niche and counts how they open, which format they use and how long they have been running.</p>
${all.length ? `<ul class="list">${all.map(({ niche: n, report: r }) => `<li><a href="/ideas/${n.slug}">${esc(cap(n.name))}</a><p>${esc(nicheSummary(n, r))} Sampled ${esc(longDate(r.sampledAt))}.</p></li>`).join('')}</ul><p class="small soft">Every report shows its sample size and its limits. New ones by <a href="/ideas/feed.xml">RSS</a>.</p>` : '<p>The first report is not ready. We only publish one when the sample is large enough to say something.</p>'}`) });
}
export function feed(all) {
  const x = (s) => esc(s);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${x(siteName())}: ads by niche</title><link>${x(abs('/ideas'))}</link><description>Data reports on live Meta ads for ecommerce niches</description><language>en-us</language>${[...all].sort((a, b) => b.report.sampledAt.localeCompare(a.report.sampledAt)).map(({ niche: n, report: r }) => `<item><title>${x(nicheTitle(n))}</title><link>${x(abs(`/ideas/${n.slug}`))}</link><guid isPermaLink="false">${n.slug}-${r.sampledAt.slice(0, 10)}</guid><pubDate>${new Date(r.sampledAt).toUTCString()}</pubDate><description>${x(nicheSummary(n, r))}</description></item>`).join('')}</channel></rss>`;
}

const ERR = { name: 'Tell us your name.', email: 'That email address does not look right.', website: 'Enter your website, for example yoursite.com.', terms: 'You need to accept the partner terms.', busy: 'Too many sign-ups right now. Please try again tomorrow.', mail: 'We could not send the email. Please try again later.' };
export function partnersPage({ error, v = {} } = {}) {
  const { on } = switches().mail, field = (id, label, type, auto) => `<div class="row"><label for="${id}">${label}</label><input id="${id}" name="${id}" type="${type}" autocomplete="${auto}" required maxlength="200" value="${esc(v[id])}"></div>`;
  return layout({ path: '/partners', title: `Partner program | ${siteName()}`, description: `For Meta ads freelancers and agencies: ${RATE * 100}% of what each Shopify store you refer pays, for ${MONTHS} months.`, body: wrap(`
<h1>For people who run Meta ads for stores</h1>
<p class="lede">Send us a Shopify store that needs static ads. You get ${RATE * 100}% of what it pays us for ${MONTHS} months.</p>
<p>That is $29.80 on a $149 order, or $79.80 a month on the $399 plan. We are a new company, so we have no partner earnings to quote. Try the two free ads on a store of yours before you recommend us.</p>
<h2>Sign up</h2>${error ? `<p class="error" role="alert">${esc(ERR[error] || ERR.mail)}</p>` : ''}
${on ? `<form class="panel" method="post" action="/partners">${field('name', 'Your name or agency', 'text', 'organization')}${field('email', 'Email', 'email', 'email')}${field('website', 'Website', 'text', 'url')}
<div class="hp" aria-hidden="true"><label>Leave this empty <input type="text" name="company_fax" tabindex="-1" autocomplete="off"></label></div>
<label class="check"><input type="checkbox" name="terms" value="yes" required><span>I accept the partner terms below, and I will say that I earn a commission wherever I share my link.</span></label>
<button class="btn" type="submit" data-busy="Sending">Email me my link</button></form>` : '<p class="notice">Sign-ups open when our email is running. We confirm every address before we activate a link.</p>'}
<h2>Partner terms</h2><ul>
<li><strong>Commission.</strong> ${RATE * 100}% of what a referred store pays us, after refunds, for ${MONTHS} months from its first payment. A store counts as yours if its first request to us, for the free ads or an order, is made from the same browser within 30 days of opening your link. If a store uses links from two partners, the last one counts.</li>
<li><strong>When it is owed.</strong> Each commission becomes payable ${HOLD_DAYS} days after the store pays. A refund cancels the commission for that amount. If we had already paid you, it comes off your next balance.</li>
<li><strong>Tell people.</strong> US rules require you to disclose that you are paid. Put it next to the link, in plain words, such as “I earn a commission if you buy through this link”. “Affiliate link” on its own is not clear enough. If a client pays you to manage its ads, tell that client directly.</li>
<li><strong>Not for your own store.</strong> Orders from your own store, email or company domain do not earn a commission.</li>
<li><strong>Honest promotion only.</strong> No spam, no bulk email, no fake reviews, no ads that pretend to be us, no promised results. We close accounts that do this, and unpaid commissions from those sales are canceled.</li>
<li><strong>Taxes.</strong> You are responsible for your own. We may need a tax form before we can pay you.</li></ul>`) });
}
export const partnerSent = () => layout({ title: `Check your email | ${siteName()}`, body: wrap('<h1>Check your email</h1><p class="lede">If the address is right, your private partner page is on its way. Open the link in it to activate your account.</p>') });
const usd = (c) => `${c < 0 ? '-' : ''}$${(Math.abs(c) / 100).toFixed(2)}`;
export function partnerDashboard(p) {
  const b = balance(p.id), list = entries(p.id), KIND = { earn: 'Commission', reversal: 'Refund adjustment', payout: 'Paid to you' };
  return layout({ title: `Your partner page | ${siteName()}`, body: wrap(`
<h1>Your partner page</h1><p class="soft">Private: anyone with this address can see it.</p>
${p.status === 'blocked' ? '<p class="error">This account is closed.</p>' : `<h2>Your link</h2><span class="code">${esc(abs(`/r/${p.code}`))}</span><p class="small soft">Next to it, write something like: “I earn a commission if you buy through this link.”</p>`}
<dl class="facts"><div><dt>Payable now</dt><dd>${usd(b.owedCents)}</dd></div><div><dt>In the ${HOLD_DAYS}-day wait</dt><dd>${usd(b.pendingCents)}</dd></div><div><dt>Paid so far</dt><dd>${usd(b.paidCents)}</dd></div></dl>
<p>${plural(b.stores, 'store')} referred by you ${b.stores === 1 ? 'has' : 'have'} paid us.</p>
${list.length ? `<h2>Activity</h2><table><thead><tr><th scope="col">What</th><th scope="col">Date</th><th scope="col">Amount</th></tr></thead><tbody>${list.map((e) => `<tr><td>${KIND[e.kind]}</td><td>${esc(longDate(e.created_at))}</td><td class="nums">${usd(e.kind === 'payout' ? -e.cents : e.cents)}</td></tr>`).join('')}</tbody></table>` : ''}`) });
}
export const unsubPage = (domain, token) => layout({ title: `Stop our emails | ${siteName()}`, body: wrap(`<h1>Stop our emails</h1><p class="lede">We will not write to ${esc(domain)} again, at any address.</p><form method="post" action="/u/${esc(token)}"><button class="btn" type="submit">Stop all email</button></form>`) });
export const unsubDone = (domain) => layout({ title: `Done | ${siteName()}`, body: wrap(`<h1>Done</h1><p class="lede">${esc(domain)} is on our do-not-contact list. You will not hear from us again.</p>`) });
export const plainPage = (title, text) => layout({ title: `${title} | ${siteName()}`, body: wrap(`<h1>${esc(title)}</h1><p class="lede">${esc(text)}</p>`) });
