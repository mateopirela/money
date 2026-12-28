/**
 * Layouts. Each returns { ground, html } for a canvas. Text lives in fixed boxes (`box`) that shrink their type
 * until it fits; the photo lives in its own region and nothing is ever drawn on top of it.
 */
import { esc } from './text.mjs';
import { contrast } from './palette.mjs';

export const FORMATS = {
  '1x1': { width: 1080, height: 1080, safe: { t: 56, r: 56, b: 56, l: 56 } },
  '4x5': { width: 1080, height: 1350, safe: { t: 56, r: 56, b: 56, l: 56 } },
  // Zona segura unificada de Meta para Stories y Reels: 14 % arriba, 35 % abajo, 6 % a los lados.
  '9x16': { width: 1080, height: 1920, safe: { t: 270, r: 66, b: 672, l: 66 } },
};

const STAR = 'M12 1.8l3.1 6.6 7.2.9-5.3 5 1.4 7.1L12 17.9l-6.4 3.5L7 14.3l-5.3-5 7.2-.9z';
const stars = (n, color, size = 34) => (n ? `<div class="stars" data-stars="${n}">${Array.from({ length: 5 }, (_, i) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24"><path d="${STAR}" fill="${i < n ? color : 'none'}" stroke="${color}" stroke-width="1.4"/></svg>`).join('')}</div>` : '');
/** Text leaf. `cls` picks the voice; every leaf is measured by the visual check. */
const t = (text, cls, style = '') => (text ? `<div class="t ${cls}" data-t style="${style}">${esc(text)}</div>` : '');
/** Text box: {x,y,w,h}, fs = [max,min] size of the leading line; `valign` start|center|end|between. */
const box = ({ x, y, w, h }, [max, min], color, inner, { align = 'left', valign = 'start', gap = 28 } = {}) => {
  const j = { start: 'flex-start', center: 'center', end: 'flex-end', between: 'space-between' }[valign];
  return `<div class="box" data-box data-max="${max}" data-min="${min}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;color:${color};text-align:${align};align-items:${align === 'center' ? 'center' : 'stretch'};justify-content:${j};gap:${gap}px;--fs:${max}px">${inner}</div>`;
};
const panel = ({ x, y, w, h }, bg) => `<div class="panel" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${bg}"></div>`;
const rule = (color, h = 3) => `<div style="height:${h}px;background:${color};flex:none;align-self:stretch"></div>`;

/**
 * The untouched product photo inside a region. Packshots are scaled so that the PRODUCT fills the region (only the
 * flat background around it is cut) on a panel of that same background colour. Any other photo is shown whole.
 */
function photo(p, { x, y, w, h }, { pad = 50, ax = 0.5, ay = 0.5 } = {}) {
  const flat = !life(p); const b = flat ? p.bbox : { x: 0, y: 0, w: p.width, h: p.height };
  const m = flat ? pad : 0;
  const s = Math.min((w - 2 * m) / b.w, (h - 2 * m) / b.h);
  const cx = m + (w - 2 * m - b.w * s) * ax, cy = m + (h - 2 * m - b.h * s) * ay;
  const r = { x: x + cx, y: y + cy, w: b.w * s, h: b.h * s };
  return `<div class="panel" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;background:${flat ? p.bg : p.edge || 'transparent'}"><img data-img src="${p.src}" style="left:${cx - b.x * s}px;top:${cy - b.y * s}px;width:${p.width * s}px;height:${p.height * s}px"></div>`
    + `<div data-photo data-scale="${s.toFixed(3)}" style="position:absolute;pointer-events:none;left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px"></div>`;
}
const life = (p) => p.kind === 'lifestyle';
/** Wide products (and landscape photos) get the full width of the canvas, below the words. */
export const isWide = (p) => (life(p) ? p.width / p.height > 0.95 : p.bbox.w / p.bbox.h > 1.05);
const WIDE = { '1x1': { x: 0, y: 610, w: 1080, h: 470, line: 536 }, '4x5': { x: 0, y: 740, w: 1080, h: 610, line: 664 }, '9x16': { x: 0, y: 990, w: 1080, h: 780, line: 890 } };
const flatBg = (p, pal) => (life(p) ? pal.soft : p.bg);
const byline = (ad, color, starColor, size = 34) => `<div class="by">${stars(ad.image.stars, starColor, size)}${t(ad.image.attribution, 'label', `color:${color}`)}</div>`;
const names = (ad, main, quiet) => `<div class="names">${t(ad.image.brand, 'brand', `color:${main}`)}${t(ad.image.product, 'small', `color:${quiet}`)}</div>`;
/** In 9:16 the names sit left of the product, at the end of the safe zone. */
const foot = (ad, main, quiet, inner = '') => box({ x: 66, y: 990, w: 340, h: 252 }, [30, 28], main, inner + names(ad, main, quiet), { valign: 'end', gap: 26 });
/** Wide variant shared by the layouts: one line of credits and the product across the bottom. */
const wideBase = (ad, f, p, main, quiet, starColor) => {
  const z = WIDE[f.id], right = ad.image.attribution ? byline(ad, main, starColor, 30) : t(ad.image.product, 'small', `color:${quiet}`);
  return photo(p, z, { pad: 50, ax: life(p) ? 1 : 0.5, ay: life(p) ? (f.id === '9x16' ? 0 : 1) : 0.45 }) + box({ x: 66, y: z.line, w: f.width - 132, h: 56 }, [30, 28], main, `<div class="foot">${t(ad.image.brand, 'brand')}${right}</div>`, { valign: 'center' });
};
const isQ = (ad) => ad.headline.endsWith('?');
const isQuote = (ad) => /^“/.test(ad.headline);
const len = (s) => (s || '').length;

