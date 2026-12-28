import { rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../core/config.mjs';
import { db, now, logEvent } from '../core/db.mjs';
import { claim, complete, fail } from '../core/jobs.mjs';
import { handlers, failOrder } from './handlers.mjs';
import { getOrder, enqueueProduce, notify, patchNotes, canGoAhead, goAhead } from './orders.mjs';
import { requeueMail } from './mailer.mjs';

const LEASE = 180; // corto: tras una caída el trabajo se retoma en 3 minutos; un latido lo mantiene vivo
const WAITABLE = ['local_daily_cap', 'local_customer_cap', 'insufficient_credits', 'insufficient_balance', 'http_402', 'no_sandbox'];
let growth;
async function allHandlers() {
  if (growth === undefined) {
    try { growth = (await import('../growth/index.mjs')).growthHandlers || {}; } catch (e) {
      if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e;
      growth = {};
    }
  }
  return { ...growth, ...handlers };
}
const isProduce = (j) => /^(order\.produce|subscription\.renew)$/.test(j.kind);
const DAY = 86400_000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();

/** Ejecuta un trabajo. Devuelve false si no había ninguno. */
export async function runOne() {
  const job = claim(LEASE);
  if (!job) return false;
  const beat = setInterval(() => db().prepare("UPDATE jobs SET locked_until=? WHERE id=? AND status='running'").run(new Date(Date.now() + LEASE * 1000).toISOString(), job.id), 45_000);
  beat.unref();
  try {
    const fn = (await allHandlers())[job.kind];
    if (!fn) throw Object.assign(new Error(`no handler for ${job.kind}`), { permanent: true });
    // `claim` no limita los intentos de un trabajo que tumba el proceso; aquí sí.
    if (job.attempts > 5) throw Object.assign(new Error('gave up after repeated crashes'), { permanent: true, code: 'crash_loop' });
    await fn(job.payload, job);
    complete(job.id);
  } catch (e) { onError(job, e); } finally { clearInterval(beat); }
  return true;
}

function onError(job, e) {
  const code = e.code || e.name;
  if (WAITABLE.includes(e.code) || (e.status === 402 && e.name !== 'StripeError')) {
    // Sin saldo o con el tope del día gastado no es culpa del pedido: espera al día siguiente, hasta 3 días.
    const first = Date.parse(job.created_at);
    if (Date.now() - first < 3 * DAY) {
      const next = new Date(); next.setUTCHours(24, 5, 0, 0);
      db().prepare("UPDATE jobs SET status='queued', attempts=0, run_after=?, locked_until=NULL, last_error=? WHERE id=?").run(next.toISOString(), `waiting: ${code}`, job.id);
      alertOnce('spend_paused', { code, kind: job.kind });
      return;
    }
  }
  const dead = fail(job, e);
  logEvent(dead ? 'job_dead' : 'job_retry', job.id, { kind: job.kind, code, attempts: job.attempts });
  if (dead && isProduce(job)) failOrder(job.payload.orderId, e);
}

/** Una alerta por tipo y día: `status` las enseña y no inundan la tabla. */
export function alertOnce(kind, data = {}) {
  const k = `alert:${now().slice(0, 10)}:${kind}`;
  if (db().prepare("INSERT OR IGNORE INTO kv VALUES(?,'1',?)").run(k, now()).changes) logEvent('alert', kind, data);
}

/** Pedidos activos sin trabajo vivo detrás (una caída entre dos pasos): se reencolan o se cierran. */
export function sweep() {
  const stuck = db().prepare(`SELECT o.id, (SELECT COUNT(*) FROM jobs j WHERE j.dedupe_key GLOB 'produce:'||o.id||':*') n,
      EXISTS(SELECT 1 FROM jobs j WHERE j.dedupe_key GLOB 'produce:'||o.id||':*' AND j.status='dead') dead
    FROM orders o WHERE o.status IN ('paid','queued','running') AND o.updated_at<? AND (o.external_ref IS NULL OR o.external_ref NOT GLOB 'prospect:*')
      AND NOT EXISTS(SELECT 1 FROM jobs j WHERE j.dedupe_key GLOB 'produce:'||o.id||':*' AND j.status IN ('queued','running'))`).all(ago(60_000));
  for (const o of stuck) {
    if (o.dead || o.n >= 8) failOrder(o.id, { code: 'internal' }); else enqueueProduce(o.id, `sweep${o.n}`);
    logEvent('swept', o.id, { dead: !!o.dead });
  }
  return stuck.length;
}

/** Tareas de cada día sobre los pedidos: recordatorios, plazos, reembolsos pendientes y borrado. */
export function housekeeping() {
  const out = { reminded: 0, expired: 0, refundsRequeued: 0, purged: 0, mail: requeueMail() };
  for (const { id } of db().prepare("SELECT id FROM orders WHERE status='needs_input'").all()) {
    const o = getOrder(id); const age = Date.now() - Date.parse(o.notes.needsInputAt || o.updated_at);
    if (canGoAhead(o)) { if (age > 3 * DAY && goAhead(o)) out.wentAhead = (out.wentAhead || 0) + 1; continue; } // callar no debe costarle los anuncios que sí se pueden hacer
    if (age > 14 * DAY) { if (failOrder(id, { code: o.notes.askMade === 0 ? 'no_ads' : 'not_enough_reviews' })) out.expired++; } else if (age > 3 * DAY && notify(id, 'needs_reviews', {}, 'reminder')) out.reminded++;
  }
  // Un reembolso prometido no se abandona: se reintenta cada día hasta que sale.
  for (const j of db().prepare("SELECT id, payload FROM jobs WHERE kind='order.refund' AND status='dead'").all()) {
    alertOnce('refund_dead', { job: j.id });
    db().prepare("UPDATE jobs SET status='queued', attempts=0, run_after=? WHERE id=?").run(now(), j.id); out.refundsRequeued++;
  }
  for (const { id } of db().prepare("SELECT id FROM orders WHERE json_extract(notes,'$.filesPurged') IS NULL AND created_at<? AND status IN ('delivered','failed','refunded') AND COALESCE(json_extract(result_json,'$.producedAt'),updated_at)<?").all(ago(90 * DAY), ago(90 * DAY))) {
    const dir = join(config().dataDir, 'orders', id);
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    patchNotes(id, { filesPurged: now() }); out.purged++;
  }
  db().prepare("UPDATE messages SET body=NULL WHERE channel='transactional' AND created_at<?").run(ago(90 * DAY));
  // Quien nunca confirmó no dejó consentimiento: a los 7 días se borra.
  const never = "status='pending_confirm' AND plan='sample' AND created_at<?";
  const gone = db().prepare(`SELECT id, customer_id c FROM orders WHERE ${never}`).all(ago(7 * DAY));
  for (const o of gone) {
    db().prepare('DELETE FROM messages WHERE order_id=?').run(o.id);
    db().prepare('DELETE FROM orders WHERE id=?').run(o.id);
    db().prepare("DELETE FROM customers WHERE id=? AND status='lead' AND NOT EXISTS(SELECT 1 FROM orders WHERE customer_id=customers.id)").run(o.c);
  }
  db().prepare("DELETE FROM kv WHERE (key GLOB 'rl:*' AND updated_at<?) OR (key GLOB 'stripe_event:*' AND updated_at<?) OR (key GLOB 'pv:*' AND updated_at<?)").run(ago(2 * DAY), ago(60 * DAY), ago(400 * DAY));
  db().prepare("DELETE FROM jobs WHERE status='done' AND created_at<? AND dedupe_key IS NULL").run(ago(90 * DAY));
  return out;
}
