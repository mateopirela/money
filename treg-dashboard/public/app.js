const CATS = {
  'Enrichment': { name: 'Leads and contacts', text: 'Look up people and companies: work emails, phone numbers, job titles, funding, tech stack and open jobs.',
    jobs: [['Find a work email from a name and domain', 'find work email'], ['Check if an email address is valid', 'verify email'], ['Search people by title and location', '#treg.people.search'], ['Search companies by industry and size', 'search companies'], ['Find creators in a niche', 'find creators influencers'], ['Search job postings', 'search job postings']] },
  'Social': { name: 'Social media', text: 'Read public profiles, posts, comments and search results. Some platforms also let you connect your own account.',
    jobs: [['Search TikTok videos by keyword', 'search tiktok videos'], ['Get an Instagram profile and its posts', 'instagram profile'], ['Get a YouTube transcript', 'youtube transcript'], ['Search Reddit posts', 'search reddit posts'], ['Search posts on X', '#treg.x.search.posts'], ['Read the comments on a TikTok video', '#treg.tiktok.video.comments']] },
  'SEO/AEO': { name: 'Search and SEO', text: 'Google rankings, keyword volume, backlinks, page scraping, and how often AI assistants mention a brand.',
    jobs: [['See monthly searches for a keyword', '#treg.google.keywords.volume'], ['Get Google results for a query', 'google organic results'], ['List backlinks to a domain', 'backlinks for a domain'], ['Extract the text of a web page', 'extract web page content'], ['Check brand mentions in AI answers', 'ai search brand mentions'], ['Read your Search Console data', 'search console queries']] },
  'AI generation': { name: 'Images, video and audio', text: 'Generate media with models from several vendors. You pay only when a generation succeeds.',
    jobs: [['Make an image from a prompt', 'text to image generation'], ['Edit an existing image', 'image editing'], ['Make a video from a prompt', 'text to video'], ['Animate a still image', 'image to video'], ['Turn text into speech', 'text to speech'], ['Make a song or music clip', 'music generation']] },
  'Advertising': { name: 'Ads', text: 'Look at ads competitors are running, and read or manage your own ad accounts once you connect them.',
    jobs: [['See a company\'s ads on Meta', 'meta ad library'], ['Search TikTok ads', 'tiktok ad library'], ['Report on your Google Ads campaigns', '#google-ads.gaql-campaign'], ['Audit your Tag Manager setup', 'google tag manager tags']] },
  'E-commerce': { name: 'Shopping', text: 'Product listings, prices and reviews from online stores and marketplaces.',
    jobs: [['Search products on Amazon', 'amazon product search'], ['Read reviews of an Amazon product', 'amazon product reviews'], ['Search TikTok Shop', '#tikhub.tiktok-shop-web-fetch-search-products-list-v2'], ['List a Shopify store\'s products', 'shopify store products']] },
  'Reviews & Apps': { name: 'Reviews and apps', text: 'App store listings and rankings, plus reviews of software, restaurants, hotels and films.',
    jobs: [['Read App Store reviews', 'app store reviews'], ['Read Google Play reviews', 'google play reviews'], ['Get G2 reviews of a product', 'g2 reviews'], ['Find local businesses on Yelp', 'yelp business search']] },
  'Market data': { name: 'Stocks and crypto', text: 'Prices and history for stocks, crypto, currencies and commodities.',
    jobs: [['Get historical stock prices', 'historical stock prices'], ['Get a crypto price', 'crypto price'], ['Read a company\'s financial statements', 'income statement'], ['Get exchange rates', 'foreign exchange rates']] },
  'Communication': { name: 'Phone and SMS', text: 'Give an agent a phone number that can place calls, answer them and send texts.',
    jobs: [['Get a phone number', '#agentline.numbers.buy'], ['Place a call', '#agentline.calls.create'], ['Send a text message', '#agentline.messages.send']] },
  'Community': { name: 'Communities', text: 'Slack, Telegram, Hacker News, Product Hunt and remote job boards.',
    jobs: [['Search Hacker News', 'hacker news search'], ['See today\'s Product Hunt launches', 'product hunt launches'], ['Read a Telegram channel', 'telegram channel messages'], ['Post to your Slack', 'slack post message']] },
  'Developer': { name: 'Developer tools', text: 'GitHub data, DNS and domain checks, cloud sandboxes and AI model prices.',
    jobs: [['Look up a GitHub repo', '#crawl4ai.github.repo.profile'], ['Check if a domain is available', 'domain availability'], ['Start a cloud sandbox', 'create sandbox'], ['Compare AI model prices', 'ai model pricing']] },
  'Research & public data': { name: 'Research and public data', text: 'Academic papers, government tenders, health data, trademarks and weather.',
    jobs: [['Search academic papers', 'search scholarly papers'], ['Search government tenders', 'government tenders'], ['Look up a US trademark by number', '#crawl4ai.trademarks.us.status'], ['Get a weather forecast', 'weather forecast']] },
};

