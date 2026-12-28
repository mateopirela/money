import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { resolve, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { config, ROOT } from '../core/config.mjs';
import { safeFetch } from '../core/net.mjs';
import { kvSet, now } from '../core/db.mjs';
import { CSS, FORMATS, LAYOUTS } from './layouts.mjs';
import { palette, contrast } from './palette.mjs';
import { imageTexts } from './check.mjs';
import { norm } from './text.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const font = (family, file, extra = '') => `@font-face{font-family:${family};src:url(data:font/woff2;base64,${readFileSync(resolve(HERE, 'fonts', file)).toString('base64')}) format('woff2');font-weight:100 900;${extra}}`;
let fontCss;
const fonts = () => (fontCss ??= font('Archivo', 'archivo-latin-wdth-normal.woff2', 'font-stretch:62% 125%;') + font('Newsreader', 'newsreader-latin-opsz-normal.woff2') + font('Bricolage', 'bricolage-grotesque-latin-opsz-normal.woff2'));

/** The type comes from the bytes, never from the server's header. SVG is refused (it can carry code and text). */
export function sniff(b) {
  if (b.length < 100) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (/^GIF8[79]a/.test(b.toString('latin1', 0, 6))) return 'image/gif';
  if (/^ftyp(avif|avis)/.test(b.toString('latin1', 4, 12))) return 'image/avif';
  return null;
}
/** Shopify serves any width on request: ask for enough pixels. */
export function bigger(url, width = 1800) {
  const u = new URL(url);
  if (u.hostname !== 'cdn.shopify.com' && !u.pathname.startsWith('/cdn/shop/')) return u.href;
  u.pathname = u.pathname.replace(/_(\d+x\d*|\d*x\d+|pico|icon|thumb|small|compact|medium|large|grande|master)(_crop_\w+)?(@\dx)?(?=\.\w+$)/, '');
  for (const k of ['height', 'crop']) u.searchParams.delete(k);
  u.searchParams.set('width', String(width));
  return u.href;
}
async function download(url) {
  const fx = /^fixture:([\w-]+\.(png|jpe?g|webp))$/.exec(url);
  if (fx) return readFileSync(resolve(ROOT, 'tests/fixtures', basename(fx[1])));
  for (const u of new Set([bigger(url), url])) {
    try { const r = await safeFetch(u, { headers: { accept: 'image/avif,image/webp,image/png,image/jpeg' } }); if (r.ok && sniff(r.body)) return r.body; } catch (e) { if (e.code === 'blocked_host') throw e; }
  }
  return null;
}

/** In the page: size, background and product box of a photo. */
async function analyse(src) {
  const img = new Image(); img.src = src;
  try { await img.decode(); } catch { return null; }
  const W = img.naturalWidth, H = img.naturalHeight, k = Math.min(1, 600 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, at = (x, y) => { const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
  const sides = [[], [], [], []];
  for (let x = 0; x < w; x++) { sides[0].push(at(x, 1)); sides[1].push(at(x, h - 2)); } for (let y = 0; y < h; y++) { sides[2].push(at(1, y)); sides[3].push(at(w - 2, y)); }
  const all = sides.flat(), clear = all.filter((p) => p[3] < 10).length / all.length > 0.9;
  const med = [0, 1, 2].map((i) => all.map((p) => p[i]).sort((a, b) => a - b)[all.length >> 1]);
  const off = (p, lim) => (clear ? p[3] > 24 : Math.max(...[0, 1, 2].map((i) => Math.abs(p[i] - med[i]))) > lim);
  const flat = clear || sides.every((s) => s.filter((p) => off(p, 5)).length / s.length < 0.03);
  // tono del borde izquierdo: rellena el hueco junto a una foto con fondo, en vez de dejar un recuadro suelto
  const edge = `#${[0, 1, 2].map((i) => sides[2].map((p) => p[i]).sort((a, b) => a - b)[h >> 1].toString(16).padStart(2, '0')).join('')}`;
  const out = { width: W, height: H, kind: 'lifestyle', bg: null, bbox: null, edge };
  if (!flat) return out;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (off(at(x, y), 12)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 - x0 < w * 0.08 || y1 - y0 < h * 0.08) return out;
  return { ...out, kind: clear ? 'cutout' : 'packshot', bg: clear ? null : `#${med.map((v) => v.toString(16).padStart(2, '0')).join('')}`, bbox: { x: x0 / k, y: y0 / k, w: (x1 - x0 + 1) / k, h: (y1 - y0 + 1) / k } };
}

/** In the page: shrink every box's leading type until its content fits. */
function fit() {
  for (const b of document.querySelectorAll('[data-box]')) {
    // Se miden los hijos, no scrollHeight: con justify-content:end lo que rebosa por arriba no cuenta como scroll.
    const inside = () => { const B = b.getBoundingClientRect(); let sum = -parseFloat(getComputedStyle(b).rowGap); for (const c of b.children) { const r = c.getBoundingClientRect(); if (r.top < B.top - 1 || r.bottom > B.bottom + 1) return false; sum += r.height + parseFloat(getComputedStyle(b).rowGap); } return sum <= B.height + 1; };
    const ok = () => inside() && [b, ...b.querySelectorAll('[data-t]')].every((e) => e.scrollWidth <= e.clientWidth + 1);
    let lo = +b.dataset.min, hi = +b.dataset.max; const set = (v) => b.style.setProperty('--fs', `${v}px`);
    set(hi); if (ok()) continue;
    while (hi - lo > 1) { const m = (lo + hi) / 2; set(m); if (ok()) lo = m; else hi = m; }
    set(Math.floor(lo));
  }
}

/** In the page: measure what was really drawn. */
function measure() {
  const rect = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height });
  const texts = [...document.querySelectorAll('[data-t]')].map((e) => {
    const range = document.createRange(); range.selectNodeContents(e); const cs = getComputedStyle(e);
    const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.bottom / 8))).size;
    const box = e.closest('[data-box]');
    const marks = [...e.querySelectorAll('mark')].map((m) => [getComputedStyle(m).color, getComputedStyle(m).backgroundColor]);
    let words = 0; const last = (e.textContent.trim().match(/\S+$/) || [''])[0]; if (last) words = last.length;
    return { text: e.textContent, r: rect(range.getBoundingClientRect()), size: parseFloat(cs.fontSize), color: cs.color, opacity: cs.opacity, family: cs.fontFamily, marks, lines, words, line: parseFloat(cs.lineHeight),
      over: [...box.children].some((c) => { const r = c.getBoundingClientRect(), B = box.getBoundingClientRect(); return r.top < B.top - 1.5 || r.bottom > B.bottom + 1.5; }) || e.scrollWidth > e.clientWidth + 1 || box.scrollWidth > box.clientWidth + 1 };
  });
  const panels = [...document.querySelectorAll('.panel')].map((e) => ({ r: rect(e.getBoundingClientRect()), bg: getComputedStyle(e).backgroundColor }));
  const img = document.querySelector('[data-img]'), ph = document.querySelector('[data-photo]');
  const loose = []; const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) if (walk.currentNode.data.trim() && !walk.currentNode.parentElement.closest('[data-t]')) loose.push(walk.currentNode.data);
  return { texts, panels, loose, ground: getComputedStyle(document.body).backgroundColor, stars: document.querySelector('[data-stars]')?.dataset.stars,
    fonts: ['Archivo', 'Newsreader', 'Bricolage'].every((n) => document.fonts.check(`20px ${n}`)),
    photo: ph && { r: rect(ph.getBoundingClientRect()), scale: +ph.dataset.scale, loaded: Boolean(img?.complete && img.naturalWidth), ratio: img ? (img.width / img.height) / (img.naturalWidth / img.naturalHeight) : 0, filter: img && getComputedStyle(img).filter + getComputedStyle(img).mixBlendMode + getComputedStyle(img).opacity } };
}

