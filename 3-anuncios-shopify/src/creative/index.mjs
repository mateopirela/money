import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from '../core/config.mjs';
import { buildMenu, assemble } from './menu.mjs';
import { extractivePicks, claudePicks, makeSelector } from './writers.mjs';
import { checkAd } from './check.mjs';
import { judgeAds, judgeEnabled } from './judge.mjs';
import { FORMATS, LAYOUTS } from './layouts.mjs';
import { openStudio, save } from './render.mjs';

export { checkAd } from './check.mjs';
const MAX = 20;
/** Preferred looks per kind of ad; the first ones are tried first and rotated so neighbours look different. */
const LOOKS = { objection: ['answer', 'split', 'marker'], testimonial: ['poster', 'marker', 'split', 'stage'], facts: ['score', 'sheet', 'stage', 'split'], offer: ['shelf'], comparison: ['split', 'stage'] };

/** Picks or full ads (from an external agent) → checked ads, without near duplicates. */
function select(items, { brief, menu, count, choose, rejected }) {
  const ads = [];
  const source = items[Symbol.iterator](); // compartido entre rondas: un for..of lo cerraría al salir
  while (ads.length < count) {
    const { value: it, done } = source.next(); if (done) break;
    let ad;
    try { ad = Array.isArray(it?.claims) ? { ...it, body: it.body || '', image: { ...it.image } } : assemble(it, brief, menu); } catch (e) { rejected.push({ headline: String(it?.headline ?? '').slice(0, 140), reasons: [`cannot_assemble: ${e.message}`] }); continue; }
    const c = checkAd(ad, brief);
    if (!c.ok) { rejected.push({ headline: String(ad.headline ?? ''), reasons: c.reasons }); continue; }
    const dup = choose(ad);
    if (dup) { rejected.push({ headline: ad.headline, reasons: [dup] }); continue; }
    ads.push(ad);
  }
  return ads;
}

/**
 * createAds({ brief, count, outDir, avoid?, seed?, brand?, copy? }) → AdSet (see ARQUITECTURA.md).
 * `copy` = picks or full ads written elsewhere; they go through exactly the same checks and are not topped up.
 */
export async function createAds({ brief, count, outDir, avoid = [], seed, brand = {}, copy = null }) {
  count = Math.max(1, Math.min(MAX, Math.floor(Number(count) || 1)));
  brief = { ...brief, reviews: brief.reviews || [], siteFacts: brief.siteFacts || [], objections: brief.objections || [], store: { ...brief.store, ...(brand.name ? { name: brand.name } : {}), ...(brand.colors?.length ? { colors: brand.colors } : {}) } };
  mkdirSync(outDir, { recursive: true });
  const menu = buildMenu(brief), rejected = [], choose = makeSelector(avoid); let costUsd = 0, writer = 'extractive', queue = [];
  const spare = count + 6; // algunos caen en el control visual
  // Con clave de API, cada anuncio pasa además por el juez: sin su visto bueno no se dibuja, y si no contesta se lanza un error reintentable.
  const approve = async (ads) => {
    if (!ads.length || !judgeEnabled()) return ads;
    let r; try { r = await judgeAds(ads, brief); } catch (e) { e.costUsd = costUsd + (e.costUsd || 0); throw e; }
    costUsd += r.costUsd;
    return ads.filter((ad, n) => { const v = r.verdicts[n]; if (v?.ok !== true) rejected.push({ headline: ad.headline, reasons: [v?.reason || 'judge:no_verdict'] }); return v?.ok === true; });
  };
  if (copy) { queue = await approve(select(copy, { brief, menu, count: MAX, choose, rejected })); writer = 'claude'; } else {
    if (judgeEnabled()) {
      try {
        const r = await claudePicks(brief, menu, { count, avoid }); costUsd = r.costUsd;
        queue = select(r.picks, { brief, menu, count: spare, choose, rejected });
        if (queue.length) writer = 'claude';
        if (queue.length < Math.min(count, r.picks.length) / 2) rejected.push({ headline: '', reasons: ['claude_copy_mostly_rejected: topped up by the extractive writer'] });
      } catch (e) { costUsd = e.costUsd || 0; rejected.push({ headline: '', reasons: [`claude_unavailable: ${e.message}`] }); }
      queue = await approve(queue);
      if (!queue.length) writer = 'extractive';
    }
    const picks = extractivePicks(brief, menu, { seed: seed ?? brief.store.domain }).values();
    for (let round = 0; round < 4 && queue.length < (round ? count + 2 : spare); round++) {
      const own = select(picks, { brief, menu, count: spare - queue.length, choose, rejected });
      if (!own.length) break;
      queue.push(...await approve(own));
    }
  }
  const result = { ads: [], rejected, writer, costUsd };
  if (!queue.length) return result;

  const studio = await openStudio();
  try {
    const photo = await studio.loadPhoto(brief.product.images || []);
    const used = {}; let last = '';
    for (const ad of queue) {
      if (result.ads.length >= count) break;
      const id = `ad${String(result.ads.length + 1).padStart(2, '0')}`;
      const prefer = LOOKS[ad.concept] || [];
      const looks = Object.keys(LAYOUTS).filter((l) => LAYOUTS[l].fits(ad, photo) && prefer.includes(l))
        .sort((a, b) => (a === last) - (b === last) || (used[a] || 0) - (used[b] || 0) || prefer.indexOf(a) - prefer.indexOf(b));
      const files = [], problems = []; let look = null;
      for (const l of looks) { // el mismo diseño en los tres formatos, o se prueba otro
        const shots = {}; const v = Math.floor((used[l] || 0)); let ok = true;
        for (const format of Object.keys(FORMATS)) {
          const r = await studio.draw(ad, l, format, photo, brief.store.colors, v);
          if (r.issues.length) { ok = false; problems.push(`visual:${l}/${format}: ${r.issues.join(', ')}`); break; }
          shots[format] = r.png;
        }
        if (!ok) continue;
        look = l;
        for (const [format, png] of Object.entries(shots)) { const path = resolve(outDir, `${id}-${format}.png`); save(path, png); files.push({ format, path, width: FORMATS[format].width, height: FORMATS[format].height }); }
        break;
      }
      if (!look) { rejected.push({ headline: ad.headline, reasons: problems.length ? problems : ['visual:no_layout_for_this_copy'] }); continue; }
      used[look] = (used[look] || 0) + 1; last = look;
      result.ads.push({ ...ad, id, layout: look, files, checks: { ...checkAd(ad, brief).checks, visual: 'pass' } });
    }
  } finally { await studio.close(); }
  return result;
}
