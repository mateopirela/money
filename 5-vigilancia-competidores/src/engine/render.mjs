// Presentación pura del informe: correo (tablas y CSS en línea) y fragmento web (clases rp-).
// Todo texto se escapa aquí, venga de donde venga, y solo salen enlaces https.
import { esc, safeUrl } from '../core/util.mjs';

const C = { ink: '#3a0d19', soft: '#6d4a50', line: '#ecdcd2', bg: '#fbf3e6', card: '#ffffff', brand: '#b42c10', tint: '#ffefc4', high: '#b42c10', mid: '#8a5a00', low: '#6d4a50' };
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const LEVEL = { 3: ['Act on this', C.high], 2: ['Worth knowing', C.mid], 1: ['Minor', C.low] };
const EMAIL_CHANGES = 4;

const weekLabel = (w) => new Date(`${w}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const money = (n) => (n === null || n === undefined ? null : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`);
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const link = (u) => { const s = safeUrl(u); return s === '#' ? null : s; };
/** Enlaces de gestión propios: en local pueden ser http; fuera de eso, solo https o mailto. */
const ownLink = (u) => (/^(https:|mailto:|http:\/\/(localhost|127\.0\.0\.1)[:/])/i.test(String(u || '')) ? String(u) : null);

function statRows(r) {
  const s = r.stats; const na = 'not available';
  return [
    ['Products', s.products ?? na], ['Median starting price', money(s.medianPrice) ?? na],
    ['Active Meta ads', s.metaAds ?? na], ['Active Google ads', s.googleAds ?? na],
    ['Trustpilot', s.trustScore ? `${s.trustScore}${s.reviewCount ? ` (${s.reviewCount.toLocaleString('en-US')} review${s.reviewCount === 1 ? '' : 's'})` : ''}` : na],
  ];
}
const statLine = (r) => {
  const s = r.stats;
  return [s.products !== null && `${s.products} products`, s.metaAds !== null && `${s.metaAds} Meta ads`, s.googleAds !== null && `${s.googleAds} Google ads`,
    s.trustScore && `Trustpilot ${s.trustScore}${s.reviewCount ? ` from ${s.reviewCount.toLocaleString('en-US')} reviews` : ''}`].filter(Boolean).join(' · ');
};
const allGaps = (report) => [...(report.gaps || []), ...report.rivals.flatMap((r) => r.gaps)];
function intro(report) {
  const names = report.rivals.map((r) => r.name);
  if (report.blind) return 'Our data sources failed for every competitor you follow. That is a problem on our side, not a sign that nothing changed. The next report will compare against the last good data.';
  if (report.quiet) return `We checked ${listOf(names)} and found nothing that should change your plans this week.`;
  if (report.baseline) return `This first report shows where ${listOf(names)} ${names.length === 1 ? 'stands' : 'stand'} today. From next week, you'll see only what changed.`;
  const fresh = report.rivals.filter((r) => r.isFirst).map((r) => r.name);
  return `What changed at ${listOf(names)} since your last report.${fresh.length ? ` ${listOf(fresh)} ${fresh.length === 1 ? 'is' : 'are'} new here, so ${fresh.length === 1 ? 'that section is a starting point' : 'those sections are starting points'}.` : ''}`;
}
const listOf = (xs) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const emptyText = (r) => (r.gaps.length ? 'Nothing new in the sources we could read.' : r.isFirst ? 'No long-running ads, new ads or recurring complaints to report yet.' : 'No changes worth mentioning this week.');

export function subjectOf(report) {
  const s = oneLine(report.headline);
  const chars = [...s];
  return chars.length > 90 ? `${chars.slice(0, 89).join('').replace(/\s+\S*$/, '')}…` : s;
}

// ---------- correo ----------
const td = (html, style = '') => `<tr><td style="${FONT}${style}">${html}</td></tr>`;
const a = (href, text, style = '') => `<a href="${esc(href)}" style="color:${C.brand};text-decoration:underline;${style}">${text}</a>`;
const card = (inner, bg = C.card) => `<tr><td style="padding:0 0 12px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${bg};border:1px solid ${C.line};border-radius:8px"><tr><td class="pad" style="padding:22px 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${inner}</table></td></tr></table></td></tr>`;