const toHex = (c) => { const m = c.match(/[\d.]+/g).map(Number); return m[3] === 0 ? null : `#${m.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`; };
const hit = (a, b, slack = 2) => a.x + slack < b.x + b.w && b.x + slack < a.x + a.w && a.y + slack < b.y + b.h && b.y + slack < a.y + a.h;
export const MIN_FONT = 26;

/** Rules over the measurement. Pure, so it can be tested without a browser. */
export function visualIssues(m, f, ad) {
  const out = []; const S = f.safe;
  if (!m.fonts) out.push('fonts_not_loaded');
  if (m.loose.length) out.push('text_outside_measured_boxes');
  if (!m.texts.length) out.push('no_text');
  const allowed = Object.values(imageTexts(ad)).filter(Boolean).map(norm);
  for (const t of m.texts) {
    const id = `"${t.text.slice(0, 24)}"`;
    if (!allowed.some((a) => a.includes(norm(t.text)))) out.push(`unchecked_text ${id}`);
    if (t.over) out.push(`overflow ${id}`);
    if (t.size < MIN_FONT) out.push(`font_too_small ${id}`);
    // El interlineado apretado deja la caja del texto algo mayor que la tinta: se descuenta.
    const slack = Math.max(0, t.size * 1.2 - t.line) / 2 + 2;
    if (t.r.x < S.l - 14 || t.r.x + t.r.w > f.width - S.r + 14 || t.r.y < S.t - 14 - slack || t.r.y + t.r.h > f.height - S.b + 14 + slack) out.push(`outside_safe_zone ${id}`);
    if (m.photo && hit(t.r, m.photo.r, slack)) out.push(`text_over_product ${id}`);
    const under = m.panels.filter((p) => toHex(p.bg) && hit(t.r, p.r, slack));
    const grounds = under.length ? [toHex(under.at(-1).bg)] : [toHex(m.ground)];
    if (under.length && under.some((p) => t.r.x + slack < p.r.x || t.r.x + t.r.w - slack > p.r.x + p.r.w || t.r.y + slack < p.r.y || t.r.y + t.r.h - slack > p.r.y + p.r.h)) grounds.push(toHex(m.ground));
    if (grounds.some((g) => contrast(toHex(t.color), g) < 4.5) || t.opacity !== '1') out.push(`low_contrast ${id}`);
    if (t.marks.some(([c, b]) => contrast(toHex(c), toHex(b)) < 4.5)) out.push(`low_contrast ${id}`);
  }
  for (let i = 0; i < m.texts.length; i++) for (let j = i + 1; j < m.texts.length; j++) {
    const a = m.texts[i], b = m.texts[j], s = Math.max(a.size - a.line * 0.8, b.size - b.line * 0.8, 2) + 4;
    if (hit(a.r, b.r, s)) out.push(`text_overlap "${a.text.slice(0, 16)}" / "${b.text.slice(0, 16)}"`);
  }
  const p = m.photo;
  if (!p?.loaded) out.push('product_image_missing'); else {
    const vis = Math.max(0, Math.min(p.r.x + p.r.w, f.width) - Math.max(p.r.x, 0)) * Math.max(0, Math.min(p.r.y + p.r.h, f.height) - Math.max(p.r.y, 0));
    if (vis < p.r.w * p.r.h * 0.995) out.push('product_cropped');
    if (vis < f.width * f.width * 0.09 || Math.max(p.r.w, p.r.h) < 380) out.push('product_too_small');
    if (p.scale > 2) out.push('product_image_low_resolution');
    if (Math.abs(p.ratio - 1) > 0.01 || p.filter !== 'nonenormal1') out.push('product_altered');
    if (f.id === '9x16' && p.r.y + p.r.h / 2 > f.height * 0.72) out.push('product_outside_safe_zone');
  }
  if (m.stars && Number(m.stars) !== ad.image?.stars) out.push('stars_do_not_match');
  return [...new Set(out)];
}

