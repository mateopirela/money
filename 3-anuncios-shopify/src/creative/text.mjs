/** Text utilities shared by the writers and by checkAd. Everything here is deterministic. */
export const straight = (s) => String(s ?? '').replace(/[“”„«»″]/g, '"').replace(/[‘’‚′`´]/g, "'").replace(/[\u00a0\u2009\u202f]/g, ' ');
export const norm = (s) => straight(s).replace(/\s+/g, ' ').trim();
/** Like norm, but keeps line breaks (one per run): in reviews they are sentence boundaries. */
export const normSource = (s) => straight(s).replace(/\s*\n\s*/g, '\n').replace(/[^\S\n]+/g, ' ').trim();
export const key = (s) => norm(s).toLowerCase().replace(/[^a-z0-9%$. ]/g, '').replace(/\.(?=\s|$)/g, '').replace(/\s+/g, ' ').trim();
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const ABBR = /\b(dr|mr|mrs|ms|st|vs|oz|lbs?|approx|etc|no|fl|tbsp|tsp|incl|e\.g|i\.e|u\.s)\.$/i;
const BREAK = /[.!?…]+["')\]]*(?=\s|$)|\n|(?:(?![©®™])\p{Extended_Pictographic}[\uFE0F\u200D\u{1F3FB}-\u{1F3FF}]*\s*)+/gu;

/**
 * Sentences of a source text as [{start,end,text}]. A break followed by a lowercase letter is NOT a break:
 * "It works great... for a week" must stay whole.
 */
export function sentences(src) {
  const out = []; let start = 0;
  const push = (end) => {
    let a = start, b = end;
    while (a < b && /[\s\uFE0F\u200D]|(?![©®™])\p{Extended_Pictographic}/u.test(src[a])) a++;
    while (b > a && /\s/.test(src[b - 1])) b--;
    if (b > a) out.push({ start: a, end: b, text: src.slice(a, b) });
  };
  for (const m of src.matchAll(BREAK)) {
    const end = m.index + m[0].length;
    const next = src.slice(end).trimStart()[0];
    if (next && /\p{Ll}/u.test(next)) continue;
    if (ABBR.test(src.slice(start, end))) continue;
    const isEmoji = /(?![©®™])\p{Extended_Pictographic}/u.test(m[0]);
    push(isEmoji || m[0] === '\n' ? m.index : end); start = end;
  }
  push(src.length);
  return out;
}

const tokens = (s) => new Set(key(s).split(' ').filter((w) => w.length > 2));
export function similar(a, b, limit = 0.6) {
  if (key(a) === key(b)) return true;
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return false;
  let n = 0; for (const t of A) if (B.has(t)) n++;
  return n / (A.size + B.size - n) >= limit;
}

/** Deterministic PRNG so the same order always gives the same ads. */
export function rng(seed) {
  let h = 2166136261;
  for (const c of String(seed)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}
