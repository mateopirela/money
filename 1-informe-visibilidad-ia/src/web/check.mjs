// Comprobación gratuita. Gasta lo mínimo: reutiliza la medición reciente de esa ciudad y, si no hay, hace una pequeña con tope diario.
import { insert, update, get, all, tx, newToken, logEvent } from '../db.mjs';
import { enqueue } from '../ops/jobs.mjs';
import { dep, parse } from './deps.mjs';
import { ensureBusiness } from './fulfill.mjs';
import { mac } from './security.mjs';
import { baseAddress } from '../mail/address.mjs';

const DAY = 86_400_000;
export const LIMITS = { studiesPerDay: 5, lookupsPerDay: 60, backlog: 20, reps: 2, studyMaxAgeDays: 45, dedupeDays: 7, perEmailPerDay: 3, perEmailPerMonth: 5, keepDays: 90 };
const MAX_TRIES = 5;

const key = (token) => `check.${token}`;
const put = (ctx, k, v) => ctx.db.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, JSON.stringify(v));
const take = (ctx, k) => { const r = get(ctx.db, 'SELECT value FROM settings WHERE key=?', k); return r ? parse(r.value, null) : null; };
export const getCheck = (ctx, token) => (/^[\w-]{24}$/.test(token) ? take(ctx, key(token)) : null);
const patch = (ctx, token, p) => put(ctx, key(token), { ...take(ctx, key(token)), ...p });

const today = (ctx) => ctx.now().toISOString().slice(0, 10);
const countToday = (ctx, type) => Number(get(ctx.db, 'SELECT COUNT(*) AS n FROM events WHERE type=? AND created_at>=?', type, today(ctx)).n);
const tomorrow = (ctx) => new Date(new Date(`${today(ctx)}T00:00:00Z`).getTime() + DAY + 5 * 60_000);

function studyFor(ctx, { vertical, city, state }, { done }) {
  const since = new Date(ctx.now().getTime() - (done ? LIMITS.studyMaxAgeDays : 2) * DAY).toISOString();
  return get(ctx.db, `SELECT * FROM studies WHERE lower(vertical)=lower(?) AND lower(city)=lower(?) AND state=? AND created_at>=? AND ${done
    ? "kind IN ('city','sample') AND status IN ('complete','partial') AND completed_at IS NOT NULL ORDER BY kind='city' DESC, completed_at DESC"
    : "kind='sample' AND status IN ('pending','running','partial') ORDER BY id"} LIMIT 1`, vertical, city, state, since) || null;
}

/** El mismo buzón con otra pinta (ana+x@, a.n.a@gmail.com) cuenta como uno: el formulario no sirve para llenarle el correo a nadie. */
export function mailbox(email) {
  const [user, domain] = baseAddress(email.toLowerCase()).split('@');
  return /^(?:gmail|googlemail)\.com$/.test(domain) ? `${user.replaceAll('.', '')}@gmail.com` : `${user}@${domain}`;
}

/** input ya validado: {name, city, state, website, vertical, email}. → {token} o {full:true}. */
export function requestCheck(ctx, input) {
  const at = ctx.now().toISOString();
  const who = mac(ctx, 'check-email', mailbox(input.email));
  const same = `check-seen.${mac(ctx, 'check', [input.email, input.website, input.name, input.city, input.state, input.vertical].join('\n').toLowerCase())}`;
  const seen = take(ctx, same);
  if (seen && new Date(at) - new Date(seen.at) < LIMITS.dedupeDays * DAY && getCheck(ctx, seen.token)?.status !== 'failed') return { token: seen.token };
  const times = (take(ctx, `check-count.${who}`)?.times || []).filter((t) => new Date(at) - new Date(t) < 30 * DAY);
  if (times.length >= LIMITS.perEmailPerMonth || times.filter((t) => t.startsWith(today(ctx))).length >= LIMITS.perEmailPerDay) return { tooMany: true };
  const waiting = Number(get(ctx.db, "SELECT COUNT(*) AS n FROM jobs WHERE type='sample.build' AND status='queued'").n);
  if (waiting >= LIMITS.backlog && !studyFor(ctx, input, { done: true })) return { full: true };
  const token = newToken();
  tx(ctx.db, () => {
    const lead = get(ctx.db, "SELECT id FROM customers WHERE email=? AND plan='free'", input.email);
    const customerId = lead?.id || insert(ctx.db, 'customers', { email: input.email, plan: 'free', status: 'lead', access_token: newToken(), created_at: at });
    const { email, ...business } = input;
    put(ctx, key(token), { ...business, status: 'queued', customerId, consentAt: at, at });
    put(ctx, same, { token, at });
    put(ctx, `check-count.${who}`, { day: today(ctx), times: [...times, at] });
    enqueue(ctx, 'sample.build', { check: token }, { dedupeKey: `check:${token}` });
    logEvent(ctx, 'check.requested', null, { city: input.city, state: input.state, vertical: input.vertical });
  });
  return { token };
}

