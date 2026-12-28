// Lectura de una página y de robots.txt. Sin dependencias: basta con lo que la auditoría necesita.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™' };
export const decode = (s) => String(s).replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (m, h, d, n) => {
  const c = h ? parseInt(h, 16) : d ? Number(d) : null;
  if (c != null) return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : ' ';
  return ENT[n.toLowerCase()] ?? m;
});
const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? decode(m[1] ?? m[2] ?? m[3]) : null;
};
const lower = (s) => s.replace(/[A-Z]+/g, (m) => m.toLowerCase()); // conserva la longitud

/** Elementos <name>…</name> en tiempo lineal: el HTML es ajeno y no debe poder colgar el proceso. */
function elements(src, low, name) {
  const out = [];
  for (let i = 0; ;) {
    const start = low.indexOf(`<${name}`, i);
    if (start < 0) return out;
    const open = low.indexOf('>', start);
    if (open < 0) return out;
    if (/[a-z0-9-]/.test(low[start + name.length + 1])) { i = start + 1; continue; }
    const close = low.indexOf(`</${name}`, open);
    if (close < 0) return out;
    out.push({ attrs: src.slice(start + name.length + 1, open).slice(0, 4000), inner: src.slice(open + 1, close), start, end: (low.indexOf('>', close) + 1) || src.length });
    i = out.at(-1).end;
  }
}
const BLOCK = /<\/?(?:p|div|li|ul|ol|h[1-6]|td|th|tr|section|article|header|footer|nav|main|aside|button|a|br|figure|blockquote|form|label|option)\b[^<>]*>/gi;
function plain(html, keepLines = false) {
  let src = html;
  for (const name of ['script', 'style', 'noscript', 'svg', 'template']) {
    let out = '', last = 0;
    for (const e of elements(src, lower(src), name)) { out += `${src.slice(last, e.start)} `; last = e.end; }
    src = out + src.slice(last);
  }
  let kept = '', last = 0;
  for (let i = src.indexOf('<!--'); i >= 0; i = src.indexOf('<!--', last)) {
    const j = src.indexOf('-->', i);
    if (j < 0) break;
    kept += `${src.slice(last, i)} `;
    last = j + 3;
  }
  src = kept + src.slice(last);
  if (keepLines) return decode(src.replace(/\s+/g, ' ').replace(BLOCK, '\n').replace(/<[^<>]*>/g, ' ')).replace(/[ \t]+/g, ' ');
  return decode(src.replace(/<[^<>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function parsePage(html, url) {
  const src = String(html || '');
  const low = lower(src);
  const jsonld = [];
  let brokenJsonLd = 0;
  for (const e of elements(src, low, 'script')) {
    if (!/application\/ld\+json/i.test(e.attrs)) continue;
    try {
      const walk = (n, depth) => {
        if (depth > 6 || !n || typeof n !== 'object') return;
        if (Array.isArray(n)) return n.forEach((x) => walk(x, depth + 1));
        if (n['@type']) jsonld.push(n);
        for (const v of Object.values(n)) if (v && typeof v === 'object') walk(v, depth + 1);
      };
      walk(JSON.parse(e.inner.trim().replace(/^<!--|-->$/g, '')), 0);
    } catch { brokenJsonLd++; }
  }
  const metas = [...src.matchAll(/<meta\b[^<>]*>/gi)].map((m) => m[0]);
  const meta = (n) => { const t = metas.find((x) => (attr(x, 'name') || attr(x, 'property') || '').toLowerCase() === n); return t ? attr(t, 'content') || '' : ''; };
  const links = [];
  for (const e of elements(src, low, 'a').slice(0, 3000)) {
    const href = attr(` ${e.attrs}`, 'href');
    if (!href) continue;
    try { links.push({ url: new URL(href, url).href, text: plain(e.inner.slice(0, 3000)).slice(0, 200) }); } catch { /* enlace roto */ }
  }
  return {
    url, title: plain(elements(src, low, 'title')[0]?.inner || '').slice(0, 300), description: meta('description'),
    robots: `${meta('robots')},${meta('googlebot')}`.toLowerCase(), headings: ['h1', 'h2', 'h3', 'h4'].flatMap((h) => elements(src, low, h).slice(0, 200)).map((e) => plain(e.inner.slice(0, 3000)).slice(0, 300)).filter(Boolean),
    links, jsonld, brokenJsonLd, text: plain(src), blocks: plain(src, true),
  };
}

/** Grupos de robots.txt según RFC 9309. */
export function parseRobots(text) {
  const groups = [];
  let cur = null, open = false;
  for (const raw of String(text).split(/\r?\n|\r/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k === 'user-agent') {
      if (!open) { cur = { agents: [], rules: [] }; groups.push(cur); open = true; }
      cur.agents.push(m[2].toLowerCase());
    } else if ((k === 'allow' || k === 'disallow') && cur) {
      open = false;
      if (m[2]) cur.rules.push({ allow: k === 'allow', path: m[2], line: raw.trim().slice(0, 200) });
    } else if (k !== 'sitemap') open = false;
  }
  return groups;
}

/** ¿Puede este robot leer la ruta? Devuelve {allowed, agent, line}. */
export function robotsAllows(groups, agent, path = '/') {
  const name = agent.toLowerCase();
  let mine = groups.filter((g) => g.agents.includes(name));
  const used = mine.length ? agent : '*';
  if (!mine.length) mine = groups.filter((g) => g.agents.includes('*'));
  let best = null;
  for (const r of mine.flatMap((g) => g.rules)) {
    if ((r.path.match(/\*/g) || []).length > 5) continue;
    const rx = new RegExp(`^${r.path.slice(0, 500).replace(/\*+/g, '*').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')}`);
    if (!rx.test(path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return { allowed: !best || best.allow, agent: used, line: best?.line || null };
}
