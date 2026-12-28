import { config } from '../core/config.mjs';
import { db, tx, newId, isSuppressed, logEvent } from '../core/db.mjs';
import { enqueue } from '../core/jobs.mjs';
import { getProspect, setProspect } from './prospects.mjs';
import { buildMessage, coreText, similarity, unsubscribeUrl } from './message.mjs';
import { buildMime, parseFrom, parseUrl, smtpSend } from './smtp.mjs';
import { inboxFresh, inboxUrl, markOutcome } from './inbox.mjs';
import { applyRules, outreachPause } from './rules.mjs';
import { isRole } from './contact.mjs';
import { storeSuppressed, storeOrders, twinContacted } from './domains.mjs';

export const RAMP = [2, 3, 5, 8, 11, 15], SIMILARITY_MAX = 0.5, FOLLOWUP_DAYS = 5, MIN_GAP_H = 48, MAX_TOUCHES = 2, SPACING_MIN = 25;
// Proveedores cuyas condiciones exigen consentimiento previo: ahí no se manda contacto en frío.
const OPT_IN_ONLY = /(resend|sendgrid|mailgun|postmarkapp|sparkpostmail|mandrillapp|brevo|sendinblue|mailjet|amazonaws)\.(com|net|org|co)$/i;

/** Qué falta por configurar. Con algo en la lista, el canal está apagado y no gasta ni busca. */
export function configProblems() {
  const c = config(), out = [];
  if (!c.outreach.enabled) out.push('OUTREACH_ENABLED is not true');
  if (!c.business.name) out.push('BUSINESS_NAME is missing');
  if (c.business.postalAddress.length < 15) out.push('POSTAL_ADDRESS is missing (required by CAN-SPAM)');
  if (c.appSecret.length < 32) out.push('APP_SECRET is missing (unsubscribe links could not be verified later)');
  if (!/^https:\/\/(?!localhost|127\.)[^/]+\.[a-z]{2,}/i.test(c.publicUrl)) out.push('PUBLIC_URL must be a public https address (unsubscribe has to work)');
  const from = parseFrom(c.outreach.from);
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(from.email)) out.push('OUTREACH_FROM is missing');
  try {
    const u = parseUrl(c.outreach.smtpUrl, 'smtps');
    if (OPT_IN_ONLY.test(u.host)) out.push(`${u.host} only allows mail to people who opted in`);
    if (u.user.toLowerCase().split('@')[1] !== from.email.split('@')[1]) out.push('OUTREACH_FROM must be on the same domain as the SMTP mailbox');
  } catch { out.push('OUTREACH_SMTP_URL is missing (smtps://user:pass@host)'); }
  return out;
}

const zoned = (at, tz) => Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', hourCycle: 'h23', month: 'numeric', day: 'numeric' }).formatToParts(at).map((p) => [p.type, p.value]));
const FIXED = ['1-1', '6-19', '7-4', '11-11', '12-25'], MONDAYS = { 1: 3, 2: 3, 9: 1, 10: 2 }; // Luther King, Presidentes, Trabajo, Colón
/** Festivos federales por regla, no por año. Si uno fijo cae en sábado se celebra el viernes, y si cae en domingo, el lunes. */
function isHoliday(wd, m, d) {
  if (FIXED.includes(`${m}-${d}`) || (wd === 'Fri' && FIXED.includes(`${m}-${d + 1}`)) || (wd === 'Mon' && FIXED.includes(`${m}-${d - 1}`))) return true;
  if (wd === 'Mon' && (MONDAYS[m] === Math.ceil(d / 7) || (m === 5 && d > 24))) return true; // el último lunes de mayo es Memorial Day
  if (m === 11 && ((wd === 'Thu' && Math.ceil(d / 7) === 4) || (wd === 'Fri' && Math.ceil((d - 1) / 7) === 4))) return true; // Acción de Gracias y su viernes
  return m === 12 && d >= 24; // no es festivo, pero nadie lee propuestas; cubre también el Año Nuevo adelantado al 31
}
/** Horario laboral a la vez en las dos costas: 12:00 a 17:00 del Este. No sabemos dónde está cada tienda. */
export function usOpen(at) {
  const e = zoned(at, 'America/New_York');
  if (['Sat', 'Sun'].includes(e.weekday) || isHoliday(e.weekday, Number(e.month), Number(e.day))) return false;
  return Number(e.hour) >= 12 && Number(e.hour) < 17;
}
export function nextOpen(at) { let t = at; while (!usOpen(t)) t += 15 * 60e3; return t; }