export async function buildCheck(ctx, token) {
  const c = getCheck(ctx, token);
  if (!c || ['ready', 'failed', 'not_found'].includes(c.status)) return;
  const later = () => {
    patch(ctx, token, { status: 'waiting' });
    enqueue(ctx, 'sample.build', { check: token }, { runAt: tomorrow(ctx), dedupeKey: `check:${token}:${tomorrow(ctx).toISOString().slice(0, 10)}` });
  };
  try {
    let businessId = c.businessId;
    if (!businessId) {
      if (countToday(ctx, 'check.lookup') >= LIMITS.lookupsPerDay) return later();
      logEvent(ctx, 'check.lookup', null);
      // Un nombre sin ficha en Google no se guarda: ensuciaría las comparaciones de la ciudad.
      const b = await ensureBusiness(ctx, c, { customer: 'check', typedOk: false, feature: 'check-lookup' });
      if (!b) {
        patch(ctx, token, { status: 'not_found' });
        logEvent(ctx, 'check.not_found', null);
        return;
      }
      businessId = b.id;
      patch(ctx, token, { businessId, name: b.name, status: 'running' });
    }
    const b = get(ctx.db, 'SELECT website FROM businesses WHERE id=?', businessId);
    try {
      await (await dep(ctx, 'ensureListings'))(ctx, { vertical: c.vertical, city: c.city, state: c.state, businessId, customer: 'check' });
    } catch (err) {
      if (err.retryable) throw err;
      ctx.log(`comprobación: sin buscar competidores (${err.code || err.name})`); // el informe dice con cuántos se comparó
    }
    let study = studyFor(ctx, c, { done: true });
    if (!study) {
      study = studyFor(ctx, c, { done: false });
      if (!study) {
        if (countToday(ctx, 'check.study') >= LIMITS.studiesPerDay) return later();
        const id = await (await dep(ctx, 'createStudy'))(ctx, { kind: 'sample', vertical: c.vertical, city: c.city, state: c.state, customer: 'check', reps: LIMITS.reps });
        logEvent(ctx, 'check.study', `study:${id}`);
        study = { id };
      }
      const r = await (await dep(ctx, 'runStudy'))(ctx, study.id);
      if (r.stopped === 'budget' && !r.reportable) return later();
      if (r.status !== 'complete' && !r.reportable) throw new Error(`Medición incompleta: ${r.done} respuestas`);
    }
    const report = await (await dep(ctx, 'buildReport'))(ctx, {
      businessId, studyId: study.id, kind: 'sample',
      // La web escrita solo vale para quien la escribió: ese informe no se comparte con otros.
      ...(b?.website ? {} : { website: c.website, customerId: c.customerId }),
    });
    tx(ctx.db, () => {
      patch(ctx, token, { status: 'ready', reportToken: report.token });
      enqueue(ctx, 'customer.mail', { customerId: c.customerId, template: 'check_ready', data: { reportId: report.id } }, { dedupeKey: `mail:check:${token}` });
      logEvent(ctx, 'check.ready', `report:${report.id}`);
    });
  } catch (err) {
    if (['total_budget', 'customer_budget'].includes(err.code)) return later();
    const tries = (c.tries || 0) + 1;
    patch(ctx, token, { tries, ...(tries >= MAX_TRIES ? { status: 'failed' } : {}) });
    if (tries >= MAX_TRIES) logEvent(ctx, 'alert.check_failed', null, { error: String(err.message).slice(0, 200) });
    else throw err;
  }
}

// El buzón también encola 'sample.build' con {prospectId}: eso no es de este módulo y no debe perderse en silencio.
export const checkHandlers = {
  'sample.build': async (ctx, p) => {
    if (!p.check) throw new Error('sample.build sin check: corresponde a la captación');
    return buildCheck(ctx, p.check);
  },
};

/** Para el planificador, una vez al día: borra lo que la página de privacidad promete borrar. */
export function pruneLeads(ctx) {
  const before = new Date(ctx.now().getTime() - LIMITS.keepDays * DAY).toISOString();
  return tx(ctx.db, () => {
    ctx.db.prepare("DELETE FROM settings WHERE (key LIKE 'check.%' OR key LIKE 'check-seen.%') AND json_extract(value,'$.at')<?").run(before);
    ctx.db.prepare("DELETE FROM settings WHERE key LIKE 'check-count.%' AND json_extract(value,'$.day')<?").run(before.slice(0, 10));
    const old = all(ctx.db, `SELECT id FROM customers c WHERE plan='free' AND created_at<? AND NOT EXISTS (SELECT 1 FROM orders WHERE customer_id=c.id)
      AND NOT EXISTS (SELECT 1 FROM settings WHERE key LIKE 'check.%' AND json_extract(value,'$.customerId')=c.id)`, before);
    for (const { id } of old) {
      ctx.db.prepare('DELETE FROM messages WHERE customer_id=?').run(id);
      ctx.db.prepare('UPDATE reports SET customer_id=NULL WHERE customer_id=?').run(id);
      ctx.db.prepare('DELETE FROM customers WHERE id=?').run(id);
    }
    return old.length;
  });
}
