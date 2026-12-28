import { safeFetch } from '../core/net.mjs';

const RETRY = new Set([408, 425, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** GET with retries for transient failures. Returns the last response whatever its status; throws only if there was none. */
export async function get(url, { tries = 3, ...opts } = {}) {
  let res, err;
  for (let i = 0; i < tries; i++) {
    if (i) await sleep((Number(process.env.RESEARCH_RETRY_MS) || 700) * 2 ** (i - 1));
    try { err = null; res = await safeFetch(url, opts); if (!RETRY.has(res.status)) return res; } catch (e) {
      err = e;
      if (e.permanent) throw e;
    }
  }
  if (res) return res;
  throw err;
}
/** JSON or null: for optional sources where any failure just means "not available". */
export async function getJson(url, opts) {
  try { const r = await get(url, { tries: 2, ...opts }); return r.ok ? r.json() : null; } catch { return null; }
}
export const researchError = (code, message, permanent = true) => Object.assign(new Error(`${code}: ${message}`), { code, permanent });

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…', trade: '™', reg: '®', copy: '©', bull: '•', middot: '·', deg: '°', eacute: 'é', frac12: '½', times: '×' };
export const decode = (s) => String(s ?? '').replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+\d*));/gi, (m, hex, dec, name) => {
  if (name) return NAMED[name] ?? NAMED[name.toLowerCase()] ?? m;
  const cp = hex ? parseInt(hex, 16) : Number(dec);
  return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
});
/** What a reader sees: one line per block, no markup. */
export const htmlToText = (html) => decode(String(html ?? '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/<(script|style|noscript|template|svg|select|iframe|textarea)\b[\s\S]*?<\/\1>/gi, ' ')
  .replace(/<br\s*\/?>|<\/?(p|div|li|ul|ol|h[1-6]|td|th|tr|table|section|article|summary|details|button|label|dt|dd|figure|blockquote|a)\b[^>]*>/gi, '\n')
  .replace(/([a-z0-9.!?%])(?:<[^>]*>\s*)+(?=[A-Z])/g, '$1\n') // two labels glued together only by inline tags
  .replace(/<[^>]*>/g, ''))
  .replace(/[ \t\u00a0\r\u200b]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n').trim();

export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
export const isoDate = (v) => {
  const d = v == null || v === '' ? null : new Date(typeof v === 'number' || /^\d{12,}$/.test(v) ? Number(v) : v);
  return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null;
};
export const sentences = (text) => String(text).split(/\n+|(?<=[.!?…]["”’)]?)\s+(?=["“‘(]?[A-Z0-9])|(?<=[a-z]{2}[.!?])(?=[A-Z][a-z])/).map((s) => s.trim()).filter(Boolean);

const FOREIGN = new Set('el la los las que muy para con una es por pero mi me lo está esta bueno buena producto gracias le les est très je avec pour pas une des et dans bon der die das und ist nicht sehr mit ich ein eine gut il di che molto non sono per muito não com uma het een niet zeer goed voor och är inte'.split(' '));
const ENGLISH = new Set('the and is it this i my to of a for in was so are have with not but on they these love great very we you that as be product good had has would will just your from been their them like really'.split(' '));
export function isEnglish(text) {
  const words = text.toLowerCase().match(/\p{L}+/gu) || [];
  if (!words.length) return false;
  if (words.join('').replace(/[a-zà-ÿœ]/g, '').length > 2) return false; // another script
  const en = words.filter((w) => ENGLISH.has(w)).length;
  const other = words.filter((w) => FOREIGN.has(w)).length;
  return en > other || (en === other && words.length < 6 && !other);
}

/** Every JSON-LD node in the page, flattened. */
export function jsonLd(html) {
  const out = [];
  const walk = (n) => {
    if (Array.isArray(n)) n.forEach(walk);
    else if (n && typeof n === 'object') { out.push(n); if (n['@graph']) walk(n['@graph']); if (n.mainEntity && !Array.isArray(n.mainEntity)) walk(n.mainEntity); }
  };
  for (const [, raw] of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(raw)); } catch { try { walk(JSON.parse(raw.replace(/[\u0000-\u001f]+/g, ' '))); } catch { /* broken markup is common */ } }
  }
  return out;
}
export const isType = (node, ...types) => [node?.['@type']].flat().some((t) => types.includes(t));
