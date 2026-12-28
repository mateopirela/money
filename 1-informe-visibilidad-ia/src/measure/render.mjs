// El informe entero en una página HTML sin peticiones externas ni scripts. Todo texto ajeno pasa por esc().
import { PRICES } from '../config.mjs';

export const esc = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pct = (x) => (x > 0 && x < 0.01 ? '<1%' : `${Math.round(x * 100)}%`);
const s = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }); };
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : null);
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Color de la agencia solo si se lee bien sobre blanco (4,5:1). */
const accentOf = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') && 1.05 / (luminance(c) + 0.05) >= 4.5 ? c : '#0a6b52');
const logoOf = (u) => (/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(u || '') ? u : null);

const CSS = `
:root{--you:#0a6b52;--ink:#16211d;--soft:#55625c;--line:#d5dcd8;--pale:#e6ebe8;--wash:#f4f7f5;--other:#8b9791;--warn:#8a4b00;color-scheme:light}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:#fff;color:var(--ink);font:17px/1.55 "Avenir Next",Avenir,"Segoe UI Variable Text","Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{max-width:960px;margin:0 auto;padding:0 32px 64px}
.top{display:flex;justify-content:space-between;gap:24px;align-items:center;padding:22px 0;border-bottom:1px solid var(--line);color:var(--soft);font-size:15px}
.top b{color:var(--ink);font-size:17px}.top img{max-height:40px;max-width:200px;display:block}
.top span{text-align:right}
h1,h2,h3{line-height:1.15;margin:0;text-wrap:balance;font-weight:700;letter-spacing:-.015em;overflow-wrap:anywhere}
h1{font-size:clamp(34px,6.2vw,62px);line-height:1.04;letter-spacing:-.032em;max-width:17ch}
h1 em{font-style:normal;color:var(--you)}
h2{font-size:clamp(25px,3.4vw,33px);max-width:26ch}
h3{font-size:19px;letter-spacing:-.005em}
p{margin:0;max-width:66ch;overflow-wrap:anywhere}
.lead{font-size:19px;color:var(--soft);margin-top:20px}
.lead strong{color:var(--ink)}
.hero{padding:56px 0 40px}
section{padding:44px 0 0}
section>h2+p{margin-top:12px;color:var(--soft)}
.key{display:flex;flex-wrap:wrap;gap:8px 22px;margin:0 0 14px;padding:0;list-style:none;font-size:14px;color:var(--soft)}
.key li{display:flex;align-items:center;gap:8px}
.c{display:inline-block;width:var(--c,20px);height:var(--c,20px);border-radius:4px;background:var(--pale);flex:none}
.c.m{background:var(--you)}
.c.u{background:repeating-linear-gradient(135deg,var(--you) 0 2px,#fff 2px 5px);box-shadow:inset 0 0 0 1px var(--you)}
.c.x{background:#fff;box-shadow:inset 0 0 0 1px var(--line)}
.grid{width:100%;border-collapse:collapse;margin-top:4px}
.grid th,.grid td{padding:11px 0;border-top:1px solid var(--line);text-align:left;vertical-align:middle;font-weight:400}
.grid thead th{border-top:0;font-size:14px;color:var(--soft);padding:0 0 8px;vertical-align:bottom}
.grid tbody th{padding-right:24px;line-height:1.35;font-size:16px}
.grid td+td,.grid thead th+th+th{padding-left:20px}
.cells{display:flex;gap:3px}
.grid .n,.bars .n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
.grid .n{font-weight:600;padding-left:16px}
.sum td,.sum th{border-top:2px solid var(--ink)!important;font-weight:700!important}
.bars{width:100%;border-collapse:collapse;margin-top:22px}
.bars th,.bars td{padding:9px 0;text-align:left;font-weight:400;vertical-align:middle}
.bars th{width:38%;padding-right:20px;line-height:1.3;font-size:16px;overflow-wrap:anywhere}
.bars small{display:block;color:var(--soft);font-size:14px}
.bars .n{width:138px;padding-left:16px}
.bars .n b{font-size:18px}
.bars .n small{display:block}
.grid small.u{display:block;font-size:13px;font-weight:400;color:var(--soft)}
.tag{display:inline-block;margin-left:8px;padding:1px 8px;border-radius:99px;background:var(--wash);border:1px solid var(--line);font-size:13px;font-weight:600;letter-spacing:0;vertical-align:2px;white-space:nowrap}
.bars svg{display:block;width:100%;height:24px;overflow:visible}
.fixes h3{margin-top:30px}.fixes p{margin-top:8px}.fixes ol{margin:10px 0 0;padding-left:20px;max-width:66ch;font-size:16px}
.fixes pre{margin:14px 0 0;padding:16px 18px;background:var(--wash);border-radius:8px;font:14px/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
.fixes pre.prose{font:inherit;font-size:16px}
.bars tr.me th{font-weight:700}
.bars tr.me small{font-weight:400}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.quotes{display:grid;gap:30px;margin-top:26px}
figure{margin:0;padding-left:20px;border-left:4px solid var(--other)}
figure.you{border-color:var(--you)}
blockquote{margin:0;font-size:18px;line-height:1.5;overflow-wrap:anywhere;max-width:62ch}
figcaption{margin-top:8px;font-size:15px;color:var(--soft)}
.find{margin:26px 0 0;padding:0;list-style:none;counter-reset:f}
.find>li{display:grid;grid-template-columns:112px 1fr;gap:8px 24px;padding:24px 0;border-top:1px solid var(--line)}
.sev{font-size:15px;font-weight:600;color:var(--soft);padding-top:2px}
.sev.high{color:var(--warn)}
.find p{margin-top:8px}
.find .ev{color:var(--soft);font-size:16px}
.find .fix b{color:var(--you)}
.tbl{width:100%;border-collapse:collapse;margin-top:20px;font-size:16px}
.tbl th,.tbl td{text-align:left;padding:11px 16px 11px 0;border-top:1px solid var(--line);vertical-align:top;overflow-wrap:anywhere}
.tbl thead th{border-top:0;color:var(--soft);font-size:14px;font-weight:400;padding-top:0}
.tbl td:last-child,.tbl th:last-child{padding-right:0}
a{color:var(--you);text-underline-offset:3px}
a:focus-visible,button:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
.change{background:var(--wash);border-radius:10px;padding:26px 28px;margin-bottom:8px}
.change h2{font-size:24px}
.change p{margin-top:8px}
.change ul{margin:12px 0 0;padding-left:20px}
.cta{margin-top:48px;background:var(--you);color:#fff;border-radius:12px;padding:36px 36px 38px;display:grid;grid-template-columns:1fr auto;gap:20px 40px;align-items:center}
.cta h2{font-size:28px}
.cta p{margin-top:10px;max-width:52ch}
.cta form{margin:0}
.cta button{font:inherit;font-weight:700;font-size:18px;background:#fff;color:var(--ink);border:0;border-radius:8px;padding:16px 26px;min-height:52px;cursor:pointer;white-space:nowrap}
.cta button:hover{background:var(--pale)}
.cta button:focus-visible{outline-color:#fff}
.method{margin-top:52px;border-top:2px solid var(--ink);padding-top:28px}
.method h2{font-size:24px}
.method ul{margin:16px 0 0;padding-left:20px;max-width:70ch;font-size:16px}
.method li{margin:8px 0}
footer{margin-top:44px;padding-top:18px;border-top:1px solid var(--line);font-size:15px;color:var(--soft)}
@media (max-width:680px){
 .page{padding:0 20px 44px}.hero{padding:36px 0 28px}.top{align-items:flex-start}
 .grid,.grid tbody,.grid tr,.grid td,.grid tbody th{display:block}
 .grid thead{display:none}
 .grid tbody tr{border-top:1px solid var(--line);padding:14px 0;position:relative}
 .grid tbody th,.grid td{border:0!important;padding:0!important}
 .grid tbody th{padding-right:72px!important;margin-bottom:10px}
 .grid td.e{display:flex;align-items:center;gap:12px;margin-top:6px}
 .grid td.e::before{content:attr(data-e);width:72px;flex:none;font-size:14px;color:var(--soft);font-weight:400}
 .grid td.n{position:absolute;top:14px;right:0}
 .sum td.e::before{font-weight:400}
 .bars,.bars tbody{display:block}
 .bars tr{display:grid;grid-template-columns:1fr auto;gap:4px 12px;padding:10px 0;align-items:end}
 .bars th,.bars td{padding:0;width:auto}.bars td.b{grid-column:1/-1;grid-row:2}
 .bars .n{width:auto;padding:0}
 .find>li{grid-template-columns:1fr}
 .cta{grid-template-columns:1fr;padding:28px 24px}.cta button{width:100%;white-space:normal}
 .tbl.stack thead{display:none}.tbl.stack tr{display:block;border-top:1px solid var(--line);padding:12px 0}.tbl.stack td,.tbl.stack th{display:block;border:0;padding:0 0 2px}
}
@page{size:letter;margin:15mm 14mm}
@media print{
 .sample{font-size:9pt}.sample h1{font-size:28pt}.sample .hero{padding:12pt 0 8pt}.sample .lead{font-size:10.5pt;margin-top:8pt!important}.sample section{padding-top:12pt}.sample .grid th,.sample .grid td{padding-top:3pt;padding-bottom:3pt}.sample table.grid{--c:9pt!important}.sample .bars{margin-top:8pt}.sample .bars th,.sample .bars td{padding:1pt 0}.sample .method ul{font-size:8pt;margin-top:6pt}.sample footer{margin-top:10pt;padding-top:6pt}.sample .find{margin-top:8pt}.sample .find>li{padding:8pt 0}.sample .cta{margin-top:12pt;padding:14pt 18pt}.sample .method{margin-top:16pt;padding-top:10pt}.sample .method li{margin:3pt 0}
 body{font-size:10.5pt;line-height:1.45}.page{max-width:none;padding:0}
 .top{padding-top:0}.hero{padding:22pt 0 16pt}h1{font-size:34pt}h2{font-size:18pt}h3{font-size:12pt}.lead{font-size:12pt;margin-top:12pt}
 section{padding-top:22pt}.grid tbody th,.bars th,.tbl,.find .ev,.method ul{font-size:10pt}
 .grid th,.grid td{padding-top:6pt;padding-bottom:6pt}table.grid{--c:11pt!important}
 blockquote{font-size:11pt}.quotes{gap:14pt;margin-top:14pt}
 tr,figure,.find>li,.change,.cta,.method li{break-inside:avoid}h2,h3,section>h2+p{break-after:avoid}
 .find>li{padding:12pt 0}.cta button{display:none}.printurl{display:block!important}
 a{color:inherit}
}
.printurl{display:none}`;

