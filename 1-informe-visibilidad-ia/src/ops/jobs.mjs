import { insert, update, get, all, tx, logEvent } from '../db.mjs';

const MAX_ATTEMPTS = 5;
const BUDGET = ['total_budget', 'customer_budget'];

/** Con dedupeKey, encolar dos veces el mismo trabajo no hace nada. Devuelve el id o null si ya existía. */
export function enqueue(ctx, type, payload = {}, { runAt = ctx.now(), dedupeKey = null } = {}) {
  if (dedupeKey && get(ctx.db, 'SELECT 1 FROM jobs WHERE dedupe_key=?', dedupeKey)) return null;
  return insert(ctx.db, 'jobs', { type, payload_json: JSON.stringify(payload), dedupe_key: dedupeKey, run_at: runAt.toISOString(), created_at: ctx.now().toISOString() });
}

/** Tras un reinicio, lo que quedó a medias vuelve a la cola: los trabajos son reanudables. */
export function recoverJobs(ctx) {
  ctx.db.prepare("UPDATE jobs SET status='queued' WHERE status='running'").run();
}

/** Sin presupuesto no hay nada que reintentar hoy: espera al día siguiente (UTC, como el tope) sin gastar intentos. */
function defer(ctx, job, err) {
  const runAt = new Date(`${ctx.now().toISOString().slice(0, 10)}T00:05:00Z`);
  runAt.setUTCDate(runAt.getUTCDate() + 1);
  update(ctx.db, 'jobs', job.id, { status: 'queued', attempts: job.attempts, last_error: String(err.code), run_at: runAt.toISOString() });
  logEvent(ctx, 'job.deferred', `job:${job.id}`, { type: job.type, code: err.code });
  if (err.code === 'total_budget') budgetAlert(ctx);
}

/** Un aviso por semana. */
export function budgetAlert(ctx) {
  const week = new Date(ctx.now() - 7 * 864e5).toISOString();
  if (!get(ctx.db, "SELECT 1 FROM events WHERE type='alert.budget' AND created_at>?", week)) logEvent(ctx, 'alert.budget', null);
}

export async function runDueJobs(ctx, handlers, { limit = 5 } = {}) {
  const due = tx(ctx.db, () => {
    const rows = all(ctx.db, "SELECT * FROM jobs WHERE status='queued' AND run_at<=? ORDER BY run_at, id LIMIT ?", ctx.now().toISOString(), limit);
    for (const r of rows) update(ctx.db, 'jobs', r.id, { status: 'running', attempts: r.attempts + 1 });
    return rows;
  });
  for (const job of due) {
    try {
      const handler = handlers[job.type];
      if (!handler) throw new Error(`Sin manejador para ${job.type}`);
      await handler(ctx, JSON.parse(job.payload_json));
      update(ctx.db, 'jobs', job.id, { status: 'done', last_error: null });
    } catch (err) {
      if (BUDGET.includes(err.code) || err.status === 402) { defer(ctx, job, err); continue; }
      const attempts = job.attempts + 1;
      const failed = attempts >= MAX_ATTEMPTS;
      const wait = Math.min(2 ** attempts * 5, 720) * 60_000;
      update(ctx.db, 'jobs', job.id, { status: failed ? 'failed' : 'queued', last_error: String(err.message).slice(0, 500), run_at: new Date(ctx.now().getTime() + wait).toISOString() });
      logEvent(ctx, failed ? 'job.failed' : 'job.retry', `job:${job.id}`, { type: job.type, error: String(err.message).slice(0, 300) });
      ctx.log(`trabajo ${job.type} #${job.id}: ${failed ? 'falló' : 'se reintentará'}`);
    }
  }
  return due.length;
}
