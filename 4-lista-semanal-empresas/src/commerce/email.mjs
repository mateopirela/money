// Envío por Resend. `sent` evita repetir un correo; Idempotency-Key cubre los envíos de resultado dudoso.
import { esc, sha } from '../core/util.mjs';
import { sleep } from './stripe.mjs';

const TRIES = 3, TIMEOUT_MS = 10000;
const BUSY_MS = 2 * 60e3;            // otro proceso puede estar enviándolo ahora mismo
const KEY_LIFE_MS = 23 * 3600e3;     // Resend recuerda la clave 24 h
const NOT_REACHED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN']);

export const mailReady = (env) => Boolean(env.RESEND_API_KEY && env.MAIL_FROM && env.POSTAL_ADDRESS);

export async function sendEmail(ctx, { to, subject, html, text, key, unsubscribeUrl = null, paid = false }) {
  const { env, store } = ctx;
  const refuse = (reason) => { ctx.log(`email not sent: ${reason}`); return { ok: false, skipped: true, reason }; };
  if (!key) throw new Error('Falta la clave del correo');
  if (!env.MAIL_FROM) return refuse('MAIL_FROM missing');
  if (!env.POSTAL_ADDRESS) return refuse('POSTAL_ADDRESS missing');
  if (!env.RESEND_API_KEY) return refuse('RESEND_API_KEY missing');

  const now = ctx.now();
  let attempt = 0;
  if (!(await store.create('sent', key, { at: now.toISOString(), state: 'sending' }))) {
    const prev = await store.get('sent', key);
    if (prev && prev.state !== 'sending') return { ok: true, skipped: true };
    // Quedó a medias: solo es seguro repetir mientras Resend recuerda la clave. Después, mejor no duplicar.
    const age = prev ? now - new Date(prev.at) : 0;
    if (!prev || age < BUSY_MS) return { ok: false, skipped: true, reason: 'in_progress' };
    attempt = prev.attempt ?? 0;
    if (age >= KEY_LIFE_MS) {
      // Lo que alguien pagó se vuelve a enviar: un duplicado es mejor que nada. El resto se da por enviado.
      if (!paid) return { ok: false, skipped: true, reason: 'unknown' };
      await store.put('sent', key, { at: now.toISOString(), state: 'sending', attempt: ++attempt });
    }
  }

  const address = env.POSTAL_ADDRESS;
  const headers = {};
  let footHtml = `<p style="color:#666;font-size:12px">${esc(address)}`, footText = `\n\n--\n${address}`;
  if (unsubscribeUrl) {
    headers['List-Unsubscribe'] = `<${unsubscribeUrl}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    footHtml += `<br><a href="${esc(unsubscribeUrl)}">Unsubscribe</a>`;
    footText += `\nUnsubscribe: ${unsubscribeUrl}`;
  }
  const body = JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, html: `${html}${footHtml}</p>`, text: `${text}${footText}`, ...(unsubscribeUrl ? { headers } : {}) });

  let ambiguous = false, why = '';
  for (let i = 1; i <= TRIES; i++) {
    if (i > 1) await sleep(ctx, 500 * 2 ** (i - 2));
    let r, name = null;
    try {
      r = await ctx.fetch('https://api.resend.com/emails', {
        method: 'POST', body, signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'user-agent': 'weekly-list/1.0', 'idempotency-key': sha(attempt ? `${key}#${attempt}` : key) },
      });
    } catch (e) {
      if (!NOT_REACHED.has(e?.cause?.code)) ambiguous = true;
      why = 'no response'; continue;
    }
    if (!r.ok) { try { name = (await r.json())?.name ?? null; } catch { /* sin cuerpo */ } }
    // Misma clave con otro contenido: Resend ya aceptó antes un correo con ella.
    if (r.ok || name === 'invalid_idempotent_request') {
      try { await store.put('sent', key, { at: now.toISOString(), state: 'sent' }); } catch { ctx.log('email sent, but not recorded'); }
      return { ok: true, skipped: false };
    }
    why = `resend ${r.status}`;
    if (name === 'concurrent_idempotent_requests') { ambiguous = true; continue; }
    if (r.status < 500 && r.status !== 429 && r.status !== 409) { ambiguous = false; break; }
    if (name?.endsWith('quota_exceeded')) break;
  }
  ctx.log(`email failed: ${why}`);
  if (!ambiguous) await store.del('sent', key);
  return { ok: false, skipped: false, reason: ambiguous ? 'unknown' : 'failed' };
}