function grid(d, label) {
  const size = d.reps > 6 ? 16 : 24;
  const name = { m: 'named', u: 'unclear', a: 'not named', '-': 'no answer' };
  const cell = (c) => `<i class="c${c === 'm' ? ' m' : c === 'u' ? ' u' : c === '-' ? ' x' : ''}"></i>`;
  const row = (q) => `<tr><th scope="row">${esc(q.question)}</th>${q.cells.map((e) => {
    const n = [...e.marks].reduce((o, c) => ({ ...o, [c]: (o[c] || 0) + 1 }), {});
    return `<td class="e" data-e="${esc(label(e.engine))}"><span class="cells" role="img" aria-label="${esc(`${label(e.engine)}: ${Object.entries(n).map(([c, k]) => `${k} ${name[c] || ''}`).join(', ')}`)}">${[...e.marks].map(cell).join('')}</span></td>`;
  }).join('')}<td class="n">${q.mentioned} of ${q.total}${extra(q)}</td></tr>`;
  const marks = d.byQuestion.flatMap((q) => q.cells.map((c) => c.marks)).join('');
  return `<ul class="key" aria-hidden="true"><li>${cell('m')} You were named</li><li>${cell('a')} You were not named</li>${marks.includes('u') ? `<li>${cell('u')} Unclear</li>` : ''}${marks.includes('-') ? `<li>${cell('-')} No answer received</li>` : ''}</ul>
<table class="grid" style="--c:${size}px"><thead><tr><th scope="col">Question we asked</th>${d.engines.map((e) => `<th scope="col">${esc(label(e))}</th>`).join('')}<th scope="col" class="n">Named</th></tr></thead><tbody>
${d.byQuestion.map(row).join('\n')}
<tr class="sum"><th scope="row">All questions</th>${d.byEngine.map((e) => `<td class="e" data-e="${esc(label(e.engine))}">${e.mentioned} of ${e.total}${extra(e)}</td>`).join('')}<td class="n">${d.presence.mentioned} of ${d.presence.total}${extra(d.presence)}</td></tr></tbody></table>`;
}

