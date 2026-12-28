// Informes públicos por nicho. Una vez por semana y nicho: lee las marcas fijas, compara con la semana
// anterior y publica solo si hay materia. Coste normal: unos $0.012 por nicho y semana; tope duro: NICHE_CAP_USD.
import { readFileSync } from 'node:fs';
import { addDays, weekKey } from '../core/util.mjs';
import { alert, dep, errName, listAll } from './deps.mjs';
import { aggregate, brandFacts, holdReason, MIN_BRANDS } from './facts.mjs';
import { applyGrowthDecisions } from './metrics.mjs';

const FILE = JSON.parse(readFileSync(new URL('./niches.json', import.meta.url), 'utf8'));
export const nicheList = (ctx) => ctx.deps?.niches ?? FILE.niches;
export const nicheBySlug = (ctx, slug) => nicheList(ctx).find((n) => n.slug === slug) || null;

export const NICHE_CAP_USD = 0.04;
const PER_BRAND_WORST_USD = 0.008; // lo que se reserva antes de empezar una marca
const MAX_TRIES = 4; // por semana; el ciclo pasa a diario
const LEASE_MS = 10 * 60_000;
const PARALLEL = 2;
const HELD_WEEKS_TO_PAUSE = 4;
/** Motivos que otro intento de esta semana puede arreglar. Una semana tranquila seguirá siéndolo. */
const RETRYABLE = new Set(['few_brands', 'few_products', 'no_comparison']);

/** Estado del nicho en el almacén; se crea con lo que diga niches.json. */
export async function nicheState(ctx, niche) {
  await ctx.store.insert('niches', niche.slug, {
    status: niche.start, activatedAt: niche.start === 'active' ? ctx.now().toISOString() : null, hidden: [], heldWeeks: 0,
  });
  return ctx.store.get('niches', niche.slug);
}
const isRemoved = (state, domain) => (state?.hidden || []).some((h) => h.domain === domain && !h.week);

export async function runNicheWeek(ctx) {
  const summary = { week: weekKey(ctx.now()), published: [], held: [], skipped: [], costUsd: 0 };
  for (const niche of nicheList(ctx)) {
    const state = await nicheState(ctx, niche);
    if (state.status !== 'active') continue;
    try {
      const r = await runOne(ctx, niche, summary.week);
      summary[r.outcome].push(r.reason ? { slug: niche.slug, reason: r.reason } : niche.slug);
      summary.costUsd += r.costUsd || 0;
    } catch (e) {
      ctx.log('niche_error', { slug: niche.slug, error: errName(e) });
      summary.skipped.push({ slug: niche.slug, reason: 'error' });
    }
  }
  summary.costUsd = Math.round(summary.costUsd * 1e6) / 1e6;
  try { summary.decisions = (await applyGrowthDecisions(ctx)).applied; } catch (e) { ctx.log('growth_decisions_error', { error: errName(e) }); }
  return summary;
}

async function runOne(ctx, niche, week) {
  const reportId = `${niche.slug}:${week}`;
  if (await ctx.store.get('nicheReports', reportId)) return { outcome: 'skipped', reason: 'already_published' };

  // Reserva: dos ciclos a la vez no pagan ni publican dos veces.
  const nowMs = ctx.now().getTime();
  let why = null;
  const state = await ctx.store.update('niches', niche.slug, (s) => {
    const run = s.run?.week === week ? s.run : { week, tries: 0, spentUsd: 0 };
    why = run.closed ? 'closed' : run.until > nowMs ? 'busy' : run.tries >= MAX_TRIES ? 'tries' : null;
    return why ? undefined : { ...s, run: { ...run, tries: run.tries + 1, until: nowMs + LEASE_MS } };
  });
  if (why) return { outcome: 'skipped', reason: why };

  const brands = niche.brands.filter((b) => !isRemoved(state, b.domain));
  const { snaps, costUsd } = await collectBrands(ctx, brands, NICHE_CAP_USD - state.run.spentUsd);
  const lastWeek = addDays(week, -7).toISOString().slice(0, 10);
  const facts = []; const signals = [];
  for (const b of brands) {
    const cur = snaps.get(b.domain) || null;
    const prev = await ctx.store.get('snapshots', `${b.domain}:${lastWeek}`);
    const f = brandFacts(b, prev, cur, niche, ctx.now());
    facts.push(f);
    if (cur && f.compared) signals.push(...await strongChanges(ctx, prev, cur, b));
  }
  const agg = aggregate(facts);
  const earlier = await ctx.store.list('nicheReports', { where: { slug: niche.slug }, limit: 1 });
  const reason = holdReason(agg, earlier.length > 0);
  const lastTry = state.run.tries >= MAX_TRIES;
  const closed = !reason || !RETRYABLE.has(reason) || lastTry;
  if (!reason) {
    const at = ctx.now().toISOString();
    await ctx.store.insert('nicheReports', reportId, {
      slug: niche.slug, week, comparedWith: agg.compared ? lastWeek : null, brands: facts, signals, publishedAt: at, costUsd: state.run.spentUsd + costUsd,
    });
  }
  const after = await ctx.store.update('niches', niche.slug, (s) => ({
    ...s, heldWeeks: !reason ? 0 : (s.heldWeeks || 0) + (closed ? 1 : 0),
    run: { ...s.run, spentUsd: s.run.spentUsd + costUsd, until: 0, closed, reason },
  }));
  ctx.log('niche_week', { slug: niche.slug, week, outcome: reason ? 'held' : 'published', reason, brands: agg.brands, costUsd });
  if (after.heldWeeks >= HELD_WEEKS_TO_PAUSE) {
    await alert(ctx, { id: `niche-held:${niche.slug}`, kind: 'growth', message: `The ${niche.name} report has not been publishable for ${after.heldWeeks} weeks (${reason}).` });
  }
  return reason ? { outcome: 'held', reason, costUsd } : { outcome: 'published', costUsd };
}