const $ = (s) => document.querySelector(s);
const main = $('#main');
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter((x) => x != null && x !== false));
  return el;
}
async function get(p, opts = {}) {
  const r = await fetch('/api/' + p, { ...opts, headers: { 'x-dashboard': '1' } });
  const d = await r.json().catch(() => ({ error: 'Unreadable answer from the dashboard server' }));
  if (!r.ok) throw new Error(d.error || 'Request failed');
  return d;
}
const enc = encodeURIComponent;
const n = (x) => Number(x).toLocaleString('en-US');
const plural = (x, w) => `${n(x)} ${w}${x === 1 ? '' : 's'}`;
const usd = (x) => x === 0 ? '$0' : '$' + (x >= 1 ? x.toFixed(2) : String(Number(x.toPrecision(3)).toFixed(8)).replace(/0+$/, '').replace(/\.$/, ''));
function price(c) {
  if (!c) return 'Price not listed';
  if (c.type === 'free') return 'Free';
  if (c.usd == null) return 'Price varies';
  const unit = (c.unit || 'call').replace(/_/g, ' ');
  const amount = c.usd_min != null && c.usd_min !== c.usd ? `${usd(c.usd_min)} to ${usd(c.usd)}` : (c.varies ? 'from ' : '') + usd(c.usd);
  return `${amount} / ${unit}`;
}
const title = (e) => e.kind === 'routed' ? (e.capability_description || e.summary) : e.name;
function tags(e) {
  return [e.kind === 'routed' && h('span', { className: 'tag best' }, 'Picks the provider for you'),
    e.scope === 'own_account' && h('span', { className: 'tag warn' }, 'Needs your account'),
    e.kind === 'action' && h('span', { className: 'tag warn' }, 'Takes an action')];
}
const row = (e, name) => h('a', { className: 'row', href: '#/tool/' + enc(e.id) },
  h('span', null, h('b', null, name || title(e)), tags(e)), h('span', { className: 'price' }, price(e.cost)),
  h('span', { className: 'meta' }, `${e.provider_display || e.provider} · ${e.id}`));
const card = (p) => h('a', { className: 'card', href: '#/platform/' + enc(p.slug) },
  h('h3', null, p.label), h('p', null, p.summary),
  h('small', null, plural(p.endpoints, 'tool'), ' · ', plural(p.providers.length, 'provider')));

let platforms = [];
const inCat = (c) => platforms.filter((p) => p.category === c).sort((a, b) => b.endpoints - a.endpoints);
const catName = (c) => CATS[c]?.name || c;
const cats = () => [...new Set([...Object.keys(CATS), ...platforms.map((p) => p.category)])].filter((c) => inCat(c).length);
const count = (c) => inCat(c).reduce((a, p) => a + p.endpoints, 0);
const jobs = (c) => CATS[c] && h('ul', { className: 'jobs' }, CATS[c].jobs.map(([t, q]) => h('li', null, h('a', { href: q[0] === '#' ? '#/tool/' + enc(q.slice(1)) : '#/search/' + enc(q) }, t))));

function nav(active) {
  const link = (href, t, c, on) => h('a', { href, 'aria-current': on ? 'page' : null }, t, c != null && h('span', null, n(c)));
  $('#nav').replaceChildren(link('#/', 'Overview', null, active === 'home'), link('#/calls', 'Recent calls', null, active === 'calls'), h('hr'),
    ...cats().map((c) => link('#/category/' + enc(c), catName(c), count(c), active === c)));
}
const balance = () => get('balance').then((b) => { $('#balance').textContent = '$' + Number(b.usd).toFixed(4); }, () => { $('#balance').textContent = 'Unavailable'; });