function changeEmail(c) {
  const [label, color] = LEVEL[c.severity] || LEVEL[1];
  const u = link(c.url);
  return td(`<div style="font-size:12px;line-height:16px;color:${color};font-weight:600">${label}</div>
<div style="font-size:16px;line-height:22px;color:${C.ink};font-weight:600;padding-top:2px">${esc(c.title)}</div>
<div style="font-size:14px;line-height:21px;color:${C.soft};padding-top:3px">${esc(c.evidence)}${u ? ` ${a(u, 'See it')}` : ''}</div>`, `padding:14px 0 0;word-break:break-word`);
}
function rivalEmail(r) {
  const top = r.changes.slice(0, EMAIL_CHANGES); const more = r.changes.length - top.length;
  const near = (r.isFirst ? r.closest || [] : []).slice(0, 3);
  return card([
    td(`<h2 style="margin:0;font-size:19px;line-height:25px;color:${C.ink};font-weight:700">${esc(r.name)}</h2>`),
    statLine(r) ? td(esc(statLine(r)), `font-size:13px;line-height:19px;color:${C.soft};padding:3px 0 0`) : '',
    r.positioning && r.isFirst ? td(`${esc(r.positioning.text)}`, `font-size:15px;line-height:22px;color:${C.ink};padding:12px 0 0`) : '',
    ...top.map(changeEmail),
    top.length ? '' : td(esc(emptyText(r)), `font-size:14px;line-height:21px;color:${C.soft};padding:12px 0 0`),
    more > 0 ? td(`And ${more} more.`, `font-size:13px;line-height:19px;color:${C.soft};padding:14px 0 0`) : '',
    near.length ? td(`<div style="font-size:14px;line-height:20px;font-weight:600;color:${C.ink};padding-bottom:4px">Similar products by name: your starting price, then theirs</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${near.map((n) => `<tr><td style="${FONT}font-size:14px;line-height:19px;color:${C.ink};padding:7px 10px 7px 0;border-top:1px solid ${C.line}">${esc(n.own.title)}<br><span style="color:${C.soft}">${esc(n.rival.title)}</span></td><td align="right" valign="top" style="${FONT}font-size:14px;line-height:19px;color:${C.ink};padding:7px 0;border-top:1px solid ${C.line};white-space:nowrap">${money(n.own.price)}<br><span style="color:${C.soft}">${money(n.rival.price)}</span></td></tr>`).join('')}</table>`, 'padding:18px 0 0') : '',
  ].join(''));
}

