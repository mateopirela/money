// Envío: un mensaje por vuelta, apuntado en la base antes de salir. Un corte a mitad puede perder un correo, nunca repetirlo.
import { createHash } from 'node:crypto';
import { all, get, insert, tx, update, logEvent } from '../db.mjs';
import { dep } from './deps.mjs';
import { canContact, reviewMessage, inBusinessHours, sentToday, dailyLimit, OUT } from './guard.mjs';
import { compose, currentOffer, MAX_COMPOSED_TOUCHES } from './compose.mjs';
import { reverify } from './contact.mjs';
import { inboxStale } from '../mail/alive.mjs';
import { DAY, HOUR, getSetting, normEmail, parse, setSetting, suppressedRow } from './util.mjs';

const GAP_MS = 10 * 60_000;          // separación entre dos envíos
const STUCK_MS = 15 * 60_000;
const PAUSE_DAYS = 7;
const COHORT = 60;
const PAID = "('paid','working','fulfilled')";
const SETTLE_DAYS = 10;              // margen para que contesten los últimos
export const LIMITS = { bounceRate: 0.03, bounceMin: 30, unsubRate: 0.08, unsubMin: 25, complaints: 1 };

const n = (ctx, sql, ...a) => Number(get(ctx.db, sql, ...a).n);
const iso = (d) => new Date(d).toISOString();
const count = (ctx, since, extra) => n(ctx, `SELECT COUNT(*) AS n FROM prospects p WHERE touches>0 AND EXISTS (SELECT 1 FROM messages m WHERE m.prospect_id=p.id AND m.kind='outreach' AND m.direction='out' AND m.created_at>=?) AND (${extra})`, since);

/** Salud del envío desde la última reanudación. */
export function health(ctx) {
  const since = getSetting(ctx, 'outreach.windowStart', '1970');
  const why = (pattern) => `EXISTS (SELECT 1 FROM suppressions s WHERE s.value=lower(p.contact_email) AND (${pattern}))`;
  return {
    since, contacted: count(ctx, since, '1=1'),
    bounced: count(ctx, since, `p.state='bounced' OR ${why("s.reason LIKE '%bounce%'")}`),
    unsubscribed: count(ctx, since, "p.state='unsubscribed'"),
    complaints: count(ctx, since, why("s.reason LIKE '%complain%' OR s.reason LIKE '%abuse%' OR s.reason LIKE '%spam%' OR s.reason LIKE '%legal%'")),
  };
}

function pause(ctx, reason, data) {
  const times = getSetting(ctx, 'outreach.pauseCount', 0) + 1;
  // La primera pausa dura una semana; la segunda es definitiva.
  const until = times === 1 && reason !== 'experiment_stop' ? iso(+ctx.now() + PAUSE_DAYS * DAY) : null;
  setSetting(ctx, 'outreach.pauseCount', times);
  setSetting(ctx, 'outreach.paused', { reason, at: iso(ctx.now()), until, ...data });
  logEvent(ctx, 'outreach.paused', null, { reason, until, ...data });
  ctx.log(`captación por correo en pausa: ${reason}`);
}

function checkHealth(ctx) {
  const paused = getSetting(ctx, 'outreach.paused');
  if (paused) {
    if (!paused.until || new Date(paused.until) > ctx.now()) return false;
    // Se reanuda desde cero: rodaje nuevo, medición nueva y todos los correos por comprobar otra vez.
    const at = iso(ctx.now());
    tx(ctx.db, () => {
      ctx.db.prepare("DELETE FROM settings WHERE key='outreach.paused'").run();
      setSetting(ctx, 'outreach.windowStart', at);
      setSetting(ctx, 'outreach.rampStart', at);
      ctx.db.prepare("UPDATE prospects SET email_verified_at=NULL WHERE state IN ('ready','contacted')").run();
      logEvent(ctx, 'outreach.resumed', null, { after: paused.reason });
    });
  }
  const h = health(ctx);
  if (h.complaints >= LIMITS.complaints) pause(ctx, 'complaints', h);
  else if (h.contacted >= LIMITS.bounceMin ? h.bounced / h.contacted >= LIMITS.bounceRate : h.bounced >= 2) pause(ctx, 'bounces', h);
  else if (h.contacted >= LIMITS.unsubMin && h.unsubscribed / h.contacted >= LIMITS.unsubRate) pause(ctx, 'unsubscribes', h);
  else return true;
  return false;
}

