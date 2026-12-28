import { logEvent, now } from '../core/db.mjs';
import { tregSpentToday } from '../core/treg.mjs';
import { switches } from '../shop/settings.mjs';
import { reconcile, payoutsOwed, onReferralPaid, onReferralRefunded } from './partners.mjs';
import { NICHES } from './niches.mjs';
import { refreshReport, nextNiche, published, growthSpent, inBudget, GROWTH_DAILY_USD } from './reports.mjs';
import { findProspects, qualify, queueSample, advanceStages } from './prospects.mjs';
import { configProblems, schedule, sendOutreach, settleStuck, dailyLimit } from './policy.mjs';
import { applyRules, outreachPause, outreachStats, pickNiche } from './rules.mjs';
import { checkInbox, inboxUrl, inboxFresh } from './inbox.mjs';
import { gdb, kvGet, kvSet, counter, daysAgo } from './store.mjs';

export { onReferralPaid, onReferralRefunded };
export { growthSitemap } from './routes.mjs';
export const growthHandlers = { 'outreach.send': async ({ prospectId }) => { await sendOutreach(prospectId); } };

const QUALIFY_PER_TICK = 4;
/** Una pasada. Se puede repetir: cada paso mira su propio estado y las búsquedas se hacen una vez al día. */
export async function growthTick() {
  const out = {}, day = now().slice(0, 10);
  const step = async (name, fn) => { try { out[name] = await fn(); } catch (e) { out[name] = { error: String(e.code || e.message).slice(0, 200) }; logEvent('growth.error', name, { err: out[name].error }); } };
  await step('partners', reconcile);
  await step('ideas', async () => {
    const slug = nextNiche();
    if (!slug || kvGet('growth:ideas_day') === day || !inBudget(0.01)) return { refreshed: null };
    kvSet('growth:ideas_day', day);
    const r = await refreshReport(slug);
    return { refreshed: slug, sample: r.sample, published: r.enough };
  });
  await step('stages', () => { settleStuck(); advanceStages(); return 'ok'; });
  await step('outreach', async () => {
    const off = configProblems();
    if (off.length) return { off };
    if (inboxUrl()) await checkInbox();
    const paused = applyRules();
    if (paused) return { paused };
    const n = (stage) => gdb().prepare('SELECT COUNT(*) n FROM prospects WHERE stage=?').get(stage).n;
    const r = { checked: 0 };
    // reserva para dos días: preparar de más sería gastar en tiendas a las que no se va a escribir
    const short = () => n('ready') + n('sampled') + n('qualified') < 2 * dailyLimit();
    if (short() && n('found') < QUALIFY_PER_TICK && kvGet('growth:find_day') !== day) {
      const slug = pickNiche();
      if (slug) { kvSet('growth:find_day', day); r.found = (await findProspects(slug)).filter((x) => !x.reason).length; }
    }
    for (const p of gdb().prepare("SELECT id FROM prospects WHERE stage='found' ORDER BY score DESC LIMIT ?").all(QUALIFY_PER_TICK)) { if (!short()) break; await qualify(p.id); r.checked++; }
    for (const p of gdb().prepare("SELECT id FROM prospects WHERE stage='qualified'").all()) queueSample(p.id);
    r.scheduled = schedule();
    return r;
  });
  kvSet('growth:last_tick', now());
  logEvent('growth.tick', null, out);
  return out;
}

/** Embudo por canal. Cuenta solo lo que está en la base de datos. */
export function growthStatus() {
  const d = gdb(), month = daysAgo(30).slice(0, 10), q = (sql, ...a) => d.prepare(sql).get(...a);
  const funnel = (where) => {
    const s = q(`SELECT COUNT(DISTINCT CASE WHEN o.plan='sample' AND c.email_confirmed_at IS NOT NULL THEN c.id END) samples,
      COUNT(DISTINCT CASE WHEN o.amount_usd>0 AND o.status<>'refunded' THEN c.id END) paying, COALESCE(SUM(CASE WHEN o.status<>'refunded' THEN o.amount_usd ELSE 0 END),0) usd
      FROM customers c JOIN orders o ON o.customer_id=c.id WHERE COALESCE(c.source,'')<>'prospecting' AND ${where}`);
    return { samples: s.samples, payingStores: s.paying, revenueUsd: Math.round(s.usd * 100) / 100 };
  };
  const ref = "(c.referral_code IS NOT NULL OR c.source GLOB 'ref[:_-]*')", ideas = "c.source GLOB 'ideas*'";
  const won = "EXISTS(SELECT 1 FROM prospects p WHERE p.store_domain=c.store_domain AND p.touches>0)";
  const s = outreachStats(), mail = switches().mail;
  return {
    lastTick: kvGet('growth:last_tick'),
    inbound: { reportsPublished: published().length, reportsPlanned: NICHES.length, views30d: counter('ideas', month), ideas: funnel(`${ideas} AND NOT ${ref}`), direct: funnel(`NOT ${ref} AND NOT ${won} AND COALESCE(c.source,'') NOT GLOB 'ideas*'`) },
    partners: { signupsOpen: mail.on, ...(mail.on ? {} : { off: mail.reason }), active: q("SELECT COUNT(*) n FROM growth_partners WHERE status='active'").n, clicks30d: counter('ref', month), ...funnel(ref), payoutsOwed: payoutsOwed().map(({ id, owedCents }) => ({ id, owedUsd: owedCents / 100 })) },
    email: { on: !configProblems().length && !outreachPause(), off: configProblems(), paused: outreachPause(), replyDetection: inboxFresh(), dailyLimit: dailyLimit(),
      stages: Object.fromEntries(d.prepare('SELECT stage, COUNT(*) n FROM prospects GROUP BY stage').all().map((r) => [r.stage, r.n])),
      sent: s.sent, bounced: s.bounced, optouts: s.optouts, complaints: s.complaints, replied: s.replied, paying: s.paid,
      waitingForAnswer: d.prepare("SELECT id FROM prospects WHERE stage='replied'").all().map((r) => r.id) },
    treg: { growthTodayUsd: growthSpent(), growth30dUsd: growthSpent(daysAgo(30)), growthDailyCapUsd: GROWTH_DAILY_USD, allTodayUsd: tregSpentToday() },
  };
}