/** Correo semanal. El asunto sale del titular, en una sola línea. */
export function renderReportEmail(report, { brand, manageUrl, unsubscribeUrl, postalAddress, upgradeUrl } = {}) {
  const subject = subjectOf(report);
  const gaps = allGaps(report);
  const actions = report.actions || [];
  const week = `Week of ${weekLabel(report.week)}`;
  const manage = ownLink(manageUrl); const unsub = ownLink(unsubscribeUrl); const upgrade = ownLink(upgradeUrl);
  const watchUrl = report.watch && link(report.watch.url);
  const body = [
    td(`<span style="font-weight:700;color:${C.brand}">${esc(brand)}</span><span style="color:${C.soft}"> &nbsp;${esc(week)}</span>`, 'font-size:14px;line-height:20px;padding:0 4px 14px'),
    td(`<h1 class="h1" style="margin:0;font-size:27px;line-height:34px;color:${C.ink};font-weight:700">${esc(report.headline)}</h1>`, 'padding:0 4px 10px;word-break:break-word'),
    td(esc(intro(report)), `font-size:16px;line-height:24px;color:${C.soft};padding:0 4px 20px`),
    report.quiet && report.watch ? card(td(`<h2 style="margin:0 0 6px;font-size:17px;line-height:23px;color:${C.ink}">The one thing worth watching</h2>`) + td(`${esc(report.watch.text)}${watchUrl ? ` ${a(watchUrl, 'See it')}` : ''}`, `font-size:15px;line-height:23px;color:${C.ink};word-break:break-word`), C.tint) : '',
    actions.length ? card(td(`<h2 style="margin:0;font-size:19px;line-height:25px;color:${C.ink}">What to do this week</h2>`) + actions.map((x, i) => `<tr><td style="padding:14px 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="30" valign="top" style="${FONT}font-size:16px;line-height:22px;font-weight:700;color:${C.brand}">${i + 1}.</td><td style="${FONT}word-break:break-word"><div style="font-size:16px;line-height:22px;font-weight:600;color:${C.ink}">${esc(x.title)}</div><div style="font-size:14px;line-height:21px;color:${C.soft};padding-top:3px">${esc(x.why)}</div></td></tr></table></td></tr>`).join(''), C.tint) : '',
    ...(report.quiet || report.blind ? [] : report.rivals.map(rivalEmail)),
    gaps.length ? card(td(`<h2 style="margin:0 0 4px;font-size:16px;line-height:22px;color:${C.ink}">What we couldn't check</h2>`) + gaps.map((g) => td(esc(g), `font-size:14px;line-height:21px;color:${C.soft};padding:6px 0 0`)).join('')) : '',
    upgrade ? `<tr><td align="center" style="padding:12px 0 20px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${C.brand}" style="border-radius:6px"><a href="${esc(upgrade)}" style="${FONT}display:inline-block;padding:13px 24px;font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">Keep getting these reports</a></td></tr></table></td></tr>` : '',
    td(`Prices, ads and reviews come from public pages and ad libraries, read on or after ${esc(weekLabel(report.week))}. Prices are in each store's default currency.<br><br>${[manage && a(manage, 'Manage competitors or cancel'), unsub && a(unsub, 'Unsubscribe')].filter(Boolean).join(' &nbsp;·&nbsp; ')}${postalAddress ? `<br><br>${esc(brand)}, ${esc(postalAddress)}` : ''}`, `font-size:12px;line-height:19px;color:${C.soft};padding:10px 4px 0`),
  ].join('\n');
  const pre = actions[0]?.title || report.watch?.text || intro(report);
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${esc(subject)}</title>
<style>@media (max-width:480px){.pad{padding:18px 16px !important}.h1{font-size:23px !important;line-height:29px !important}}</style></head>
<body style="margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all">${esc([...oneLine(pre)].slice(0, 140).join(''))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.bg}"><tr><td align="center" style="padding:24px 12px 32px">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;margin:0 auto;text-align:left">
${body}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table></body></html>`;

  const lines = [`${brand} | ${week}`, '', report.headline, '', intro(report), ''];
  if (report.quiet && report.watch) lines.push('THE ONE THING WORTH WATCHING', report.watch.text, ...(watchUrl ? [watchUrl] : []), '');
  if (actions.length) lines.push('WHAT TO DO THIS WEEK', ...actions.flatMap((x, i) => [`${i + 1}. ${x.title}`, `   ${x.why}`, '']));
  if (!report.quiet && !report.blind) {
    for (const r of report.rivals) {
      lines.push(r.name.toUpperCase(), ...(statLine(r) ? [statLine(r)] : []), ...(r.isFirst && r.positioning ? [r.positioning.text] : []));
      for (const c of r.changes.slice(0, EMAIL_CHANGES)) lines.push(`- ${c.title}`, `  ${c.evidence}`, ...(link(c.url) ? [`  ${link(c.url)}`] : []));
      if (!r.changes.length) lines.push(emptyText(r));
      if (r.isFirst) for (const n of (r.closest || []).slice(0, 3)) lines.push(`- Similar by name: your ${n.own.title} from ${money(n.own.price)}, their ${n.rival.title} from ${money(n.rival.price)}.`);
      lines.push('');
    }
  }
  if (gaps.length) lines.push("WHAT WE COULDN'T CHECK", ...gaps.map((g) => `- ${g}`), '');
  if (upgrade) lines.push(`Keep getting these reports: ${upgrade}`, '');
  lines.push("Prices are in each store's default currency.", ...(manage ? [`Manage competitors or cancel: ${manage}`] : []), ...(unsub ? [`Unsubscribe: ${unsub}`] : []), ...(postalAddress ? [`${brand}, ${postalAddress}`] : []));
  return { subject, html, text: `${lines.join('\n')}\n` };
}

// ---------- página ----------
const CSS = `
.rp-root{color:${C.ink};font:16px/1.55 Gabarito,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;max-width:920px;margin:0 auto;overflow-wrap:anywhere}
.rp-root *{box-sizing:border-box}.rp-root a{color:${C.brand}}.rp-root a:focus-visible,.rp-root summary:focus-visible{outline:2px solid ${C.brand};outline-offset:2px}
.rp-week{color:${C.soft};font-size:14px;margin:0 0 8px}.rp-h1{font-size:clamp(28px,4.4vw,40px);line-height:1.2;margin:0 0 12px;text-wrap:balance}.rp-intro{color:${C.soft};font-size:18px;margin:0 0 28px;max-width:62ch}
.rp-do{background:${C.tint};border-radius:10px;padding:24px 26px;margin:0 0 32px}.rp-h2{font-size:21px;line-height:1.3;margin:0 0 4px}.rp-do ol{margin:0;padding:0 0 0 24px}.rp-do li{padding:12px 0 0 6px}.rp-do li::marker{font-weight:700;color:${C.brand}}.rp-do p{margin:2px 0 0;max-width:66ch}
.rp-scroll{overflow-x:auto;margin:0 0 36px}.rp-table{border-collapse:collapse;width:100%;min-width:560px;font-size:16px}.rp-table th,.rp-table td{text-align:right;padding:10px 0 10px 16px;border-bottom:1px solid ${C.line};font-variant-numeric:tabular-nums;vertical-align:top;overflow-wrap:normal}.rp-table th:first-child,.rp-table td:first-child{text-align:left;padding-left:0}.rp-table thead th{color:${C.soft};font-weight:600;font-size:14px}.rp-you{background:${C.tint}}.rp-na{color:${C.soft}}
.rp-rival{border-top:2px solid ${C.ink};padding:20px 0 0;margin:0 0 40px}.rp-pos{margin:4px 0 0;max-width:66ch}.rp-change{padding:18px 0 0}.rp-level{font-size:14px;font-weight:600}.rp-l3{color:${C.high}}.rp-l2{color:${C.mid}}.rp-l1{color:${C.low}}.rp-h3{font-size:18px;line-height:1.35;margin:1px 0 2px}.rp-ev{color:${C.soft};margin:0;max-width:68ch}
.rp-root details{margin:8px 0 0;font-size:16px}.rp-root summary{cursor:pointer;width:fit-content;color:${C.brand};padding:4px 32px 4px 0}.rp-items{list-style:none;margin:4px 0 0;padding:0}.rp-items li{display:flex;justify-content:space-between;gap:16px;padding:7px 0;border-bottom:1px solid ${C.line}}.rp-items span:last-child{white-space:nowrap;font-variant-numeric:tabular-nums}
.rp-gaps{color:${C.soft};font-size:16px}.rp-gaps .rp-h2{font-size:18px;color:${C.ink}}.rp-gaps ul{padding-left:20px;margin:6px 0 0}.rp-src{color:${C.soft};font-size:14px;margin:28px 0 0}`;

const itemValue = (i) => (i.before !== undefined ? `${money(i.before)} to ${money(i.after)}` : i.price !== undefined ? money(i.price) : i.startDate || '');
function changePage(c) {
  const u = link(c.url); const lvl = LEVEL[c.severity] ? c.severity : 1; const items = c.items || [];
  return `<article class="rp-change"><div class="rp-level rp-l${lvl}">${LEVEL[lvl][0]}</div><h3 class="rp-h3">${esc(c.title)}</h3><p class="rp-ev">${esc(c.evidence)}${u ? ` <a href="${esc(u)}" rel="nofollow noopener" target="_blank">See it</a>` : ''}</p>${items.length > 1 ? `<details><summary>Show ${c.itemCount > items.length ? `${items.length} of ${c.itemCount}` : `all ${items.length}`}</summary><ul class="rp-items">${items.map((i) => { const h = link(i.url); const t = esc(i.title); return `<li><span>${h ? `<a href="${esc(h)}" rel="nofollow noopener" target="_blank">${t}</a>` : t}</span><span>${esc(itemValue(i))}</span></li>`; }).join('')}</ul></details>` : ''}</article>`;
}
/** Fragmento para incrustar en la web. Lleva su propio <style> con todo bajo .rp-root. */
export function renderReportPage(report, { brand } = {}) {
  const gaps = allGaps(report); const own = report.own;
  const cols = [...(own ? [{ name: 'Your store', stats: own.stats, you: true }] : []), ...report.rivals];
  const cell = (v) => `${v === 'not available' ? '<span class="rp-na">not available</span>' : esc(v)}`;
  const rows = cols.map((c) => ({ c, v: statRows(c) }));
  const watchUrl = report.watch && link(report.watch.url);
  return `<section class="rp-root"><style>${CSS}</style>
<p class="rp-week">Week of ${esc(weekLabel(report.week))}</p><h1 class="rp-h1">${esc(report.headline)}</h1><p class="rp-intro">${esc(intro(report))}</p>
${report.quiet && report.watch ? `<div class="rp-do"><h2 class="rp-h2">The one thing worth watching</h2><p>${esc(report.watch.text)}${watchUrl ? ` <a href="${esc(watchUrl)}" rel="nofollow noopener" target="_blank">See it</a>` : ''}</p></div>` : ''}
${report.actions?.length ? `<div class="rp-do"><h2 class="rp-h2">What to do this week</h2><ol>${report.actions.map((x) => `<li><strong>${esc(x.title)}</strong><p>${esc(x.why)}</p></li>`).join('')}</ol></div>` : ''}
${rows.length ? `<h2 class="rp-h2">Side by side</h2><div class="rp-scroll" tabindex="0" role="region" aria-label="Side by side"><table class="rp-table"><thead><tr><th scope="col">Store</th>${rows[0].v.map(([k]) => `<th scope="col">${esc(k)}</th>`).join('')}</tr></thead><tbody>${rows.map(({ c, v }) => `<tr${c.you ? ' class="rp-you"' : ''}><td><strong>${esc(c.name)}</strong></td>${v.map(([k, x]) => `<td>${c.you && /ads/.test(k) ? '<span class="rp-na">not tracked</span>' : cell(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : ''}
${report.blind ? '' : report.rivals.map((r) => `<section class="rp-rival"><h2 class="rp-h2">${esc(r.name)}</h2>${r.positioning ? `<p class="rp-pos">${esc(r.positioning.text)}</p>` : ''}${r.changes.map(changePage).join('') || `<p class="rp-ev">${esc(emptyText(r))}</p>`}${r.closest?.length ? `<details><summary>Similar products by name: your starting price, then theirs</summary><ul class="rp-items">${r.closest.map((n) => `<li><span>${esc(n.own.title)}<br>${esc(n.rival.title)}</span><span>${money(n.own.price)}<br>${money(n.rival.price)}</span></li>`).join('')}</ul></details>` : ''}</section>`).join('\n')}
${gaps.length ? `<div class="rp-gaps"><h2 class="rp-h2">What we couldn't check</h2><ul>${gaps.map((g) => `<li>${esc(g)}</li>`).join('')}</ul></div>` : ''}
<p class="rp-src">${brand ? `Compiled by ${esc(brand)} from` : 'From'} public store pages, the Meta Ad Library, Google's Ads Transparency Center and Trustpilot. Prices are in each store's default currency, and medians leave out bundles, gift cards and merchandise when there's enough left to compare.</p></section>`;
}