export const LAYOUTS = {
  /** Two solid blocks: the doubt shouted on the brand colour, the answer calm next to the product. */
  answer: {
    fits: (ad) => isQ(ad) && len(ad.body) <= 230,
    draw(ad, f, p, pal, v) {
      const top = v % 2 ? pal.accent : pal.brand, on = pal.on(top), g = flatBg(p, pal), ink = pal.on(g);
      const H = { '1x1': [0, 400], '4x5': [0, 520], '9x16': [0, 640] }[f.id][1]; const S = f.safe; const W = f.width;
      const tall = f.id === '9x16', y0 = tall ? S.t : 60;
      if (isWide(p)) {
        const h = { '1x1': 290, '4x5': 350, '9x16': 610 }[f.id], z = WIDE[f.id];
        return { ground: g, html: panel({ x: 0, y: 0, w: W, h }, top) + wideBase(ad, f, p, ink, pal.quiet(ink, g), pal.textOn(g)) + box({ x: 66, y: y0 - 8, w: W - 132, h: h - y0 - 26 }, [170, 76], on, t(ad.headline, 'shout'), { valign: 'end' })
          + box({ x: 66, y: h + 34, w: W - 132, h: z.line - h - 50 }, [60, 30], ink, t(ad.body, 'read')) };
      }
      const q = box({ x: 66, y: y0, w: W - 132, h: H - y0 - 44 }, f.id === '1x1' ? [168, 84] : [204, 96], on, t(ad.headline, 'shout'), { valign: 'end' });
      const a = { '1x1': { x: 66, y: 452, w: 500, h: 568 }, '4x5': { x: 66, y: 580, w: 480, h: 710 }, '9x16': { x: 66, y: 690, w: 948, h: 270 } }[f.id];
      const ph = { '1x1': { x: 600, y: 400, w: 480, h: 680 }, '4x5': { x: 570, y: 520, w: 510, h: 830 }, '9x16': { x: 420, y: 970, w: 660, h: 820 } }[f.id];
      return { ground: g, html: panel({ x: 0, y: 0, w: W, h: H }, top) + photo(p, ph, { pad: 38, ay: life(p) ? (tall ? 0 : 1) : 0.55, ax: life(p) ? 1 : 0.4 }) + q
        + box(a, [{ '1x1': 58, '4x5': 66, '9x16': 62 }[f.id], 30], ink, `<div class="col" style="gap:26px">${t(ad.body, 'read')}${ad.image.attribution ? byline(ad, pal.quiet(ink, g), pal.textOn(g), 30) : ''}</div>${tall ? '' : names(ad, ink, pal.quiet(ink, g))}`, { valign: tall ? 'start' : 'between' }) + (tall ? foot(ad, ink, pal.quiet(ink, g)) : '') };
    },
  },
  /** Editorial quote poster: big serif, lots of air, product standing at the bottom. */
  poster: {
    fits: (ad) => isQuote(ad) && len(ad.headline) <= 125,
    draw(ad, f, p, pal) {
      const g = flatBg(p, pal), ink = pal.on(g), c = pal.textOn(g), S = f.safe; const W = f.width;
      if (isWide(p)) return { ground: g, html: wideBase(ad, f, p, ink, pal.quiet(ink, g), c) + box({ x: 66, y: f.id === '9x16' ? S.t : 60, w: 948, h: WIDE[f.id].line - (f.id === '9x16' ? S.t : 60) - 30 }, [172, 58], c, t(ad.headline, 'serif hang')) };
      const q = { '1x1': { x: 66, y: 62, w: 948, h: 370 }, '4x5': { x: 66, y: 70, w: 948, h: 520 }, '9x16': { x: 66, y: S.t, w: 948, h: 500 } }[f.id];
      const a = { '1x1': { x: 66, y: 690, w: 400, h: 326 }, '4x5': { x: 66, y: 960, w: 400, h: 326 }, '9x16': { x: 66, y: 920, w: 340, h: 326 } }[f.id];
      const ph = { '1x1': { x: 480, y: 440, w: 600, h: 640 }, '4x5': { x: 430, y: 600, w: 650, h: 750 }, '9x16': { x: 420, y: 800, w: 660, h: 940 } }[f.id];
      if (life(p)) { ph.w -= Math.max(0, 490 - ph.x); ph.x = Math.max(490, ph.x); }
      return { ground: g, html: photo(p, ph, { pad: 40, ax: life(p) ? 1 : 0.6, ay: life(p) && f.id === '9x16' ? 0 : 1 }) + box(q, [{ '1x1': 146, '4x5': 172, '9x16': 158 }[f.id], 58], c, t(ad.headline, 'serif hang'))
        + box(a, [30, 28], ink, `${byline(ad, ink, c, 38)}${rule(c)}${names(ad, ink, pal.quiet(ink, g))}`, { valign: 'end', gap: 26 }) };
    },
  },
  /** The whole review, printed as it was written, with the line that sells marked by hand. */
  marker: {
    fits: (ad) => (isQuote(ad) && /^“/.test(ad.body) && ad.body.includes(ad.headline.replace(/[“”]|\.”$/g, ''))) || (isQ(ad) && /^“/.test(ad.body) && len(ad.body) <= 190),
    draw(ad, f, p, pal) {
      const g = pal.soft, ink = pal.on(g), W = f.width; const key = isQuote(ad) ? ad.headline.replace(/[“”]/g, '') : null;
      let html = esc(ad.body);
      if (key) html = html.replace(esc(key), (m) => `<mark style="background:${pal.accent};color:${ink}">${m}</mark>`);
      const R = { '1x1': [{ x: 66, y: 62, w: 948, h: 460 }, { x: 66, y: 640, w: 500, h: 378 }, { x: 0, y: 570, w: W, h: 510 }], '4x5': [{ x: 66, y: 72, w: 948, h: 620 }, { x: 66, y: 900, w: 460, h: 386 }, { x: 0, y: 745, w: W, h: 605 }], '9x16': [{ x: 66, y: 270, w: 948, h: 530 }, { x: 66, y: 920, w: 390, h: 326 }, { x: 0, y: 850, w: W, h: 1070 }] }[f.id];
      const head = isQ(ad) ? t(ad.headline, 'label', `color:${pal.textOn(g)};font-size:40px`) : '';
      if (isWide(p)) {
        const g2 = flatBg(p, pal), o2 = pal.on(g2), z = WIDE[f.id];
        return { ground: g2, html: panel({ x: 0, y: 0, w: W, h: z.line - 16 }, g) + wideBase(ad, f, p, o2, pal.quiet(o2, g2), pal.textOn(g2)) + box({ ...R[0], h: z.line - R[0].y - 40 }, [90, 40], ink, `${head}<div class="t grot" data-t style="line-height:1.24">${html}</div>`) };
      }
      const pic = life(p) ? { x: f.id === '9x16' ? 490 : 570, y: R[2].y, w: f.id === '9x16' ? 590 : 510, h: f.id === '9x16' ? 780 : R[2].h } : f.id === '9x16' ? { ...R[2], h: 780 } : R[2], band = flatBg(p, pal), on = pal.on(band);
      const ph = (life(p) ? '' : panel(R[2], band)) + photo(p, pic, { pad: 30, ax: life(p) ? 1 : 0.92, ay: life(p) ? (f.id === '9x16' ? 0 : 1) : 0.5 });
      return { ground: g, html: ph + box(R[0], [{ '1x1': 80, '4x5': 96, '9x16': 90 }[f.id], 42], ink, `${head}<div class="t grot" data-t style="line-height:1.24">${html}</div>`)
        + box(R[1], [30, 28], on, `${byline(ad, on, pal.textOn(band), 36)}${names(ad, on, pal.quiet(on, band))}`, { valign: 'end', gap: 34 }) };
    },
  },
  /** Specification sheet: a statement, the product and a ruled table of facts. */
  sheet: {
    fits: (ad) => (ad.image.facts || []).length >= 2 && !isQ(ad) && !ad.image.price && len(ad.headline) <= 95,
    draw(ad, f, p, pal) {
      const g = flatBg(p, pal), ink = pal.on(g), c = pal.textOn(g), tall = f.id === '9x16';
      const R = { '1x1': [{ x: 66, y: 62, w: 948, h: 270 }, { x: 66, y: 372, w: 500, h: 646 }, { x: 590, y: 350, w: 490, h: 730 }], '4x5': [{ x: 66, y: 70, w: 948, h: 400 }, { x: 66, y: 540, w: 500, h: 744 }, { x: 590, y: 500, w: 490, h: 850 }], '9x16': [{ x: 66, y: 270, w: 948, h: 270 }, { x: 66, y: 590, w: 948, h: 400 }, { x: 420, y: 1000, w: 660, h: 760 }] }[f.id];
      const rows = ad.image.facts.map((x) => `<div class="row" style="border-top:3px solid ${ink}">${t(x, 'cell')}</div>`).join('');
      if (isWide(p)) {
        const y = tall ? 270 : 60, m = { '1x1': 215, '4x5': 265, '9x16': 540 }[f.id];
        return { ground: g, html: wideBase(ad, f, p, ink, pal.quiet(ink, g), c) + box({ x: 66, y, w: 948, h: m - y }, [140, 54], c, t(ad.headline, 'heavy')) + box({ x: 66, y: m + 24, w: 948, h: WIDE[f.id].line - m - 34 }, [40, 27], ink, `<div class="col tight" style="gap:0">${rows}</div>`) };
      }
      return { ground: g, html: photo(p, R[2], { pad: 36, ay: life(p) ? (tall ? 0 : 1) : 0.4, ax: life(p) ? 1 : 0.5 }) + box(R[0], [{ '1x1': 140, '4x5': 190, '9x16': 140 }[f.id], 62], c, t(ad.headline, 'heavy'))
        + box(R[1], [f.id === '4x5' ? 46 : 42, 28], ink, `<div class="col" style="gap:0">${rows}</div>${tall ? '' : names(ad, ink, pal.quiet(ink, g))}`, { valign: tall ? 'start' : 'between' }) + (tall ? foot(ad, ink, pal.quiet(ink, g)) : '') };
    },
  },
  /** One number does the talking. */
  score: {
    fits: (ad) => /^Rated [\d.]+ out of 5$/.test(ad.headline) && /^[\d.]+ out of 5 from/.test(ad.image.rating || ''),
    draw(ad, f, p, pal) {
      const ground = pal.brand, on = pal.on(ground); const [num] = ad.image.rating.split(' '), rest = ad.image.rating.slice(num.length + 1);
      const acc = contrast(pal.accent, ground) >= 4.6 ? pal.accent : on;
      const R = { '1x1': [{ x: 60, y: 20, w: 480, h: 470 }, { x: 66, y: 510, w: 470, h: 506 }, { x: 580, y: 0, w: 500, h: 1080 }], '4x5': [{ x: 60, y: 40, w: 480, h: 490 }, { x: 66, y: 560, w: 470, h: 726 }, { x: 580, y: 0, w: 500, h: 1350 }] }[f.id];
      if (isWide(p)) {
        const g = flatBg(p, pal), ink = pal.on(g), y = f.id === '9x16' ? 270 : 40, h = WIDE[f.id].line - 24;
        return { ground: g, html: panel({ x: 0, y: 0, w: f.width, h }, ground) + wideBase(ad, f, p, ink, pal.quiet(ink, g), ink) + box({ x: 60, y, w: 560, h: h - y - 44 }, [500, 240], acc, t(num, 'number'), { valign: 'end' })
          + box({ x: 660, y, w: 354, h: h - y - 44 }, [68, 40], on, t(rest, 'heavy'), { valign: 'end' }) };
      }
      if (f.id === '9x16') {
        const g = flatBg(p, pal), ink = pal.on(g);
        return { ground: g, html: panel({ x: 0, y: 0, w: f.width, h: 760 }, ground) + photo(p, { x: 420, y: 800, w: 660, h: 940 }, { pad: 40, ax: life(p) ? 1 : 0.5 })
          + box({ x: 60, y: 270, w: 570, h: 430 }, [500, 260], acc, t(num, 'number'), { valign: 'end' })
          + box({ x: 660, y: 420, w: 354, h: 280 }, [64, 40], on, t(rest, 'heavy'), { valign: 'end' }) + foot(ad, ink, pal.quiet(ink, g)) };
      }
      return { ground, html: (life(p) ? panel(R[2], pal.soft) : '') + photo(p, R[2], { pad: 40, ax: life(p) ? 1 : 0.5, ay: life(p) ? 1 : 0.5 }) + box(R[0], [480, 260], acc, t(num, 'number'), { valign: 'end' })
        + box(R[1], [76, 44], on, `<div class="col" style="gap:24px">${t(rest, 'heavy')}</div>${names(ad, on, pal.quiet(on, ground))}`, { valign: 'between' }) };
    },
  },
  /** Price first, like a shelf label. Only live prices reach this layout. */
  shelf: {
    fits: (ad) => Boolean(ad.image.price),
    draw(ad, f, p, pal) {
      const g = flatBg(p, pal), lab = pal.accent, ink = pal.on(lab); const W = f.width;
      const R = { '1x1': [{ x: 0, y: 650, w: W, h: 430 }, { x: 0, y: 0, w: W, h: 650 }], '4x5': [{ x: 0, y: 850, w: W, h: 500 }, { x: 0, y: 0, w: W, h: 850 }], '9x16': [{ x: 0, y: 880, w: W, h: 1040 }, { x: 0, y: 190, w: W, h: 690 }] }[f.id];
      const top = R[0].y + 46, h = (f.id === '9x16' ? 1248 : f.height - 56) - top;
      const facts = (ad.image.facts || []).slice(0, 2).map((x) => t(x, 'cell')).join('');
      return { ground: g, html: photo(p, R[1], { pad: 44, ax: 0.5 }) + panel(R[0], lab)
        + box({ x: 60, y: top, w: 500, h }, [360, 120], ink, t(ad.image.price, 'number'), { valign: 'center' })
        + box({ x: 590, y: top, w: 424, h }, [38, 28], ink, `${ad.image.was ? `<div class="col" style="gap:10px">${t(ad.image.was, 'cell')}${t(ad.image.saving, 'heavy', 'font-size:64px')}</div>` : ''}<div class="col" style="gap:16px">${rule(ink)}${facts}${names(ad, ink, pal.quiet(ink, lab))}</div>`, { valign: ad.image.was ? 'between' : 'center', gap: 18 }) };
    },
  },
  /** Product hero: centred, catalogue-like, one line above. */
  stage: {
    fits: (ad) => len(ad.headline) <= 90 && !ad.image.price && !(ad.image.facts || []).length && (!ad.body || isQuote(ad)),
    draw(ad, f, p, pal, v) {
      const g = flatBg(p, pal), bar = v % 2 ? pal.accent : pal.brand, on = pal.on(bar), W = f.width;
      const R = { '1x1': [{ x: 0, y: 0, w: W, h: 350 }, { x: 0, y: 350, w: W, h: 620 }, 970], '4x5': [{ x: 0, y: 0, w: W, h: 440 }, { x: 0, y: 440, w: W, h: 790 }, 1230], '9x16': [{ x: 0, y: 0, w: W, h: 660 }, { x: 0, y: 740, w: W, h: 830 }, 676] }[f.id];
      const y = f.id === '9x16' ? 270 : 50; const ink = pal.on(g); const foot = f.id === '9x16' ? { x: 66, y: R[2], w: W - 132, h: 64 } : { x: 66, y: R[2] - 6, w: W - 132, h: 60 };
      const right = ad.image.attribution ? byline(ad, ink, pal.textOn(g), 30) : t(ad.image.product, 'small', `color:${pal.quiet(ink, g)}`);
      return { ground: g, html: panel(R[0], bar) + photo(p, R[1], { pad: 34 }) + box({ x: 66, y, w: W - 132, h: R[0].h - y - 40 }, [f.id === '1x1' ? 136 : 164, 56], on, t(ad.headline, isQuote(ad) ? 'serif hang' : 'heavy'), { valign: 'center' })
        + box(foot, [30, 28], ink, `<div class="foot">${t(ad.image.brand, 'brand')}${right}</div>`, { valign: 'center' }) };
    },
  },
  /** Vertical split: words on colour, product on its own half. */
  split: {
    fits: (ad, p) => !ad.image.price && len(ad.headline) <= 110 && len(ad.body) <= 200 && !(p && (life(p) ? p.width / p.height : p.bbox.w / p.bbox.h + 0.08) > 1.28),
    draw(ad, f, p, pal, v) {
      const ground = v % 2 ? pal.brand : pal.soft, on = pal.on(ground), quiet = pal.quiet(on, ground);
      const c = ground === pal.soft ? pal.textOn(ground) : on;
      const tall = f.id === '9x16';
      const R = { '1x1': [{ x: 60, y: 62, w: 510, h: 956 }, { x: 610, y: 0, w: 470, h: 1080 }], '4x5': [{ x: 60, y: 70, w: 500, h: 1214 }, { x: 610, y: 0, w: 470, h: 1350 }], '9x16': [{ x: 66, y: 270, w: 450, h: 976 }, { x: 560, y: 0, w: 520, h: 1920 }] }[f.id];
      const body = ad.body && ad.body !== ad.headline && !(isQuote(ad) && /^“/.test(ad.body));
      const style = isQuote(ad) ? 'serif' : 'heavy';
      return { ground, html: photo(p, R[1], { pad: 34, ay: tall ? 0.45 : life(p) ? 1 : 0.5, ax: life(p) ? 1 : 0.5 }) + box(R[0], [f.id === '4x5' ? 132 : 116, 50], c,
        `<div class="col" style="gap:30px">${t(ad.headline, style)}${body ? t(ad.body, 'read', `font-size:max(30px,calc(var(--fs)*.44));color:${on}`) : ''}${ad.image.attribution ? byline(ad, on, ground === pal.soft ? c : contrast(pal.accent, ground) >= 4.6 ? pal.accent : on, 32) : ''}</div>${names(ad, on, quiet)}`, { valign: 'between' }) };
    },
  },
};