/** Resultados de los prospectos de este lote del experimento. */
function cohort(ctx, since) {
  const rows = all(ctx.db, "SELECT p.*, (SELECT MIN(created_at) FROM messages m WHERE m.prospect_id=p.id AND m.kind='outreach' AND m.direction='out') AS first_at FROM prospects p WHERE touches>0").filter((p) => p.first_at && p.first_at > since);
  const has = (sql) => rows.filter((p) => get(ctx.db, sql, p.business_id, p.id)).length;
  return {
    contacted: rows.length, lastFirstTouch: rows.map((p) => p.first_at).sort().at(-1) || null,
    replies: rows.filter((p) => ['replied', 'interested', 'customer', 'not_interested'].includes(p.state)).length,
    interested: rows.filter((p) => ['interested', 'customer'].includes(p.state)).length,
    checks: has("SELECT 1 FROM reports WHERE business_id=? AND kind='check' AND ?>0"),
    // Solo un pedido cobrado y no devuelto es un pago; la comprobación gratis no lo es.
    payments: has(`SELECT 1 FROM customers c JOIN orders o ON o.customer_id=c.id WHERE o.status IN ${PAID} AND (c.business_id=? OR lower(c.email)=(SELECT lower(contact_email) FROM prospects WHERE id=?))`),
  };
}

/**
 * Regla del experimento: a los 60 contactados, o cuando la campaña ya no encuentra a nadie más, se para de abrir conversaciones, se espera a las respuestas y se decide.
 * Un pago basta para seguir. Interés sin pagos: cambia la oferta, una sola vez. Ni pagos ni interés: se cierra el canal.
 */
export function decideExperiment(ctx) {
  if (getSetting(ctx, 'outreach.stopped')) return { open: false };
  const start = getSetting(ctx, 'outreach.cohortStart', '1970');
  const c = cohort(ctx, start);
  if (c.contacted < COHORT && !(c.contacted && getSetting(ctx, 'campaign.exhausted'))) return { open: true, ...c };
  if (ctx.now() - new Date(c.lastFirstTouch) < SETTLE_DAYS * DAY) return { open: false, ...c };
  const signals = Math.max(c.interested, 0) + c.checks;
  const offer = currentOffer(ctx);
  const [decision, reason] = c.payments >= 1 ? ['continue', `${c.payments} pago(s) de ${c.contacted} contactados: se amplía el lote`]
    : (signals >= 3 || c.replies / c.contacted >= 0.05) && offer === 'A' ? ['change_offer', `${c.replies} respuestas, ${signals} señales de interés y ningún pago: se prueba el plan con arreglos`]
      : ['stop', `${c.replies} respuestas, ${signals} señales de interés y ningún pago con la oferta ${offer}: el correo no trae clientes`];
  tx(ctx.db, () => {
    if (decision === 'stop') setSetting(ctx, 'outreach.stopped', { at: iso(ctx.now()), reason });
    else {
      setSetting(ctx, 'outreach.cohortStart', c.lastFirstTouch);
      setSetting(ctx, 'outreach.extraProspects', getSetting(ctx, 'outreach.extraProspects', 0) + COHORT);
      if (decision === 'change_offer') setSetting(ctx, 'outreach.offer', 'B');
    }
    logEvent(ctx, 'outreach.experiment', null, { decision, reason, offer, ...c });
  });
  ctx.log(`experimento de captación: ${decision}`);
  return { open: decision !== 'stop', decision, reason, ...c };
}

/** Lo que quedó «enviando» tras un corte pudo salir: no se repite ni se sigue escribiendo a esa persona. */
function sweep(ctx) {
  for (const m of all(ctx.db, "SELECT * FROM messages WHERE kind='outreach' AND direction='out' AND status='sending' AND created_at<?", iso(+ctx.now() - STUCK_MS))) unknown(ctx, m);
}
function unknown(ctx, m) {
  tx(ctx.db, () => {
    update(ctx.db, 'messages', m.id, { status: 'unknown' });
    ctx.db.prepare("UPDATE prospects SET state='exhausted', next_touch_at=NULL, updated_at=? WHERE id=? AND state='contacted'").run(iso(ctx.now()), m.prospect_id);
    logEvent(ctx, 'outreach.unknown', `prospect:${m.prospect_id}`, { messageRow: m.id });
  });
}