function home() {
  nav('home');
  return [h('h1', null, 'What you can do with treg'),
    h('p', { className: 'lede' }, `${n(platforms.reduce((a, p) => a + p.endpoints, 0))} tools on ${platforms.length} platforms, in ${cats().length} sections. Pick a task to see the tools that do it and what each one costs.`),
    cats().map((c) => {
      const ps = inCat(c), top = ps.slice(0, 8);
      return h('section', { className: 'cat' },
        h('div', null, h('h2', null, h('a', { href: '#/category/' + enc(c) }, catName(c))), h('p', null, CATS[c]?.text || ''),
          h('a', { className: 'more', href: '#/category/' + enc(c) }, `See all ${plural(count(c), 'tool')}`)),
        h('div', null, jobs(c), h('div', { className: 'plats' }, top.map((p, i) => [i ? ' · ' : '', h('a', { href: '#/platform/' + enc(p.slug) }, p.label)]), ps.length > 8 && ` · ${ps.length - 8} more`)));
    })];
}
function category(c) {
  nav(c);
  return [h('h1', null, catName(c)), h('p', { className: 'lede' }, CATS[c]?.text || ''), jobs(c),
    h('h2', { style: 'margin:24px 0 12px' }, 'Platforms'), h('div', { className: 'grid' }, inCat(c).map(card))];
}
async function platform(slug) {
  const p = platforms.find((x) => x.slug === slug);
  nav(p?.category);
  const d = await get('platform/' + enc(slug));
  const caps = d.capabilities.filter((c) => c.endpoints.length);
  const shown = caps.reduce((a, c) => a + c.endpoints.length, 0);
  const box = h('div');
  const draw = (q = '') => {
    q = q.toLowerCase();
    const hits = caps.map((c) => [c, c.endpoints.filter((e) => `${c.description} ${e.name} ${e.summary} ${e.id}`.toLowerCase().includes(q))]).filter((x) => x[1].length);
    box.replaceChildren(...hits.map(([c, es]) => h('div', { className: 'list' }, h('h3', null, c.description || c.id), es.map((e) => row(e, e.kind === 'routed' ? e.summary : e.name)))));
    if (!hits.length) box.append(h('p', { className: 'note' }, 'No tools here match that filter.'));
  };
  draw();
  return [p && h('p', { className: 'crumb' }, h('a', { href: '#/category/' + enc(p.category) }, catName(p.category))),
    h('h1', null, d.platform.label), h('p', { className: 'lede' }, p?.summary || ''),
    h('input', { className: 'filter', type: 'search', placeholder: `Filter ${plural(shown, 'tool')}`, 'aria-label': 'Filter tools', oninput: (e) => draw(e.target.value) }), box,
    p && p.endpoints > shown && h('p', { className: 'meta' }, `treg counts ${n(p.endpoints)} tools here and lists ${n(shown)} of them on this page. Use search to find the rest.`)];
}
async function search(q) {
  nav(); $('#q').value = q;
  const d = await get('search?q=' + enc(q));
  return [h('h1', null, `Tools for "${q}"`), h('p', { className: 'lede' }, d.results.length ? `Showing ${d.results.length} of ${n(d.total)}, best match first.` : 'Nothing matched. Try describing the task in other words.'),
    d.results.length > 0 && h('div', { className: 'list' }, d.results.map((e) => row(e)))];
}
async function calls() {
  nav('calls');
  const d = await get('calls'), list = Array.isArray(d) ? d : d.calls || d.items || [];
  return [h('h1', null, 'Recent calls'), h('p', { className: 'lede' }, 'The last 50 calls your team made, from any agent. A tool that picks the provider for you also shows the provider call it made, so one charge can appear on two lines.'),
    list.length ? h('div', { className: 'scroll' }, h('table', null, h('thead', null, h('tr', null, ['Time', 'Tool', 'Status', 'Took', 'Charged'].map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', null, list.map((c) => h('tr', null, h('td', null, new Date(c.created_at + (/Z|[+-]\d\d:\d\d$/.test(c.created_at) ? '' : 'Z')).toLocaleString()),
        h('td', null, c.endpoint_id ? h('a', { href: '#/tool/' + enc(c.endpoint_id) }, c.endpoint_id) : c.tool_name), h('td', null, String(c.status_code ?? '')),
        h('td', { className: 'num' }, c.duration_ms == null ? '' : (c.duration_ms / 1000).toFixed(1) + ' s'), h('td', { className: 'num' }, c.cost_charged_micro == null ? '' : usd(c.cost_charged_micro / 1e6))))))) : h('p', { className: 'note' }, 'No calls yet.')];
}

