// El reloj de todo. Cada tarea corre a su ritmo, nunca dos veces a la vez, y un fallo no detiene a las demás.
import { logEvent } from '../db.mjs';
import { runDueJobs, recoverJobs } from './jobs.mjs';
import { campaignTick, runCityStudy } from './campaign.mjs';
import { checkBalance, sendAlerts, backup, forgetOldProspects } from './watchdog.mjs';
import { getSetting, setSetting } from '../acquire/util.mjs';
import { findContact } from '../acquire/contact.mjs';
import { outreachTick } from '../acquire/outreach.mjs';
import { inboxTick } from '../mail/inbox.mjs';
import { ownerSummary } from '../mail/templates.mjs';
import { jobHandlers, reconcileOrders } from '../web/fulfill.mjs';
import { checkHandlers, pruneLeads } from '../web/check.mjs';
import { buildReport } from '../measure/report.mjs';
import { get, update } from '../db.mjs';

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

async function prospectSample(ctx, id) {
  const p = get(ctx.db, 'SELECT * FROM prospects WHERE id=?', id);
  const { studyId } = JSON.parse(p?.signal_json || '{}');
  if (!p || p.report_id || !studyId) return;
  const r = await buildReport(ctx, { businessId: p.business_id, studyId, kind: 'sample' });
  update(ctx.db, 'prospects', id, { report_id: r.id });
}

export const handlers = {
  ...jobHandlers,
  'study.run': runCityStudy,
  'prospect.contact': (ctx, p) => findContact(ctx, p.prospectId),
  'sample.build': (ctx, p) => (p.prospectId ? prospectSample(ctx, p.prospectId) : checkHandlers['sample.build'](ctx, p)),
};

const hasTreg = (ctx) => Boolean(ctx.config.treg.token || ctx.config.treg.viaProxy);
const hasMail = (ctx) => Boolean(ctx.mailer);

export const TASKS = [
  { name: 'jobs', every: MIN, run: (ctx) => runDueJobs(ctx, handlers) },
  { name: 'inbox', every: 3 * MIN, when: hasMail, run: inboxTick },
  { name: 'outreach', every: 5 * MIN, when: hasMail, run: outreachTick },
  { name: 'alerts', every: 15 * MIN, run: sendAlerts },
  { name: 'campaign', every: HOUR, when: hasTreg, run: campaignTick },
  { name: 'balance', every: HOUR, when: hasTreg, run: checkBalance },
  { name: 'orders', every: HOUR, run: reconcileOrders },
  { name: 'cleanup', every: DAY, run: (ctx) => { pruneLeads(ctx); return forgetOldProspects(ctx); } },
  { name: 'backup', every: DAY, run: (ctx) => backup(ctx) },
  // El propio resumen evita repetirse dentro de la misma semana.
  { name: 'summary', every: DAY, when: (ctx) => hasMail(ctx) && ctx.config.ownerEmail && ctx.now().getUTCDay() === 1, run: ownerSummary },
];

const busy = new WeakMap();

/** Lanza las tareas que toquen. Devuelve { nombre: resultado } de las que corrieron. */
export async function tick(ctx, tasks = TASKS) {
  const mine = busy.get(ctx) || new Set();
  busy.set(ctx, mine);
  const out = {};
  await Promise.all(tasks.map(async (t) => {
    if (mine.has(t.name) || (t.when && !t.when(ctx))) return;
    const last = getSetting(ctx, `task.${t.name}`);
    if (last && ctx.now() - new Date(last) < t.every - 1000) return;
    mine.add(t.name);
    setSetting(ctx, `task.${t.name}`, ctx.now().toISOString());
    try { out[t.name] = await t.run(ctx); } catch (err) {
      out[t.name] = err;
      logEvent(ctx, 'task.error', t.name, { error: String(err.message).slice(0, 300) });
      ctx.log(`tarea ${t.name}: ${err.code || err.name}`);
    } finally { mine.delete(t.name); }
  }));
  return out;
}

export function startScheduler(ctx, { everyMs = 20_000 } = {}) {
  recoverJobs(ctx);
  const go = () => tick(ctx).catch((err) => ctx.log(`planificador: ${err.name}`));
  go();
  const timer = setInterval(go, everyMs);
  return () => clearInterval(timer);
}