/** Las dudosas se dicen siempre al lado de la cifra de la que se han quitado. */
const extra = (r) => (r.unsure ? `<small class="u">+${r.unsure} unclear</small>` : '');
const shaky = (r) => r.conclusive === false;
/** Barra con su intervalo. La escala es común a toda la tabla. */
function bar(r, max, me) {
  const x = (v) => (Math.min(v, max) / max) * 100;
  const w = x(r.rate);
  const lo = x(r.low).toFixed(2), hi = x(r.high).toFixed(2);
  const line = (x1, x2, y1, y2) => `<line x1="${x1}%" x2="${x2}%" y1="${y1}" y2="${y2}" stroke="#16211d" stroke-width="1.5"/>`;
  return `<svg aria-hidden="true" focusable="false"><rect x="0" y="1" width="100%" height="12" rx="3" fill="#eef2f0"/>${w > 0 ? `<rect x="0" y="1" width="${w.toFixed(2)}%" height="12" rx="3" fill="${me ? 'var(--you)' : 'var(--other)'}"/>` : ''}${line(lo, hi, 19, 19)}${line(lo, lo, 16, 22)}${line(hi, hi, 16, 22)}</svg>`;
}
const barRow = (name, sub, r, max, me) => `<tr${me ? ' class="me"' : ''}><th scope="row">${esc(name)}${sub ? `<small>${esc(sub)}</small>` : ''}</th><td class="b">${bar(r, max, me)}</td><td class="n"><b>${pct(r.rate)}</b><small>${r.mentioned} of ${r.total}</small>${extra(r)}${shaky(r) ? '<small>not conclusive</small>' : ''}</td></tr>`;
const barTable = (caption, rows) => `<table class="bars"><caption class="vh">${esc(caption)}</caption><tbody>${rows.join('')}</tbody></table>`;
const stars = (b) => [b.rating ? `${b.rating} on Google` : '', b.reviews ? `${Number(b.reviews).toLocaleString('en-US')} reviews` : ''].filter(Boolean).join(', ');

