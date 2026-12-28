// Salida de respuestas y correos a clientes. Todo mensaje se apunta antes de enviarse, con un identificador fijo:
// un corte puede dejar un envío en duda («unknown»), nunca repetirlo.
import { createHash } from 'node:crypto';
import { all, get, insert, update, logEvent } from '../db.mjs';
import { domainOf, normalizeEmail, textToHtml } from './address.mjs';
import { silenced } from './suppress.mjs';

const MAX_ATTEMPTS = 8;
const STUCK_MS = 15 * 60_000;
export const parse = (s) => { try { return JSON.parse(s) ?? {}; } catch { return {}; } };

/** Mismo propósito, mismo Message-ID. Sirve de clave única en la base. */
export function fixedId(ctx, ...parts) {
  const from = normalizeEmail(ctx.config.mail.from);
  return `<${createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 32)}@${from ? domainOf(from) : 'localhost'}>`;
}

/** Devuelve el id de la fila, o null si ese mensaje ya existía. */
export function reserve(ctx, { messageId, kind, prospectId, customerId, to, subject, text, inReplyTo, headers = {}, references, meta = {} }) {
  if (get(ctx.db, 'SELECT 1 FROM messages WHERE message_id=?', messageId)) return null;
  return insert(ctx.db, 'messages', {
    prospect_id: prospectId, customer_id: customerId, direction: 'out', kind, from_addr: ctx.config.mail.from, to_addr: to, subject,
    body_text: text, body_html: textToHtml(text), message_id: messageId, in_reply_to: inReplyTo || null, status: 'queued',
    meta_json: JSON.stringify({ ...meta, headers, references }), created_at: ctx.now().toISOString(),
  });
}

/** 'sent' | 'queued' (se reintentará) | 'unknown' | 'failed' | 'cancelled' */
export async function transmit(ctx, id) {
  const row = get(ctx.db, 'SELECT * FROM messages WHERE id=?', id);
  const meta = parse(row.meta_json);
  if (row.status !== 'queued') return row.status;
  const end = (status, extra = {}) => { update(ctx.db, 'messages', id, { status, meta_json: JSON.stringify({ ...meta, ...extra }) }); return status; };
  // La baja puede haber llegado mientras esperaba en la cola.
  const { to_addr: to, prospect_id: prospectId, customer_id: customerId } = row;
  if (row.kind !== 'tx:owner_summary' && silenced(ctx, { to, prospectId, customerId, final: meta.final })) return end('cancelled');
  if (!ctx.mailer) return 'queued';
  if (!ctx.db.prepare("UPDATE messages SET status='sending', sent_at=? WHERE id=? AND status='queued'").run(ctx.now().toISOString(), id).changes) return 'sending';
  try {
    await ctx.mailer.send({ to: row.to_addr, subject: row.subject, text: row.body_text, html: row.body_html, headers: meta.headers, inReplyTo: row.in_reply_to || undefined, references: meta.references, messageId: row.message_id });
    return end('sent');
  } catch (err) {
    const attempts = (meta.attempts || 0) + 1;
    const retry = err.notSent && !err.permanent && attempts < MAX_ATTEMPTS;
    const status = retry ? 'queued' : err.notSent ? 'failed' : 'unknown';
    if (status !== 'queued') logEvent(ctx, 'mail.not_confirmed', `message:${id}`, { kind: row.kind, status, code: err.code || null });
    ctx.log(`correo ${row.kind} #${id}: ${status} (${err.code || err.name})`);
    return end(status, { attempts });
  }
}

export async function flush(ctx) {
  const stuck = new Date(ctx.now() - STUCK_MS).toISOString();
  for (const r of all(ctx.db, "SELECT id, kind FROM messages WHERE direction='out' AND status='sending' AND (kind='reply' OR kind LIKE 'tx:%') AND sent_at<?", stuck)) {
    update(ctx.db, 'messages', r.id, { status: 'unknown' });
    logEvent(ctx, 'mail.not_confirmed', `message:${r.id}`, { kind: r.kind, status: 'unknown' });
  }
  if (!ctx.mailer) return;
  for (const { id } of all(ctx.db, "SELECT id FROM messages WHERE direction='out' AND status='queued' AND (kind='reply' OR kind LIKE 'tx:%') ORDER BY id LIMIT 20")) await transmit(ctx, id);
}
