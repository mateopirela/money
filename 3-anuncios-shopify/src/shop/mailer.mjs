import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from '../core/config.mjs';
import { db, now, newId, logEvent } from '../core/db.mjs';
import { enqueue } from '../core/jobs.mjs';
import { mailDryRun, switches } from './settings.mjs';

const get = (id) => db().prepare('SELECT * FROM messages WHERE id=?').get(id);
const mark = (id, status, error = null, providerId = null) => db().prepare('UPDATE messages SET status=?, error=?, provider_id=COALESCE(?,provider_id) WHERE id=?').run(status, error, providerId, id);

/** Un pedido pagado se entrega aunque la persona se haya dado de baja de la prospección; un rebote o queja sí lo para. */
function blockedBy(to, orderId) {
  const s = db().prepare('SELECT reason FROM suppressions WHERE value IN (?,?)').get(to, to.split('@')[1]);
  if (!s) return null;
  const paid = orderId && db().prepare('SELECT amount_usd a FROM orders WHERE id=?').get(orderId)?.a > 0;
  return paid && !/bounce|complain|invalid/i.test(s.reason) ? null : `suppressed: ${s.reason}`;
}

/**
 * Solo correo que la persona pidió. `dedupe` hace que repetir un trabajo no repita el envío.
 * Nunca lanza por culpa del proveedor: devuelve la fila de `messages` con su estado.
 */
export async function sendMail({ to, subject, text, html, kind, orderId = null, dedupe = null }) {
  const id = dedupe ? `msg_${createHash('sha256').update(`${kind}|${orderId}|${dedupe}`).digest('hex').slice(0, 20)}` : newId('msg');
  db().prepare("INSERT OR IGNORE INTO messages(id,channel,kind,to_addr,subject,body,status,order_id,created_at) VALUES(?,'transactional',?,?,?,?,'queued',?,?)")
    .run(id, kind, to.toLowerCase(), subject, JSON.stringify({ text, html }), orderId, now());
  if (await attempt(id)) enqueue('mail.send', { messageId: id }, { dedupeKey: `mail:${id}`, delaySec: 60 });
  return get(id);
}

/** Un intento. Devuelve true si vale la pena repetirlo. */
async function attempt(id) {
  const m = get(id);
  if (!m || !['queued', 'blocked_no_provider'].includes(m.status)) return false;
  const stop = blockedBy(m.to_addr, m.order_id);
  if (stop) { mark(id, 'suppressed', stop); return false; }
  const body = JSON.parse(m.body);
  const { mail } = config();
  if (mailDryRun()) {
    const dir = join(config().dataDir, 'outbox'); mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id}.eml`), `From: ${mail.from || 'dry-run@localhost'}\nTo: ${m.to_addr}\nSubject: ${m.subject}\nX-Kind: ${m.kind}\n\n${body.text}\n`);
    mark(id, 'dry_run'); return false;
  }
  const { on, reason } = switches().mail;
  if (!on) {
    if (m.status !== 'blocked_no_provider') logEvent('mail_blocked', m.order_id, { kind: m.kind, reason });
    mark(id, 'blocked_no_provider', reason); return false;
  }
  let res; let data = {};
  try {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${mail.resendKey}`, 'content-type': 'application/json', 'idempotency-key': id },
      body: JSON.stringify({ from: mail.from, to: [m.to_addr], subject: m.subject, text: body.text, html: body.html }),
    });
    data = await res.json().catch(() => ({}));
  } catch (e) { mark(id, 'queued', `network: ${e.name}`); return true; }
  if (res.ok) { mark(id, 'sent', null, data.id); return false; }
  const err = `${res.status} ${data.name || ''}`.trim();
  if (res.status === 429 || res.status >= 500 || data.name === 'concurrent_idempotent_requests') { mark(id, 'queued', err); return true; }
  if (res.status === 401 || res.status === 403) { // es la clave o el dominio, no este correo: espera a que se arregle y sale con requeueMail
    mark(id, 'blocked_no_provider', err); logEvent('alert', 'mail_key_rejected', { kind: m.kind, orderId: m.order_id, err }); return false;
  }
  mark(id, 'failed', err); logEvent('alert', 'mail_rejected', { kind: m.kind, orderId: m.order_id, err });
  return false;
}

export const mailHandlers = {
  'mail.send': async ({ messageId }) => {
    if (await attempt(messageId)) throw new Error(`mail retry: ${get(messageId).error}`);
  },
};

/** Recupera correos que quedaron sin enviar por una caída, porque no había proveedor o porque rechazó la clave. Se llama cada hora. */
export function requeueMail() {
  const since = (ms) => new Date(Date.now() - ms).toISOString();
  const rows = db().prepare(`SELECT id FROM messages WHERE channel='transactional' AND created_at>? AND created_at<?
    AND (status='queued' OR (status='blocked_no_provider' AND ? AND (kind<>'confirm' OR created_at>?))) AND id GLOB 'msg_*' AND body IS NOT NULL AND order_id IS NOT NULL`)
    .all(since(7 * 86400_000), since(30 * 60_000), switches().mail.on ? 1 : 0, since(24 * 3600_000)); // un enlace de confirmación dura 48 h
  for (const r of rows) enqueue('mail.send', { messageId: r.id }, { dedupeKey: `mail:${r.id}:${now().slice(0, 13)}` });
  return rows.length;
}
