// Medidor: embudo con registros propios y regla de seguir, cambiar o parar.
import { niches } from '../core/util.mjs';
import { DAY } from './shared.mjs';

export const stopped = async (ctx, nicheId) => (await ctx.store.get('flags', `stop:${nicheId}`)) !== null;

const FIELD = { view: 'views', lead: 'leads', confirmed: 'confirmed', checkout: 'checkouts' };
const zero = () => ({ views: 0, leads: 0, confirmed: 0, checkouts: 0, paid: 0 });

export async function measure(ctx) {
  const funnel = {}, since = {}, now = ctx.now();
  for (const n of niches()) funnel[n.id] = { total: zero(), bySource: {} };
  const add = (id, source, field, n) => {
    const f = funnel[id];
    if (!f) return;
    f.total[field] += n;
    (f.bySource[source] ??= zero())[field] += n;
  };
  for (const { id, data } of await ctx.store.list('flags', { prefix: 'count:' })) {
    const [, kind, nicheId, date, source] = id.split(':');
    if (!FIELD[kind]) continue;
    add(nicheId, source, FIELD[kind], data.n);
    if (!since[nicheId] || date < since[nicheId]) since[nicheId] = date;
  }
  // No cuenta como pagada la que se devolvió ni la que se cobró sin plaza.
  for (const { data: s } of await ctx.store.list('subs')) if (!s.refundedAt && !s.refundRequestedAt && !s.rejected) add(s.niche, s.source ?? 'unknown', 'paid', 1);

  const decisions = [];
  for (const [id, { total: t }] of Object.entries(funnel)) {
    const weeks = since[id] ? Math.floor((now - new Date(`${since[id]}T00:00:00Z`)) / (7 * DAY)) : 0;
    const d = { niche: id, weeks, action: 'continue', reason: 'not enough data to change anything' };
    if (t.paid > 0) d.reason = `${t.paid} paid`;
    else if (weeks >= 12) Object.assign(d, { action: 'stop', reason: `${weeks} weeks and 0 paid` });
    else if (t.confirmed >= 50) Object.assign(d, { action: 'change-offer', reason: `${t.confirmed} confirmed leads and 0 paid` });
    else if (t.views >= 200 && t.leads / t.views < 0.02) Object.assign(d, { action: 'change-page', reason: `${t.views} views and ${t.leads} signups` });
    if (d.action === 'stop') await ctx.store.create('flags', `stop:${id}`, { at: now.toISOString(), reason: d.reason });
    else if (t.paid > 0) await ctx.store.del('flags', `stop:${id}`);
    decisions.push(d);
  }
  return { funnel, decisions };
}
