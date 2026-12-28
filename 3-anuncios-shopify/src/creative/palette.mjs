/** Brand colours → a small palette where every text/ground pair is guaranteed readable. */
const parse = (h) => { const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(h || '').trim()); if (!m) return null; const x = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]; return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)); };
const hex = (c) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
export const mix = (a, b, t) => hex(parse(a).map((v, i) => v + (parse(b)[i] - v) * t));
export const lum = (h) => { const [r, g, b] = parse(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const chroma = (h) => { const c = parse(h); return Math.max(...c) - Math.min(...c); };
const hue = (h) => { const [r, g, b] = parse(h), M = Math.max(r, g, b), d = M - Math.min(r, g, b) || 1; return 60 * (M === r ? ((g - b) / d + 6) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4); };

export function palette(colors) {
  const list = [...new Set((colors || []).map(parse).filter(Boolean).map(hex))];
  const vivid = list.filter((c) => chroma(c) >= 40 && lum(c) < 0.85);
  const dark = list.filter((c) => lum(c) < 0.12 && chroma(c) < 40);
  let brand = vivid[0] || dark[0] || '#23262b';
  const ink = mix(brand, '#0b0b0c', lum(brand) < 0.05 ? 0.55 : 0.86);
  while (Math.max(contrast(brand, '#ffffff'), contrast(brand, ink)) < 5) brand = mix(brand, '#000000', 0.08);
  const far = (a, b) => { const d = Math.abs(hue(a) - hue(b)); return Math.min(d, 360 - d); };
  const second = vivid.find((c) => c !== vivid[0] && (far(c, brand) > 25 || Math.abs(lum(c) - lum(brand)) > 0.25));
  let accent = second || mix(brand, '#ffffff', vivid.length ? 0.72 : 0.84);
  while (contrast(accent, ink) < 6) accent = mix(accent, '#ffffff', 0.1);
  const soft = list.find((c) => lum(c) > 0.8 && lum(c) < 0.97 && chroma(c) < 40) || mix(brand, '#ffffff', 0.91);
  const on = (bg) => (contrast(bg, '#ffffff') >= 4.6 ? '#ffffff' : ink);
  const quiet = (fg, bg) => { let t = 0.34, c; do { c = mix(fg, bg, t); t -= 0.04; } while (contrast(c, bg) < 4.8 && t > 0); return contrast(c, bg) < 4.8 ? fg : c; };
  /** Brand colour as text on a light ground, darkened until it reads. Light brands (yellow) would turn to mud: use ink. */
  const textOn = (bg) => { if (lum(brand) > 0.42 && lum(bg) > 0.5) return on(bg); let c = brand; for (let i = 0; i < 30 && contrast(c, bg) < 4.8; i++) c = mix(c, ink, 0.12); return contrast(c, bg) < 4.8 ? on(bg) : c; };
  return { brand, accent, soft, ink, on, quiet, textOn };
}