export const CSS = `
*{margin:0;padding:0;box-sizing:border-box}
html,body{overflow:hidden;-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision}
body{position:relative;font-family:Archivo;font-kerning:normal}
.panel{position:absolute;overflow:hidden}.panel img{position:absolute;display:block;max-width:none}
.box{position:absolute;display:flex;flex-direction:column}
.col{display:flex;flex-direction:column}
.t{overflow-wrap:normal;hyphens:none;text-wrap:balance}
.shout{font:800 var(--fs)/.9 Archivo;font-stretch:70%;letter-spacing:-.014em;word-spacing:.05em}
.heavy{font:760 var(--fs)/.98 Archivo;font-stretch:84%;letter-spacing:-.02em;word-spacing:.05em}
.number{font:800 var(--fs)/.84 Archivo;font-stretch:66%;letter-spacing:-.02em;font-variant-numeric:lining-nums;white-space:nowrap}
.serif{font:480 var(--fs)/1.04 Newsreader;font-optical-sizing:auto;letter-spacing:-.024em}
.hang{text-indent:-.4em;padding-left:.4em}
.grot{font:560 var(--fs)/1.2 Bricolage;letter-spacing:-.022em;text-wrap:pretty}
.read{font:480 var(--fs)/1.24 Newsreader;letter-spacing:-.008em;text-wrap:pretty}
.cell{font:560 var(--fs)/1.2 Archivo;font-stretch:94%;letter-spacing:-.008em;text-wrap:pretty}
.row{padding:22px 0 26px}.tight .row{padding:13px 0 15px}
.label{font:640 30px/1.2 Archivo;font-stretch:96%}
.brand{font:780 34px/1.15 Archivo;font-stretch:92%;letter-spacing:-.012em}
.small{font:500 28px/1.25 Archivo;font-stretch:94%}
.names{display:flex;flex-direction:column;gap:4px}
.by{display:flex;flex-wrap:wrap;align-items:center;gap:10px 18px}.stars{display:flex;gap:5px;flex:none}.stars svg{display:block}
.foot{display:flex;align-items:center;justify-content:space-between;gap:30px;width:100%}
mark{padding:.02em .1em;margin:0 -.1em;box-decoration-break:clone;-webkit-box-decoration-break:clone}
`;