const maxTouches = (ctx) => Math.min(ctx.config.outreach.maxTouches, MAX_COMPOSED_TOUCHES);

/** Identificador fijo por prospecto y toque: la columna es UNIQUE, así que la propia base impide el segundo envío. */
function messageIdFor(ctx, prospectId, touch) {
  const key = createHash('sha256').update(`${ctx.config.baseUrl}|${prospectId}|${touch}`).digest('hex').slice(0, 24);
  return `<o${touch}.${key}@${normEmail(ctx.config.mail.from).split('@')[1]}>`;
}

function reserve(ctx, draft) {
  return tx(ctx.db, () => {
    const p = get(ctx.db, 'SELECT * FROM prospects WHERE id=?', draft.prospectId);
    const biz = get(ctx.db, 'SELECT * FROM businesses WHERE id=?', p.business_id);
    const messageId = messageIdFor(ctx, p.id, draft.touch);
    // Última comprobación, ya con la base bloqueada: algo pudo cambiar mientras se redactaba.
    if (p.touches !== draft.touch - 1 || !['ready', 'contacted'].includes(p.state) || normEmail(p.contact_email) !== draft.to) return null;
    if (suppressedRow(ctx, { email: draft.to, domain: biz.domain, businessId: biz.id }) || getSetting(ctx, 'outreach.paused')) return null;
    if (sentToday(ctx) >= dailyLimit(ctx) || get(ctx.db, 'SELECT 1 FROM messages WHERE message_id=?', messageId)) return null;
    const at = iso(ctx.now());
    const id = insert(ctx.db, 'messages', {
      prospect_id: p.id, direction: 'out', kind: 'outreach', from_addr: draft.from, to_addr: draft.to, subject: draft.subject, body_text: draft.text, body_html: draft.html,
      message_id: messageId, in_reply_to: draft.inReplyTo, status: 'sending', created_at: at,
      meta_json: JSON.stringify({ touch: draft.touch, offer: currentOffer(ctx), source: draft.source, claims: draft.claims }),
    });
    const gap = Math.max(ctx.config.outreach.minHoursBetweenTouches, 48) * HOUR;
    update(ctx.db, 'prospects', p.id, { state: 'contacted', touches: draft.touch, last_touch_at: at, next_touch_at: draft.touch < maxTouches(ctx) ? iso(+ctx.now() + gap) : null, updated_at: at });
    return { id, messageId, before: p, prospect_id: p.id };
  });
}

async function deliver(ctx, draft, r) {
  try {
    await ctx.mailer.send({ from: draft.from, to: draft.to, subject: draft.subject, text: draft.text, html: draft.html, headers: draft.headers, inReplyTo: draft.inReplyTo || undefined, messageId: r.messageId });
  } catch (err) {
    const code = Number(err.responseCode) || 0;
    const refused = err.notSent === true || code >= 400;
    if (!refused) { unknown(ctx, r); return { sent: 0, reason: 'unknown' }; }
    // El servidor no lo aceptó: seguro que no salió. Se libera el identificador y el toque.
    const noMailbox = code >= 500 && /(^|\D)5\.1\.[0-9]|user unknown|no such user|mailbox (unavailable|not found)|recipient (address )?rejected/i.test(`${err.message} ${err.response || ''}`);
    const failures = n(ctx, "SELECT COUNT(*) AS n FROM messages WHERE prospect_id=? AND kind='outreach' AND status='failed'", r.prospect_id) + 1;
    const at = iso(ctx.now());
    tx(ctx.db, () => {
      update(ctx.db, 'messages', r.id, { status: 'failed', message_id: `${r.messageId}#failed-${r.id}`, meta_json: JSON.stringify({ touch: draft.touch, code, error: err.code || null }) });
      const now = get(ctx.db, 'SELECT state FROM prospects WHERE id=?', r.prospect_id).state;
      if (now === 'contacted' && !noMailbox) update(ctx.db, 'prospects', r.prospect_id, { state: failures >= 3 ? 'exhausted' : r.before.state, touches: r.before.touches, last_touch_at: r.before.last_touch_at, next_touch_at: failures >= 3 ? null : iso(+ctx.now() + DAY), updated_at: at });
      logEvent(ctx, 'outreach.refused', `prospect:${r.prospect_id}`, { touch: draft.touch, code, error: err.code || null, noMailbox });
    });
    if (noMailbox) await (await dep(ctx, 'suppress'))(ctx, draft.to, 'bounced');
    // Fallos de cuenta o de red afectan a todos: se espera una hora antes de probar con otro.
    else setSetting(ctx, 'outreach.retryAfter', iso(+ctx.now() + HOUR));
    return { sent: 0, reason: noMailbox ? 'bounced' : 'refused' };
  }
  tx(ctx.db, () => {
    update(ctx.db, 'messages', r.id, { status: 'sent', sent_at: iso(ctx.now()) });
    logEvent(ctx, 'outreach.sent', `prospect:${r.prospect_id}`, { touch: draft.touch, channel: r.before.channel, source: draft.source });
  });
  return { sent: 1, reason: null, prospectId: r.prospect_id, touch: draft.touch };
}