/** Lee las marcas de dos en dos y para antes de poder pasar del tope. */
async function collectBrands(ctx, brands, budgetUsd) {
  const collect = await dep(ctx, 'collectSnapshot');
  const week = weekKey(ctx.now());
  const snaps = new Map();
  let spent = 0;
  for (let i = 0; i < brands.length; i += PARALLEL) {
    const batch = brands.slice(i, i + PARALLEL);
    if (spent + batch.length * PER_BRAND_WORST_USD > budgetUsd) { ctx.log('niche_cap', { spentUsd: spent }); break; }
    await Promise.all(batch.map(async (b) => {
      // El coste de la foto es acumulado de la semana: solo cuenta lo que se sumó ahora.
      const before = (await ctx.store.get('snapshots', `${b.domain}:${week}`))?.costUsd || 0;
      try {
        const s = await collect(ctx, b.domain, { customerId: 'niche', sources: ['products', 'metaAds'], name: b.name });
        snaps.set(b.domain, s);
        spent += Math.max(0, (s.costUsd || 0) - before);
      } catch (e) {
        spent += PER_BRAND_WORST_USD; // no se sabe si cobró
        ctx.log('niche_brand_error', { domain: b.domain, error: errName(e) });
      }
    }));
  }
  return { snaps, costUsd: Math.round(spent * 1e6) / 1e6 };
}

const SIGNAL_KINDS = new Set(['price_drop', 'out_of_stock', 'new_product', 'new_ads']);
/** Cambios de gravedad 3 que justifican escribir a un competidor. No se publican. Nunca quejas de clientes. */
async function strongChanges(ctx, prev, cur, brand) {
  try {
    const diff = await dep(ctx, 'diffSnapshots');
    return diff(prev, cur).filter((c) => c.severity === 3 && SIGNAL_KINDS.has(c.kind) && /^https:/.test(c.url || ''))
      .slice(0, 3).map((c) => ({ id: c.id, domain: brand.domain, brand: brand.name, kind: c.kind, title: c.title, evidence: c.evidence, url: c.url, at: c.at }));
  } catch (e) { ctx.log('niche_diff_error', { domain: brand.domain, error: errName(e) }); return []; }
}

// ---------- lectura para las páginas ----------

/** Aplica retiradas y correcciones. Devuelve null si lo que queda ya no da para un informe. */
export function visibleReport(report, state) {
  if (!report) return null;
  const hidden = new Set((state?.hidden || []).filter((h) => !h.week || h.week === report.week).map((h) => h.domain));
  const brands = report.brands.filter((b) => !hidden.has(b.domain));
  const agg = aggregate(brands);
  if (agg.brands < MIN_BRANDS) return null;
  const { signals, costUsd, ...rest } = report; // lo interno no sale
  return { ...rest, brands, agg, withheld: hidden.size };
}

/**
 * Sin argumentos: { niches: [{ slug, name, status, latest, weeks }], paths } (paths sirve para el mapa del sitio).
 * Con slug: { niche, reports }. Con slug y week: { niche, report, previousWeek, nextWeek }. null si no existe.
 */
export async function nichePages(ctx, { slug, week } = {}) {
  if (slug) {
    const niche = nicheBySlug(ctx, slug);
    if (!niche) return null;
    const state = await ctx.store.get('niches', slug);
    const reports = (await listAll(ctx, 'nicheReports', { slug })).map((r) => visibleReport(r, state)).filter(Boolean)
      .sort((a, b) => (a.week < b.week ? 1 : -1));
    if (!week) return reports.length ? { niche, reports } : null;
    const i = reports.findIndex((r) => r.week === week);
    return i < 0 ? null : { niche, report: reports[i], nextWeek: reports[i - 1]?.week || null, previousWeek: reports[i + 1]?.week || null };
  }
  const niches = [];
  for (const n of nicheList(ctx)) {
    const p = await nichePages(ctx, { slug: n.slug });
    if (p) niches.push({ slug: n.slug, name: n.name, latest: p.reports[0], weeks: p.reports.map((r) => r.week) });
  }
  const paths = ['/reports', ...niches.flatMap((n) => [`/reports/${n.slug}`, ...n.weeks.map((w) => `/reports/${n.slug}/${w}`)])];
  return { niches, paths };
}

/** Retira una marca de un informe (week) o de todos (week null). Vale desde la siguiente visita. */
export async function hideBrand(ctx, domain, week = null) {
  let n = 0;
  for (const niche of nicheList(ctx)) {
    if (!niche.brands.concat(niche.peers || []).some((b) => b.domain === domain)) continue;
    await nicheState(ctx, niche);
    await ctx.store.update('niches', niche.slug, (s) => {
      const hidden = s.hidden || [];
      return hidden.some((h) => h.domain === domain && h.week === week) ? undefined : { ...s, hidden: [...hidden, { domain, week, at: ctx.now().toISOString() }] };
    });
    n += 1;
  }
  return n;
}