/** Chromium abre fotos y textos de terceros junto a las claves: en producción, sin sandbox no se dibuja. */
async function launch() {
  const { chromiumPath } = config();
  const opts = { headless: true, executablePath: chromiumPath && existsSync(chromiumPath) ? chromiumPath : undefined, args: ['--disable-lcd-text', '--force-color-profile=srgb', '--font-render-hinting=none', '--disable-gpu'] };
  try { return await chromium.launch({ ...opts, chromiumSandbox: true }); } catch (e) {
    if (!/sandbox/i.test(String(e.message).split('Call log:')[0])) throw e;
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_CHROMIUM_WITHOUT_SANDBOX !== 'true') throw Object.assign(new Error('Chromium cannot start its sandbox on this host (it needs a non-root user and user namespaces)'), { code: 'no_sandbox' });
    return chromium.launch({ ...opts, chromiumSandbox: false });
  }
}
/** ¿Se puede dibujar aquí? Lo guarda para que `switches` no venda lo que no se puede entregar. */
export async function checkStudio() {
  let state = { ok: true, error: null };
  try { await (await launch()).close(); } catch (e) { state = { ok: false, error: e.code === 'no_sandbox' ? e.message : `Chromium does not start: ${String(e.message).split('\n')[0].slice(0, 150)}` }; }
  kvSet('studio', { ...state, at: now() });
  return state;
}