/** El segundo mensaje enlaza la muestra: se crea entonces, con el mismo estudio del que salen las cifras. */
async function ensureSample(ctx, p) {
  if (p.channel === 'agency') return;
  const { studyId } = parse(p.signal_json);
  if (p.report_id && get(ctx.db, "SELECT 1 FROM reports WHERE id=? AND kind='sample' AND study_id=? AND business_id=?", p.report_id, studyId, p.business_id)) return;
  const report = await (await dep(ctx, 'buildReport'))(ctx, { businessId: p.business_id, studyId, kind: 'sample' });
  update(ctx.db, 'prospects', p.id, { report_id: report.id, updated_at: iso(ctx.now()) });
}

/** Terminada la secuencia, si nadie contesta se da por agotado. */
function expire(ctx) {
  ctx.db.prepare("UPDATE prospects SET state='exhausted', next_touch_at=NULL, updated_at=? WHERE state='contacted' AND touches>=? AND last_touch_at<?")
    .run(iso(ctx.now()), maxTouches(ctx), iso(+ctx.now() - 14 * DAY));
}

let running = false;
export async function outreachTick(ctx) {
  if (running) return { sent: 0, reason: 'busy' };
  running = true;
  try { return await tick(ctx); } finally { running = false; }
}

async function tick(ctx) {
  const stop = (reason) => ({ sent: 0, reason });
  sweep(ctx);
  expire(ctx);
  if (!ctx.config.outreach.enabled) return stop('outreach_disabled');
  if (!ctx.mailer) return stop('no_mailer');
  if (!checkHealth(ctx)) return stop('paused');
  const exp = decideExperiment(ctx);
  if (inboxStale(ctx)) return stop('inbox_unread');
  if (new Date(getSetting(ctx, 'outreach.retryAfter', 0)) > ctx.now()) return stop('backoff');
  const last = get(ctx.db, `SELECT MAX(created_at) AS t FROM messages WHERE ${OUT}`)?.t;
  if (last && ctx.now() - new Date(last) < GAP_MS) return stop('gap');
  if (sentToday(ctx) >= dailyLimit(ctx)) return stop('daily_cap');

  // Primero se acaba lo empezado; después, los mejores prospectos nuevos.
  const due = all(ctx.db, `SELECT p.*, b.state AS b_state FROM prospects p JOIN businesses b ON b.id=p.business_id
    WHERE p.state IN ('ready','contacted') AND p.touches<? AND (p.next_touch_at IS NULL OR p.next_touch_at<=?)
    ORDER BY p.touches>0 DESC, p.score DESC, p.id`, maxTouches(ctx), iso(ctx.now()));
  let reason = 'nothing_due';
  for (const p of due) {
    if (p.touches === 0 && !exp.open) { reason = 'cohort_full'; continue; }
    if (!inBusinessHours(ctx.now(), p.b_state)) { reason = 'outside_hours'; continue; }
    try {
      let gate = await canContact(ctx, p.id);
      if (gate.reason === 'verification_stale' && await reverify(ctx, p.id)) gate = await canContact(ctx, p.id);
      if (!gate.ok) {
        reason = gate.reason;
        // Motivos que no se arreglan esperando.
        const end = { suppressed: 'unsubscribed', stale_study: 'exhausted', previous_unconfirmed: 'exhausted', already_customer: 'customer', free_lead: 'interested', domain_closed: 'exhausted', max_touches: 'exhausted', has_replied: 'replied' }[reason];
        if (end) { update(ctx.db, 'prospects', p.id, { state: end, next_touch_at: null, updated_at: iso(ctx.now()) }); logEvent(ctx, 'outreach.closed', `prospect:${p.id}`, { reason }); }
        continue;
      }
      const touch = p.touches + 1;
      if (touch >= 2) await ensureSample(ctx, p);
      const draft = await compose(ctx, p.id, touch);
      const review = await reviewMessage(ctx, draft);
      if (!review.ok) { reason = 'rejected'; hold(ctx, p, touch, review.problems); continue; }
      // Entre medias pudo entrar una baja o una respuesta.
      const again = await canContact(ctx, p.id);
      if (!again.ok) { reason = again.reason; continue; }
      const r = reserve(ctx, draft);
      if (!r) { reason = 'changed'; continue; }
      return await deliver(ctx, draft, r);
    } catch (err) {
      reason = 'error';
      hold(ctx, p, p.touches + 1, [String(err.message).slice(0, 200)]);
      if (['total_budget', 'customer_budget'].includes(err.code)) return stop(err.code);
    }
  }
  return stop(reason);
}