function fields(e) {
  const out = [], t = e.test_request || {}, inp = e.input || {};
  for (const [where, spec, ex] of [['query', inp.pathParams, t.pathParams], ['query', inp.queryParams, t.queryParams], ['body', inp.body, t.body]]) {
    if (!spec || typeof spec !== 'object' || Array.isArray(spec)) continue;
    const flat = Object.entries(spec).flatMap(([name, s]) => s?.type === 'object' && s.properties && Object.keys(s.properties).length
      ? Object.entries(s.properties).map(([k, x]) => [k, x, name]) : [[name, s]]);
    for (const [name, s, parent] of flat) {
      if (!s || typeof s !== 'object') continue;
      const from = parent ? ex?.[parent] : ex;
      const clean = (v) => typeof v === 'string' ? (v === '…' ? '' : v) : Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, clean(x)])) : v;
      const complex = ['object', 'array'].includes(s.type) || (from?.[name] && typeof from[name] === 'object');
      const val = clean(from?.[name]);
      const id = `f-${where}-${parent ? parent + '-' : ''}${name}`;
      let el;
      if (complex) el = h('textarea', { id, spellcheck: false, value: val == null ? '' : JSON.stringify(val, null, 2) });
      else if (s.type === 'boolean') el = h('select', { id }, ['', 'true', 'false'].map((v) => h('option', { value: v, selected: String(val ?? '') === v }, v || 'Default')));
      else if (/^(prompt|text|script|lyrics)$/.test(name)) el = h('textarea', { id, className: 'prose', value: val ?? '' });
      else el = h('input', { id, value: val ?? '', autocomplete: 'off', type: 'text' });
      const note = String(s.note || '').replace(/^(identity|filter)(;\s*|$)/, '');
      out.push({ where, name, parent, s, el, complex, note, key: /^identity/.test(s.note || '') });
    }
  }
  return out;
}
function read(fs) {
  const q = {}, b = {};
  const keys = fs.filter((f) => f.key);
  if (keys.length && keys.every((f) => !f.el.value.trim())) { keys[0].el.focus(); throw new Error(`Fill in ${keys.length > 1 ? 'at least one of ' : ''}${keys.map((f) => f.name).join(', ')}.`); }
  for (const { where, name, parent, s, el, complex } of fs) {
    const raw = el.value.trim();
    if (raw === '') { if (s.required) { el.focus(); throw new Error(`Fill in ${name}.`); } continue; }
    let v = raw;
    if (complex) { try { v = JSON.parse(raw); } catch { el.focus(); throw new Error(`${name} must be valid JSON.`); } }
    else if (where === 'body' && s.type === 'boolean') v = raw === 'true';
    else if (where === 'body' && ['integer', 'number'].includes(s.type)) { v = Number(raw); if (Number.isNaN(v)) { el.focus(); throw new Error(`${name} must be a number.`); } }
    if (where === 'query' && v && typeof v === 'object' && !Array.isArray(v)) v = JSON.stringify(v);
    const to = where === 'body' ? b : q;
    if (parent) (to[parent] ??= {})[name] = v; else to[name] = v;
  }
  return { q, b };
}
function rowsIn(x, depth = 0) {
  if (!x || typeof x !== 'object' || depth > 5) return null;
  if (Array.isArray(x)) return x.length && x.every((r) => r && typeof r === 'object' && !Array.isArray(r)) ? x : null;
  let best = null;
  for (const v of Object.values(x)) { const r = rowsIn(v, depth + 1); if (r && (!best || r.length > best.length)) best = r; }
  return best;
}
function mediaIn(x, any, out = new Set()) {
  if (typeof x === 'string') { if (/^https:\/\/\S+$/.test(x) && (any || /\.(png|jpe?g|webp|gif|mp4|webm|mov|mp3|wav)(\?|$)/i.test(x))) out.add(x); }
  else if (x && typeof x === 'object') Object.values(x).forEach((v) => mediaIn(v, any, out));
  return [...out];
}
function table(rs) {
  const flat = rs.slice(0, 100).map((r) => { const o = {}; for (const [k, v] of Object.entries(r)) { if (v == null) continue; if (typeof v !== 'object') o[k] = v; else if (!Array.isArray(v)) for (const [k2, v2] of Object.entries(v)) if (v2 != null && typeof v2 !== 'object') o[`${k}.${k2}`] = v2; } return o; });
  const freq = {}; flat.forEach((r) => Object.keys(r).forEach((k) => { freq[k] = (freq[k] || 0) + 1; }));
  const rank = (k) => /(^|\.)(title|name|username|description|text|email|keyword|price|url|link|plays|likes|followers|volume|domain|company)$/i.test(k) ? 0 : /avatar|cover|sec_uid|token|(^|[._])id$/i.test(k) ? 2 : 1;
  const cols = Object.keys(freq).sort((a, b) => rank(a) - rank(b) || freq[b] - freq[a]).slice(0, 8);
  if (!cols.length) return null;
  const cell = (v) => { const s = String(v ?? ''); return /^https?:\/\/\S+$/.test(s) ? h('a', { href: s, target: '_blank', rel: 'noopener noreferrer' }, s.length > 48 ? s.slice(0, 47) + '…' : s) : s.length > 220 ? s.slice(0, 219) + '…' : s; };
  return h('div', { className: 'scroll' }, h('table', null, h('thead', null, h('tr', null, cols.map((c) => h('th', { scope: 'col' }, c.replace(/_/g, ' '))))), h('tbody', null, flat.map((r) => h('tr', null, cols.map((c) => h('td', null, cell(r[c]))))))));
}
// Generated files often have no extension, so `kind` (from the platform) says how to show them.
function result(r, kind) {
  const body = r.data?.result ?? r.data ?? r.text, meta = r.data?._treg || {};
  const bad = !r.ok || meta.http_status >= 400;
  const out = [];
  if (bad) out.push(h('p', { className: 'note bad' }, r.timedOut ? 'This took too long and the dashboard stopped waiting. It may still have been charged, so check Recent calls before running it again.' : r.stderr || `The call failed${meta.http_status ? ` with status ${meta.http_status}` : ''}.`));
  if (meta.charged_micro != null) out.push(h('p', { className: 'meta' }, `Charged ${usd(meta.charged_micro / 1e6)}`));
  const src = body?.output ?? body, media = mediaIn(src, kind).slice(0, 12), rs = rowsIn(src);
  if (!bad && rs && !(kind && media.length)) { const t = table(rs); if (t) out.push(h('p', { className: 'meta' }, plural(rs.length, 'row')), t); }
  else if (!bad && media.length) out.push(h('div', { className: 'media' }, media.map((u) => kind === 'video' || /\.(mp4|webm|mov)(\?|$)/i.test(u) ? h('video', { src: u, controls: true }) : kind === 'audio' || /\.(mp3|wav)(\?|$)/i.test(u) ? h('audio', { src: u, controls: true }) : h('a', { href: u, target: '_blank', rel: 'noopener noreferrer' }, h('img', { src: u, alt: 'Generated result' })))));
  if (body) out.push(h('details', { open: bad || !out.some((x) => x.className === 'scroll' || x.className === 'media') }, h('summary', null, 'Full answer'), h('pre', null, (typeof body === 'string' ? body : JSON.stringify(body, null, 2)).slice(0, 400000))));
  return out;
}
async function tool(id) {
  const d = await get('endpoint/' + enc(id)), e = d.endpoint, p = platforms.find((x) => x.slug === e.platform);
  nav(p?.category);
  const fs = fields(e), listed = e.cost?.type === 'free' ? 0 : e.cost?.usd;
  const cap = h('input', { id: 'cap', type: 'number', min: 0, max: 25, step: 'any', value: listed == null ? 0.01 : Math.max(0.01, Number((listed * 1.05).toPrecision(3))) });
  const kind = { 'image-gen': 'image', 'video-gen': 'video', 'voice-gen': 'audio', 'music-gen': 'audio' }[e.platform];
  const act = e.kind === 'action' || /^(PUT|PATCH|DELETE)$/.test(e.method) || (e.scope === 'own_account' && e.method === 'POST' && /create|update|delete|remove|publish|send|post|reply|upload/i.test(e.id));
  const sure = act && h('input', { type: 'checkbox', id: 'sure' });
  const btn = h('button', { className: 'go' }, 'Run'), out = h('div', { 'aria-live': 'polite' }, h('p', { className: 'meta' }, 'Results show up here after you run the tool.'));
  const label = () => { btn.textContent = `Run, up to ${usd(Number(cap.value) || 0)}`; };
  cap.addEventListener('input', label); label();
  const run = async (ev) => {
    ev.preventDefault();
    let v;
    try { v = read(fs); if (sure && !sure.checked) { sure.focus(); throw new Error('Tick the box to confirm this action first.'); } if (cap.value === '') { cap.focus(); throw new Error('Set a spending cap.'); } }
    catch (x) { return out.replaceChildren(h('p', { className: 'note bad' }, x.message)); }
    btn.disabled = true; btn.textContent = 'Running…';
    out.replaceChildren(h('p', { className: 'meta' }, e.async ? 'Generating. Images take seconds, videos can take a few minutes.' : 'Waiting for the provider.'));
    try {
      const r = await get('call', { method: 'POST', body: JSON.stringify({ id: e.id, query: v.q, body: e.input?.body ? v.b : undefined, method: e.method, cap: Number(cap.value), wait: !!e.async }) });
      out.replaceChildren(...result(r, kind));
      if (e.async && r.ok && r.data?._treg?.charged_micro == null) {
        const c = (await get('calls').catch(() => [])).find?.((x) => x.endpoint_id === e.id);
        if (c?.cost_charged_micro != null) out.prepend(h('p', { className: 'meta' }, `Charged ${usd(c.cost_charged_micro / 1e6)}`));
      }
    }
    catch (x) { out.replaceChildren(h('p', { className: 'note bad' }, x.message)); }
    btn.disabled = false; label(); if (sure) sure.checked = false; balance();
  };
  const ob = e.observed || {}, sib = (d.siblings || []).slice(0, 8);
  const facts = [['Price', price(e.cost)], ob.ok_rate != null && ['Calls that succeed', `${(ob.ok_rate * 100).toFixed(1)}%`], ob.p50_ms != null && ['Typical time', `${(ob.p50_ms / 1000).toFixed(1)} s`], ['Provider', e.provider_display], ['Tool id', e.id]].filter(Boolean);
  return [h('p', { className: 'crumb' }, p && h('a', { href: '#/category/' + enc(p.category) }, catName(p.category)), p && ' / ', p && h('a', { href: '#/platform/' + enc(p.slug) }, p.label)),
    h('h1', null, title(e)), h('p', { className: 'lede' }, e.summary, tags(e)),
    h('div', { className: 'tool' },
      h('div', null, h('form', { className: 'panel', onsubmit: run, noValidate: true }, h('h2', null, 'Run it'),
        e.scope === 'own_account' && h('p', { className: 'note warn' }, `This uses your own ${p?.label || e.provider_display} account. Connect it first with: treg connections connect --provider ${e.provider}`),
        fs.map((f) => h('div', { className: 'f' }, h('label', { htmlFor: f.el.id }, f.name, f.s.required && h('span', { className: 'req' }, ' (required)')), f.el, h('small', null, [f.note, f.s.enum && `One of: ${f.s.enum.join(', ')}`].filter(Boolean).join(' ')))),
        !fs.length && h('p', { className: 'meta' }, 'This tool takes no inputs.'),
        h('div', { className: 'f' }, h('label', { htmlFor: 'cap' }, 'Spending cap for this run, in dollars'), cap, h('small', null, 'treg refuses the call if it could cost more than this.')),
        sure && h('label', { className: 'check' }, sure, 'I understand this can send, publish, buy or change something.'), btn)),
      h('div', null, h('div', { className: 'panel' }, h('h2', null, 'Result'), out),
        h('div', { className: 'panel', style: 'margin-top:16px' }, h('h2', null, 'About this tool'), h('dl', null, facts.map(([k, v]) => [h('dt', null, k), h('dd', null, v)])), e.cost?.note && h('p', { className: 'meta' }, e.cost.note),
          h('details', null, h('summary', null, 'Terminal command'), h('pre', null, d.call_template || e.call_template || ''))),
        sib.length > 0 && h('div', { className: 'list', style: 'margin-top:16px' }, h('h3', null, 'Other providers for this task'), sib.map((s) => row(s)))))];
}

let turn = 0;
async function go() {
  const me = ++turn, [, view, arg] = location.hash.split('/'), a = decodeURIComponent(arg || '');
  if (view !== 'search') $('#q').value = '';
  main.replaceChildren(h('p', { className: 'meta' }, 'Loading…'));
  let kids;
  try {
    if (!platforms.length) platforms = (await get('platforms')).platforms;
    kids = await ({ category, platform, search, tool, calls }[view] || home)(a);
  } catch (x) { kids = [h('h1', null, 'Could not load this page'), h('p', { className: 'note bad' }, x.message), h('button', { onclick: go }, 'Try again')]; }
  if (me !== turn) return;
  main.replaceChildren(...kids.flat(9).filter(Boolean));
  document.title = (main.querySelector('h1')?.textContent || '') + ' | treg dashboard';
  scrollTo(0, 0);
}
$('#search').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#q').value.trim(); if (q) location.hash = '#/search/' + enc(q); });
addEventListener('hashchange', () => { go(); main.focus({ preventScroll: true }); });
go(); balance();