export async function openStudio() {
  const browser = await launch();
  const context = await browser.newContext({ viewport: { width: 1080, height: 1080 }, deviceScaleFactor: 1, offline: true, serviceWorkers: 'block' });
  await context.route('**/*', (r) => r.abort()); // las imágenes y fuentes ya van dentro de la página
  const page = await context.newPage(); page.setDefaultTimeout(30_000);
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">`;

  return {
    close: () => browser.close(),
    /** First image of the product that is a real, big enough photo. */
    async loadPhoto(images) {
      const errors = [];
      for (const { url } of images.slice(0, 4)) {
        const body = await download(url); const type = body && sniff(body);
        if (!type) { errors.push('not_an_image'); continue; }
        await page.setContent(`<!doctype html>${csp}`); const src = `data:${type};base64,${body.toString('base64')}`;
        const a = await page.evaluate(analyse, src);
        if (!a) { errors.push('cannot_decode'); continue; }
        if (Math.max(a.width, a.height) < 500 || a.width / a.height > 2.6 || a.height / a.width > 3.2) { errors.push('too_small_or_extreme_ratio'); continue; }
        return { ...a, src };
      }
      throw Object.assign(new Error(`no usable product photo: ${errors.join(', ')}`), { code: 'no_product_image', permanent: true });
    },
    /** Draws one ad in one format. Returns { png } or { issues }. */
    async draw(ad, layout, format, photo, colors, variant = 0) {
      const f = { id: format, ...FORMATS[format] }, pal = palette(colors);
      const d = LAYOUTS[layout].draw(ad, f, { ...photo, bg: photo.bg || pal.soft }, pal, variant);
      await page.setViewportSize({ width: f.width, height: f.height });
      await page.setContent(`<!doctype html><html lang="en"><meta charset="utf-8">${csp}<style>${fonts()}${CSS}body{width:${f.width}px;height:${f.height}px;background:${d.ground}}</style><body>${d.html}</body></html>`);
      await page.evaluate(async () => { await Promise.all(['400 20px Archivo', '400 20px Newsreader', '400 20px Bricolage'].map((x) => document.fonts.load(x))); await document.fonts.ready; await Promise.all([...document.images].map((i) => i.decode().catch(() => {}))); });
      await page.evaluate(fit);
      const issues = visualIssues(await page.evaluate(measure), f, ad);
      return issues.length && !process.env.CREATIVE_DEBUG ? { issues } : { png: await page.screenshot({ type: 'png' }), issues };
    },
  };
}
export const save = (file, png) => writeFileSync(file, png);