/** Un borrador rechazado se reintenta al día siguiente; al tercero se abandona ese prospecto. */
function hold(ctx, p, touch, problems) {
  logEvent(ctx, 'outreach.rejected', `prospect:${p.id}`, { touch, problems });
  const times = n(ctx, "SELECT COUNT(*) AS n FROM events WHERE type='outreach.rejected' AND entity=?", `prospect:${p.id}`);
  update(ctx.db, 'prospects', p.id, times >= 3 ? { state: 'exhausted', next_touch_at: null, updated_at: iso(ctx.now()) } : { next_touch_at: iso(+ctx.now() + DAY), updated_at: iso(ctx.now()) });
}

const STAGES = ['found', 'qualified', 'ready', 'contacted', 'replied', 'interested', 'customer'];
const blank = () => ({ ...Object.fromEntries(STAGES.map((s) => [s, 0])), exits: {} });

/** Embudo acumulado: quien llegó a una etapa cuenta en todas las anteriores. */
export function funnel(ctx) {
  const byChannel = {}, total = blank();
  for (const p of all(ctx.db, "SELECT p.*, EXISTS (SELECT 1 FROM messages m WHERE m.prospect_id=p.id AND m.direction<>'out' AND m.kind NOT LIKE '%bounce%' AND m.kind NOT LIKE '%auto%') AS wrote FROM prospects p")) {
    const reached = p.state === 'customer' ? 6 : p.state === 'interested' ? 5 : ['replied', 'not_interested'].includes(p.state) || p.wrote ? 4 : p.touches > 0 ? 3
      : p.contact_email ? 2 : ['new', 'discarded'].includes(p.state) ? 0 : 1;
    for (const f of [total, byChannel[p.channel] ||= blank()]) {
      for (let i = 0; i <= reached; i++) f[STAGES[i]]++;
      if (['discarded', 'no_contact', 'unsubscribed', 'not_interested', 'bounced', 'exhausted'].includes(p.state)) f.exits[p.state] = (f.exits[p.state] || 0) + 1;
    }
  }
  const outside = 'NOT EXISTS (SELECT 1 FROM prospects p WHERE p.touches>0 AND p.business_id=';
  const inbound = {
    checks: n(ctx, `SELECT COUNT(*) AS n FROM reports r WHERE r.kind='check' AND ${outside}r.business_id)`),
    customers: n(ctx, `SELECT COUNT(*) AS n FROM customers c WHERE EXISTS (SELECT 1 FROM orders o WHERE o.customer_id=c.id) AND ${outside}c.business_id)`),
  };
  const paid = get(ctx.db, `SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS cents FROM orders WHERE status IN ${PAID}`);
  return {
    stages: STAGES, total, byChannel, inbound, orders: { paid: Number(paid.n), revenueCents: Number(paid.cents) },
    messagesSent: n(ctx, "SELECT COUNT(*) AS n FROM messages WHERE kind='outreach' AND direction='out' AND status='sent'"),
    health: health(ctx), paused: getSetting(ctx, 'outreach.paused'), stopped: getSetting(ctx, 'outreach.stopped'), offer: currentOffer(ctx),
  };
}