const rows = (sql, ...a) => db().prepare(sql).all(...a);
const COUNTED = "channel='outreach' AND status IN ('sending','sent','unknown','bounced')";
export function dailyLimit(at = Date.now()) {
  const first = rows(`SELECT MIN(created_at) t FROM messages WHERE ${COUNTED}`)[0].t;
  const week = first ? Math.max(0, Math.floor((at - Date.parse(first)) / (7 * 86400e3))) : 0;
  return Math.max(0, Math.min(config().outreach.dailyMax, RAMP[Math.min(week, RAMP.length - 1)]));
}
const sentLastDay = (at) => rows(`SELECT COUNT(*) n FROM messages WHERE ${COUNTED} AND created_at>?`, new Date(at - 86400e3).toISOString())[0].n;

/** Todas las razones por las que este mensaje no puede salir ahora. Lista vacía = puede. */
export function evaluate(p, msg, at = Date.now()) {
  const why = [...configProblems().map((x) => `config: ${x}`)], add = (bad, reason) => bad && why.push(reason);
  const c = config(), touch = p.touches + 1, to = p.contact_email || '', iso = (h) => new Date(at - h * 3600e3).toISOString();
  const pause = outreachPause(at);
  add(pause, `paused: ${pause?.why}`);
  add(!usOpen(at), 'outside US business hours');
  add(touch === 1 ? p.stage !== 'ready' : p.stage !== 'contacted', touch === 1 ? `sample not ready (stage ${p.stage})` : `no follow-up in stage ${p.stage}`);
  add(!p.sample_order_id, 'no sample made for this store');
  add(p.email_status !== 'valid', 'email not verified as valid');
  add(!isRole(to) || to.split('@')[1] !== p.store_domain || !p.contact_source, 'not a business address published by the store');
  add(isSuppressed(to || p.store_domain) || storeSuppressed(p), 'suppressed');
  add(storeOrders(p), 'already our customer or asked for a sample');
  add(touch > MAX_TOUCHES, 'maximum of one follow-up');
  add(p.last_touch_at && p.last_touch_at > iso(MIN_GAP_H), `less than ${MIN_GAP_H} h since the last message`);
  add(touch > 1 && p.last_touch_at > iso(FOLLOWUP_DAYS * 24), `follow-up before ${FOLLOWUP_DAYS} days`);
  // Sin leer respuestas no sabemos si pidieron parar, ni vemos rebotes: no se escribe a nadie a ciegas.
  add(!inboxFresh(at), inboxUrl() ? 'the mailbox has not been read in the last 24 h' : 'reply detection is off (OUTREACH_IMAP_URL or signed heartbeat)');
  const mine = rows("SELECT to_addr FROM messages WHERE channel='outreach' AND prospect_id=? AND status<>'failed'", p.id);
  add(mine.some((m) => m.to_addr !== to) || twinContacted(p), 'only one person per store');
  add(sentLastDay(at) >= dailyLimit(at), `daily limit reached (${dailyLimit(at)})`);
  if (!msg) { why.push('no message'); return { ok: false, why }; }
  const hosts = [...msg.text.matchAll(/https?:\/\/([^/\s]+)/g)].map((m) => m[1].replace(/^www\./, '')), ours = new URL(c.publicUrl).host.replace(/^www\./, '');
  add(hosts.some((h) => h !== ours && h !== p.store_domain), 'links to a third site');
  add(!msg.text.includes(unsubscribeUrl(p.id)), 'no unsubscribe link');
  add(!c.business.postalAddress || !msg.text.includes(c.business.postalAddress), 'no postal address');
  add(!/This is an advertisement from /.test(msg.text), 'not identified as an ad');
  add(/^\s*(re|fwd?|aw)\s*:/i.test(msg.subject) || /[\r\n]/.test(msg.subject) || !msg.subject, 'misleading subject');
  add(p.signal?.doubt && !coreText(msg.text).includes(p.signal.doubt.quote.replace(/https?:\/\/\S+/gi, '').trim()), 'the message does not use this store’s own signal');
  const close = Math.max(0, ...rows("SELECT body FROM messages WHERE channel='outreach' AND kind=? AND prospect_id<>? AND status<>'failed' AND body IS NOT NULL ORDER BY created_at DESC LIMIT 50", `touch${touch}`, p.id).map((r) => similarity(r.body, msg.text)));
  add(close > SIMILARITY_MAX, `too similar to a previous message (${Math.round(close * 100)}%)`);
  return { ok: !why.length, why, similarity: close };
}
export function preview(id, at = Date.now()) {
  const p = getProspect(id);
  if (!p) return null;
  const message = p.signal?.doubt ? buildMessage(p, Math.min(p.touches + 1, MAX_TOUCHES)) : null;
  return { from: fromHeader(), to: p.contact_email, stage: p.stage, message, headers: listHeaders(p.id), verdict: evaluate(p, message, at) };
}
const fromHeader = () => { const f = parseFrom(config().outreach.from); return `${config().business.name || f.name} <${f.email}>`; };
const listHeaders = (id) => ({ 'List-Unsubscribe': `<${unsubscribeUrl(id)}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });

/** Encola envíos separados entre sí, dentro del horario. La decisión final se toma otra vez al salir. */
export function schedule(at = Date.now()) {
  if (configProblems().length || applyRules(at) || !inboxFresh(at)) return 0;
  const room = dailyLimit(at) - sentLastDay(at);
  const due = room > 0 ? rows(`SELECT id, touches FROM prospects WHERE stage='ready' OR (stage='contacted' AND touches<? AND last_touch_at<?)
    ORDER BY stage='ready', score DESC LIMIT ?`, MAX_TOUCHES, new Date(at - FOLLOWUP_DAYS * 86400e3).toISOString(), room) : [];
  let t = nextOpen(at), n = 0;
  for (const p of due) {
    if (enqueue('outreach.send', { prospectId: p.id }, { dedupeKey: `outreach:${p.id}:${p.touches}:${new Date(t).toISOString().slice(0, 10)}`, delaySec: Math.round((t - at) / 1000) })) n++;
    t = nextOpen(t + SPACING_MIN * 60e3);
  }
  return n;
}

/** ÚNICA salida de correo en frío. Reserva el envío antes de abrir la conexión: un corte nunca provoca un segundo correo. */
export async function sendOutreach(id, { at = Date.now(), smtp = smtpSend } = {}) {
  applyRules(at);
  const plan = tx(() => {
    const p = getProspect(id);
    if (!p) return { why: ['unknown prospect'] };
    const msg = p.signal?.doubt ? buildMessage(p, p.touches + 1) : null, v = evaluate(p, msg, at);
    logEvent('growth.policy', id, { ok: v.ok, why: v.why, touch: p.touches + 1, similarity: v.similarity });
    if (!v.ok) return { why: v.why };
    const mid = newId('msg'), when = new Date(at).toISOString();
    db().prepare("INSERT INTO messages(id,channel,kind,to_addr,subject,body,status,prospect_id,created_at) VALUES(?,'outreach',?,?,?,?,'sending',?,?)")
      .run(mid, `touch${p.touches + 1}`, p.contact_email, msg.subject, msg.text, id, when);
    setProspect(id, { stage: 'contacted', touches: p.touches + 1, last_touch_at: when });
    return { p, msg, mid };
  });
  if (!plan.p) return { sent: false, why: plan.why };
  const { p, msg, mid } = plan, from = fromHeader();
  const mark = (status, error = null, pid = null) => db().prepare('UPDATE messages SET status=?, error=?, provider_id=? WHERE id=?').run(status, error, pid, mid);
  let mime;
  try {
    mime = buildMime({ from, to: p.contact_email, subject: msg.subject, text: msg.text, headers: listHeaders(id), date: new Date(at) });
    await smtp({ url: config().outreach.smtpUrl, from: parseFrom(from).email, to: p.contact_email, mime: mime.raw });
    mark('sent', null, mime.id); logEvent('growth.sent', id, { touch: p.touches + 1 });
    return { sent: true };
  } catch (e) {
    const err = String(e.message).slice(0, 200);
    if (e.phase === 'sent' && !e.smtpCode) { mark('unknown', err, mime?.id); logEvent('growth.sent', id, { touch: p.touches + 1, unsure: true }); return { sent: true, why: ['no final answer from the server; not repeated'] }; }
    if (e.phase === 'rcpt' && e.permanent) { mark('sent', err, mime?.id); markOutcome(id, 'bounce'); return { sent: false, why: ['address refused'] }; }
    mark('failed', err);
    setProspect(id, { stage: p.stage, touches: p.touches, last_touch_at: p.last_touch_at });
    logEvent('growth.send_failed', id, { phase: e.phase, err });
    return { sent: false, why: [err] };
  }
}
/** Un proceso que murió enviando deja la fila en `sending`: se da por enviado. */
export const settleStuck = () => db().prepare("UPDATE messages SET status='unknown', error='interrupted' WHERE channel='outreach' AND status='sending' AND created_at<?").run(new Date(Date.now() - 3600e3).toISOString()).changes;