function changeBlock(d) {
  const p = d.previous;
  if (!p) return '';
  const was = `${pct(p.presence.rate)} (${p.presence.mentioned} of ${p.presence.total})`, now = `${pct(d.presence.rate)} (${d.presence.mentioned} of ${d.presence.total})`;
  const [title, text] = {
    up: ['You are named more often than last time', `You went from ${was} to ${now}. The gap is larger than the normal variation between runs.`],
    down: ['You are named less often than last time', `You went from ${was} to ${now}. The gap is larger than the normal variation between runs.`],
    no_clear_change: ['No clear change since last time', `You went from ${was} to ${now}. AI answers vary from one run to the next, and this difference is small enough to be that variation. We would not read it as progress or as a loss.`],
    not_comparable: ['This run cannot be compared with the last one', `The questions or the AI tools changed. Last time the figure was ${was}; this time it is ${now}.`],
    inconclusive: ['This run cannot be compared with the last one', `In one of the two runs too many answers were unclear. Last time the figure was ${was}; this time it is ${now}.`],
  }[p.change] || ['', ''];
  return `<div class="change"><h2>${title}</h2><p>${esc(text)}</p><p>Last measured ${esc(day(p.measuredAt))}.</p>${p.fixes?.length ? `<p>Published since then:</p><ul>${p.fixes.map((f) => `<li>${esc(f.title)}</li>`).join('')}</ul><p>We cannot tell which change, if any, caused a difference.</p>` : ''}${p.resolved?.length ? `<p>Done: we found these last time and not this time.</p><ul>${p.resolved.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}</div>`;
}

const SEV = { high: 'Fix first', medium: 'Worth fixing', low: 'Minor' };
const TAG = { new: 'New', updated: 'Updated', pending: 'Still pending', done: 'Done' };
const tag = (v) => (TAG[v] ? ` <span class="tag">${TAG[v]}</span>` : '');
const finding = (f) => `<li><div class="sev ${f.severity === 'high' ? 'high' : ''}">${SEV[f.severity] || ''}</div><div><h3>${esc(f.title)}${tag(f.status)}</h3><p class="ev">${esc(f.evidence)}</p><p class="fix"><b>What to do.</b> ${esc(f.fix)}</p></div></li>`;

export function renderHtml({ data: d, kind, token, brand, ownName, support, baseUrl, engineLabel: label, fixes = [] }) {
  const sample = kind === 'sample';
  const b = d.business, p = d.presence;
  const engines = list(d.engines.map(label));
  const place = `${d.market?.city || b.city}, ${d.market?.state || b.state}`;
  const max = Math.max(0.1, ...[p, ...d.rivals, ...d.byEngine].map((r) => r.high || 0));
  const maker = brand?.name || ownName;
  const logo = logoOf(brand?.logo || brand?.logoUrl);
  const contact = brand ? brand.email || brand.supportEmail || '' : support;
  const top = d.rivals.find((r) => !shaky(r));
  const findings = d.audit?.findings || [];
  const facts = d.audit?.facts || {};

  const answers = p.total + (p.unsure || 0);
  const headline = shaky(p) ? 'This result is <em>not conclusive</em>'
    : p.mentioned === 0
    ? `AI named you in <em>none of ${p.total}</em> answers`
    : `AI named you in <em>${p.mentioned} of ${p.total}</em> answers`;
  const lead = `We asked ${esc(engines)} the questions a customer looking for ${esc(d.vertical)} in ${esc(place)} would ask, ${s(d.reps, 'time')} each. <strong>${esc(b.name)}</strong> was named in ${shaky(p) ? `${p.mentioned} of the ${s(p.total, 'answer')} that were clear` : `${pct(p.rate)} of the answers`}.${top && !shaky(p) && top.rate > p.rate ? ` <strong>${esc(top.name)}</strong> was named in ${pct(top.rate)}.` : ''}`;
  const range = shaky(p) ? ''
    : p.mentioned === 0
    ? `With this many answers, your real share is most likely below ${pct(p.high)}.`
    : `Answers change from run to run. Your real share is most likely between ${pct(p.low)} and ${pct(p.high)}.`;
  const unclear = !p.unsure ? '' : ` In ${p.unsure} of the ${s(answers, 'answer')} we could not tell whether the text meant you, so ${p.unsure === 1 ? 'it is' : 'they are'} left out of the percentage.${shaky(p) ? ' That is too many to give you a figure you can rely on.' : ''}`;

  const rivalRows = [...d.rivals.map((r) => ({ r, me: false })), { r: { ...p, name: b.name, rating: b.rating, reviews: b.reviews }, me: true }]
    .sort((x, y) => y.r.rate - x.r.rate || y.r.mentioned - x.r.mentioned || Number(y.me) - Number(x.me));
  // Sin lista con la que comparar no se puede decir que nadie salió.
  const thin = (d.compared ?? 0) < 5;
  const found = `${s(d.compared ?? 0, 'other business', 'other businesses')} for this service in or near ${esc(place)}`;
  const rivalNote = thin ? `<p>We found only ${found} on Google Maps, so this comparison is incomplete. The answers may name businesses that are not on our list.</p>`
    : d.rivals.length ? '' : `<p>We looked for ${found} and none of them was named.</p>`;
  const unlisted = d.unlisted?.length ? `<h3 style="margin-top:28px">Also named, but not on our list</h3><p style="margin-top:8px">These names repeat in the answers, but we did not find them in our Google Maps search. We count only how many answers list them.</p><ul>${d.unlisted.map((u) => `<li>${esc(u.name)}, in ${s(u.answers, 'answer')}</li>`).join('')}</ul>` : '';
  const rivals = `<section><h2>Who AI names in ${esc(place)}</h2><p>Share of the same ${s(answers, 'answer')} that name each business. For each one we leave out the answers where we could not tell if it was meant. The thin line under each bar shows the likely range.</p>
${barTable('Share of answers naming each business', rivalRows.map(({ r, me }) => barRow(me ? `${r.name} (you)` : r.name, stars(r), r, max, me)))}
${rivalNote}${unlisted}</section>`;

  const body = [];
  if (kind === 'monthly') body.push(changeBlock(d));
  body.push(`<section style="padding-top:8px"><h2 class="vh">Every answer, question by question</h2>${grid(d, label)}</section>`, rivals);

  if (!sample) {
    if (d.byEngine.length > 1) {
      body.push(`<section><h2>${esc(engines)} side by side</h2><p>How often each tool named you.</p>${barTable('Share of answers naming you, by AI tool', d.byEngine.map((e) => barRow(label(e.engine), '', e, max, true)))}</section>`);
    }
    if (d.quotes.length) {
      body.push(`<section><h2>What the answers said</h2><p>Copied from the answers we received. These are the AI tool’s words. We have not checked whether they are true.</p><div class="quotes">${d.quotes.map((q) => `<figure class="${q.about === 'you' ? 'you' : ''}"><blockquote>${esc(q.text)}</blockquote><figcaption>${esc(label(q.engine))}, asked “${esc(q.question)}”<br>${q.about === 'you' ? 'This answer names you.' : `This answer names ${esc(q.name)} and not you.`}</figcaption></figure>`).join('')}</div></section>`);
    }
    body.push(`<section><h2>What we found, and how to fix it</h2>${findings.length ? `<p>Each point comes from your site, your Google listing, or a page the AI tools cited. These are sensible steps, not a promise that AI will name you more.</p><ol class="find">${findings.map(finding).join('')}</ol>` : '<p>We found no problem in the checks we could run.</p>'}</section>`);
    if (fixes.length) {
      body.push(`<section class="fixes"><h2>Ready to copy</h2><p>Drafts written only from your website and your Google listing. Check every line before you publish it.</p>${fixes.map((f) => {
        const c = JSON.parse(f.content_json);
        return `<h3>${esc(f.title)}${kind === 'monthly' && d.previous ? tag(c.state) : ''}</h3><ol>${(c.instructions || []).map((i) => `<li>${esc(i)}</li>`).join('')}</ol><pre${['jsonld', 'robots'].includes(f.kind) ? '' : ' class="prose"'}>${esc(c.text)}</pre>`;
      }).join('')}</section>`);
    }
    const cited = (facts.cited || []).filter((c) => safeUrl(c.url));
    if (cited.length) {
      const state = (c) => (c.present === true ? 'You are there' : c.present === false ? 'We did not find you' : 'Please check: we could not confirm it');
      body.push(`<section><h2>Pages the AI tools cited</h2><p>Directories and articles used as sources in these answers. A complete, accurate entry on them helps people as well as AI.</p>
<table class="tbl stack"><thead><tr><th scope="col">Source</th><th scope="col">Cited in</th><th scope="col">Your business</th></tr></thead><tbody>${cited.map((c) => `<tr><th scope="row" style="font-weight:600"><a href="${esc(safeUrl(c.url))}" rel="nofollow noopener noreferrer">${esc(c.name)}</a></th><td>${c.answers} of ${s(c.of, 'answer')}</td><td>${state(c)}</td></tr>`).join('')}</tbody></table></section>`);
    }
  } else if (findings.length) {
    const f = findings[0], more = findings.length - 1;
    body.push(`<section><h2>One thing we noticed</h2><ol class="find"><li><div class="sev ${f.severity === 'high' ? 'high' : ''}">${SEV[f.severity] || ''}</div><div><h3>${esc(f.title)}</h3><p class="ev">${esc(f.evidence)}</p>${more ? `<p>The full report covers ${s(more, 'more point')} and how to fix each one.</p>` : ''}</div></li></ol></section>`);
  }
  if (sample && !brand) {
    const price = `$${PRICES.report.cents / 100}`;
    body.push(`<div class="cta"><div><h2>Get the full report for ${price}</h2><p>We ask each question 10 times per AI tool, show who is named instead of you and what the answers say, and write the fixes for your site. One payment, no subscription.</p></div>
<form method="post" action="${esc(baseUrl)}/checkout"><input type="hidden" name="kind" value="report"><input type="hidden" name="report" value="${esc(token)}"><button type="submit">Buy the full report</button></form><p class="printurl">Order at ${esc(baseUrl)}/r/${esc(token)}</p></div>`);
  }

  const lost = (d.asked || d.answers) - d.answers;
  const method = [
    `We sent ${s(d.questions.length, 'question')} to ${engines}, ${s(d.reps, 'time')} each, and received ${s(d.answers, 'answer')}, finishing on ${day(d.measuredAt)}.${lost > 0 ? ` ${lost === 1 ? 'One request got no answer and is' : `${lost} requests got no answer and are`} left out of every percentage.` : ''}`,
    'None of the questions names your business.',
    `We count an answer when it writes your business name, phone number, or web address. If a name could also be a common phrase or another business, or if the answer only links to your site as a source, we mark it unclear.`,
    'Unclear answers are left out of the percentage they affect, and we show how many there were. If more than one in five is unclear for a business, we call its result not conclusive.',
    `We looked for ${s(d.compared ?? 0, 'other business', 'other businesses')} found on Google Maps in or near ${d.market?.city || b.city}. A business that is not on that list can be named in an answer and not appear in the comparison. Offices of the same brand count together.`,
    'The ranges are 95% Wilson intervals. They treat each answer as independent, so real uncertainty is somewhat larger. AI tools also change over time and can answer differently by person and place.',
    'Nobody can guarantee that an AI tool will name a business. We do not promise a result.',
    ...(facts.notes || []),
  ];
  const title = `${b.name}: AI visibility ${sample ? 'sample' : 'report'}`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title><style>${CSS}
:root{--you:${accentOf(brand?.color)}}</style></head><body${sample ? ' class="sample"' : ''}><div class="page">
<header class="top"><div>${logo ? `<img src="${logo}" alt="${esc(maker)}">` : `<b>${esc(maker)}</b>`}</div><span>${sample ? 'Free sample' : kind === 'monthly' ? 'Monthly report' : 'Full report'}, ${esc(day(d.measuredAt))}</span></header>
<main><div class="hero"><h1>${headline}</h1><p class="lead">${lead}</p><p class="lead" style="margin-top:12px">${esc(range)}${esc(unclear)}</p></div>
${body.join('\n')}
<section class="method"><h2>How we measured this</h2><ul>${method.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></section></main>
<footer>Prepared by ${esc(maker)} for ${esc(b.name)}.${contact ? ` Questions? Write to ${esc(contact)}.` : ''}</footer>
</div></body></html>`;
}
