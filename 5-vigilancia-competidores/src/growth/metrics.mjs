// Embudo por canal y decisiones por regla. Las visitas se guardan como un contador por día, página y
// origen: sin IP, sin cookies y sin un documento por visita.
import { addDays } from '../core/util.mjs';
import { alert, dayOf, listAll } from './deps.mjs';
import { nicheList, nicheState } from './niches.mjs';

const REVIEW_DAYS = 42; // seis semanas sin una visita y el nicho se pausa
const MIN_REPORTS_TO_JUDGE = 4;
const HELD_WEEKS = 4;
const VISITS_KEPT_DAYS = 400;
const BOT = /bot|crawl|spider|slurp|preview|monitor|curl|wget|python|node|axios|headless|lighthouse|fetch|scan/i;

/** Cuenta una visita humana. `page` y `ref` vienen siempre de listas cerradas, nunca del visitante. */
export async function countVisit(ctx, request, { page, channel, ref = '' }) {
  const ua = request.headers.get('user-agent') || '';
  if (request.method !== 'GET' || !ua || BOT.test(ua) || /prefetch|prerender/.test(request.headers.get('sec-purpose') || '')) return;
  const day = dayOf(ctx.now());
  try {
    await ctx.store.update('events', `visit:${day}:${page}:${ref || '-'}`, (d) => ({
      type: 'growth_visit', at: d?.at || ctx.now().toISOString(), channel, data: { day, page, ref, count: (d?.data?.count || 0) + 1 },
    }));
  } catch { ctx.log('visit_not_counted', { page }); }
}

const isPaid = (c) => c.status === 'active' || c.status === 'past_due' || Boolean(c.stripeSubscriptionId);

/**
 * { days, since, channels: { [canal]: { visits, freeChecks, signups, confirmed, paid, refs } }, totals,
 *   treg: { nicheUsd, outreachUsd, freeToolUsd, totalUsd, perSignupUsd }, niches, decisions }
 * Cada alta cuenta en el canal con el que llegó; confirmed y paid son de las altas del periodo.
 */
export async function growthMetrics(ctx, days = REVIEW_DAYS) {
  const since = addDays(ctx.now(), -days).toISOString();
  const channels = {};
  const row = (name) => (channels[name || 'direct'] ||= { visits: 0, freeChecks: 0, signups: 0, confirmed: 0, paid: 0, refs: {} });
  const refRow = (ch, ref) => (row(ch).refs[ref] ||= { visits: 0, signups: 0, paid: 0 });

  const nicheVisits = {};
  for (const e of await listAll(ctx, 'events', { type: 'growth_visit' })) {
    if (e.at < since) continue;
    row(e.channel).visits += e.data.count;
    if (e.data.ref) refRow(e.channel, e.data.ref).visits += e.data.count;
    if (e.channel === 'niche' && e.data.ref) nicheVisits[e.data.ref] = (nicheVisits[e.data.ref] || 0) + e.data.count;
  }
  for (const e of await listAll(ctx, 'events', { type: 'free_check' })) if (e.at >= since) row(e.channel).freeChecks += 1;
  for (const c of await listAll(ctx, 'customers')) {
    if (!c.createdAt || c.createdAt < since) continue;
    const ch = c.source?.channel; const r = row(ch); const ref = c.source?.ref ? refRow(ch, String(c.source.ref).slice(0, 60)) : null;
    r.signups += 1; if (ref) ref.signups += 1;
    if (c.confirmedAt) r.confirmed += 1;
    if (isPaid(c)) { r.paid += 1; if (ref) ref.paid += 1; }
  }
  const totals = { visits: 0, freeChecks: 0, signups: 0, confirmed: 0, paid: 0 };
  for (const r of Object.values(channels)) for (const k of Object.keys(totals)) totals[k] += r[k];

  const spent = async (tag) => (await listAll(ctx, 'tregCalls', { customerId: tag })).filter((c) => c.at >= since).reduce((n, c) => n + (c.costMicro || 0), 0);
  const [n, o, f] = [await spent('niche'), await spent('outreach'), await spent('free-tool')];
  const usd = (micro) => Math.round(micro) / 1e6;
  const treg = { nicheUsd: usd(n), outreachUsd: usd(o), freeToolUsd: usd(f), totalUsd: usd(n + o + f), perSignupUsd: totals.signups ? usd((n + o + f) / totals.signups) : null };

  const niches = [];
  for (const def of nicheList(ctx)) {
    const s = await ctx.store.get('niches', def.slug);
    const reports = await listAll(ctx, 'nicheReports', { slug: def.slug });
    niches.push({ slug: def.slug, status: s?.status || def.start, visits: nicheVisits[def.slug] || 0, reports: reports.length, heldWeeks: s?.heldWeeks || 0, activatedAt: s?.activatedAt || null });
  }
  return { days, since, channels, totals, treg, niches, decisions: decide(ctx, niches, days) };
}

/** Reglas puras: { action: 'pause'|'activate'|'need_niche', slug?, why }. */
function decide(ctx, niches, days) {
  const out = [];
  const old = addDays(ctx.now(), -REVIEW_DAYS).toISOString();
  const active = niches.filter((n) => n.status === 'active');
  const queue = niches.filter((n) => n.status === 'queued');
  let left = active.length;
  for (const n of active) {
    const noVisits = days >= REVIEW_DAYS && n.activatedAt && n.activatedAt <= old && n.reports >= MIN_REPORTS_TO_JUDGE && n.visits === 0;
    const why = n.heldWeeks >= HELD_WEEKS ? `not publishable for ${n.heldWeeks} weeks` : noVisits ? `no visits in ${REVIEW_DAYS / 7} weeks` : null;
    if (!why) continue;
    const next = queue.shift();
    if (!next && left <= 1) { out.push({ action: 'need_niche', why: `${n.slug}: ${why}, and no other niche is ready` }); continue; }
    out.push({ action: 'pause', slug: n.slug, why });
    left -= 1;
    if (next) { out.push({ action: 'activate', slug: next.slug, why: `replaces ${n.slug}` }); left += 1; }
  }
  return out;
}

/** Aplica las decisiones. Los informes ya publicados de un nicho pausado siguen en la web. */
export async function applyGrowthDecisions(ctx) {
  await dropOldVisits(ctx);
  const { decisions } = await growthMetrics(ctx, REVIEW_DAYS);
  for (const d of decisions) {
    if (d.action === 'need_niche') {
      await alert(ctx, { id: 'growth-need-niche', kind: 'growth', message: `Add a new niche to src/growth/niches.json. ${d.why}.` });
      continue;
    }
    const def = nicheList(ctx).find((n) => n.slug === d.slug);
    await nicheState(ctx, def);
    await ctx.store.update('niches', d.slug, (s) => (d.action === 'pause'
      ? { ...s, status: 'paused', pausedAt: ctx.now().toISOString(), why: d.why }
      : { ...s, status: 'active', activatedAt: ctx.now().toISOString(), heldWeeks: 0 }));
    ctx.log('niche_decision', { action: d.action, slug: d.slug, why: d.why });
  }
  return { applied: decisions };
}

async function dropOldVisits(ctx) {
  const limit = addDays(ctx.now(), -VISITS_KEPT_DAYS).toISOString();
  for (const e of await ctx.store.list('events', { where: { type: 'growth_visit' }, limit: 200 })) if (e.at < limit) await ctx.store.delete('events', e.id);
}
