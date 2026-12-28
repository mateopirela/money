// Único punto de salida de correo (Resend por fetch).
// Garantía: cada clave sale una sola vez. Primero se reserva `outbox/{key}`, luego se envía, y si el
// proceso muere en medio se repite con la misma clave de idempotencia y el mismo cuerpo, que Resend
// reconoce durante 24 h. Pasado ese plazo sin saber qué ocurrió no se reenvía: mejor uno menos que dos.
import { esc, isEmail, newId, normEmail, safeUrl, sha, weekKey } from '../core/util.mjs';
import { raiseAlert, resolveAlert } from './alerts.mjs';
import { call, hoursSince, listAll, safeError } from './common.mjs';

const API = 'https://api.resend.com/emails';
const STALE_CLAIM_HOURS = 5 / 60;
const IDEMPOTENCY_HOURS = 23; // Resend guarda la clave 24 h; se deja margen
const MAX_AGE_HOURS = 7 * 24;
const TRIES_PER_CALL = 3;
const COMMERCIAL = new Set(['report', 'outreach']);
const KINDS = new Set(['transactional', 'report', 'outreach']);
const FINAL = new Set(['sent', 'failed']);

const sleep = (ctx, ms) => (ctx.deps?.sleep ? ctx.deps.sleep(ms) : new Promise((r) => { setTimeout(r, ms); }));
const iso = (ctx) => ctx.now().toISOString();

// ---- Bajas ----

/** Vuelve a fechar una baja repetida: así una baja posterior a una nueva alta cuenta. Un rebote no se rebaja a baja. */
export async function suppress(ctx, email, reason = 'unsubscribe') {
  const e = normEmail(email);
  if (!isEmail(e)) return false;
  await ctx.store.update('suppressions', sha(e), (cur) => ({
    reason: cur?.reason === 'bounce' ? 'bounce' : reason, at: iso(ctx), firstAt: cur?.firstAt || iso(ctx),
  }));
  return true;
}

export async function isSuppressed(ctx, email) {
  return Boolean(await ctx.store.get('suppressions', sha(normEmail(email))));
}

/**
 * ¿Puede salir este correo? La baja frena informes y captación, no lo transaccional; un rebote frena todo.
 * Quien se dio de baja y después confirmó un alta con doble paso ha vuelto a pedir los informes.
 */
async function suppressionBlocks(ctx, to, kind, customerId) {
  const s = await ctx.store.get('suppressions', sha(to));
  if (!s) return false;
  if (s.reason === 'bounce') return true;
  if (kind === 'transactional') return false;
  if (kind === 'report' && customerId) {
    const c = await ctx.store.get('customers', customerId);
    if (c?.confirmedAt && s.at && normEmail(c.email) === to && new Date(c.confirmedAt) > new Date(s.at)) return false;
  }
  return true;
}
/** Lo mismo, para que el ciclo no gaste en un informe que no va a salir. */
export const reportsPaused = (ctx, customer) => suppressionBlocks(ctx, normEmail(customer.email), 'report', customer.id);

// ---- Envío ----

async function buildPayload(ctx, { to, subject, html, text, kind, headers = {} }) {
  const { email, outreach, postalAddress, baseUrl } = ctx.config;
  const from = kind === 'outreach' ? outreach.from : email.from;
  if (kind === 'outreach' && !outreach.enabled) return { blocked: 'outreach_disabled' };
  if (email.resendKey && !from) return { blocked: kind === 'outreach' ? 'no_outreach_from' : 'no_from' };
  const h = {};
  for (const [k, v] of Object.entries(headers)) {
    if (/^(In-Reply-To|References|Auto-Submitted)$/.test(k)) h[k] = String(v).replace(/[\r\n]+/g, ' ').slice(0, 500);
  }
  if (COMMERCIAL.has(kind)) {
    if (!postalAddress) return { blocked: 'no_postal_address' };
    let url;
    try { url = safeUrl(await call(ctx, 'unsubscribeUrl', to)); } catch { url = '#'; }
    // En local el enlace es http; en producción sin https no hay baja en un clic válida.
    if (url === '#') {
      if (email.resendKey) return { blocked: 'no_unsubscribe_url' };
      url = `${baseUrl}/unsubscribe`;
    }
    h['List-Unsubscribe'] = `<${url}>`;
    h['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    // Red de seguridad: si el cuerpo no trae dirección o baja, se añaden.
    if (!text?.includes(postalAddress) || !text.includes(url)) text = `${text || ''}\n\n--\n${ctx.config.brand}, ${postalAddress}\nUnsubscribe: ${url}\n`;
    if (html && (!html.includes(esc(postalAddress)) || !html.includes(esc(url)))) {
      html += `<p style="font-size:12px;color:#666">${esc(ctx.config.brand)}, ${esc(postalAddress)}<br><a href="${esc(url)}">Unsubscribe</a></p>`;
    }
  }
  return {
    payload: {
      from, to: [to], subject: String(subject || '').replace(/[\r\n]+/g, ' ').slice(0, 250), html, text,
      ...(email.replyTo ? { reply_to: email.replyTo } : {}), headers: h,
      tags: [{ name: 'product', value: 'p5' }, { name: 'kind', value: kind }],
    },
  };
}

/**
 * Además del contrato devuelve `reason` y `final`. `final` es true solo si el correo ya salió:
 * 'duplicate' con final false significa que otro proceso lo está enviando ahora mismo.
 * `dead` avisa de que esa clave no saldrá nunca.
 */
export async function sendEmail(ctx, { key, to: rawTo, subject, html, text, kind, customerId, headers }) {
  if (!key) throw new Error('sendEmail necesita key');
  if (!KINDS.has(kind)) throw new Error('tipo de correo desconocido');
  const to = normEmail(rawTo);
  if (!isEmail(to)) return { status: 'failed', reason: 'bad_address', final: false };

  const base = { kind, toHash: sha(to), ...(customerId ? { customerId } : {}) };
  if (await suppressionBlocks(ctx, to, kind, customerId)) return park(ctx, key, base, 'suppressed', 'suppressed');
  const { payload, blocked } = await buildPayload(ctx, { to, subject, html, text, kind, headers });
  if (blocked) return park(ctx, key, base, 'blocked', blocked);
  if (!ctx.config.email.resendKey) return park(ctx, key, { ...base, payload }, 'dry_run', 'no_resend_key');

  const c = await claim(ctx, key, { ...base, payload });
  return c.claimed ? deliver(ctx, c.doc) : describe(c.doc);
}

function describe(doc) {
  if (doc.status === 'sent') return { status: 'duplicate', final: true };
  if (doc.status === 'sending') return { status: 'duplicate', final: false, reason: 'in_progress' };
  return { status: 'failed', final: false, reason: doc.error || doc.status, ...(doc.status === 'failed' ? { dead: true } : {}) };
}

/** Deja constancia de que no salió, sin tocar uno que ya salió o está saliendo. */
async function park(ctx, key, fields, status, reason) {
  const doc = await ctx.store.update('outbox', key, (cur) => {
    if (cur && (FINAL.has(cur.status) || cur.status === 'sending' || cur.uncertainSince)) return undefined;
    return { ...fields, status, error: reason, createdAt: cur?.createdAt || iso(ctx), attempts: cur?.attempts || 0, updatedAt: iso(ctx) };
  });
  if (doc.status !== status) return describe(doc);
  ctx.log('email_not_sent', { status, reason, kind: fields.kind });
  return { status: status === 'blocked' ? 'failed' : status, reason, final: false };
}

/** Reserva la clave. Solo un proceso obtiene claimed: true. */
async function claim(ctx, key, fresh) {
  let claimed = false;
  const token = newId('claim');
  const doc = await ctx.store.update('outbox', key, (cur) => {
    claimed = false;
    const at = iso(ctx);
    if (cur) {
      if (FINAL.has(cur.status)) return undefined;
      if (cur.status === 'sending' && hoursSince(ctx, cur.claimedAt) < STALE_CLAIM_HOURS) return undefined;
      if (cur.status === 'retry' && new Date(cur.nextAttemptAt) > ctx.now()) return undefined;
    }
    // Una reserva abandonada pudo llegar a Resend: a partir de ahí el cuerpo no cambia.
    const uncertainSince = cur?.uncertainSince || (cur?.status === 'sending' ? cur.claimedAt : null);
    if (uncertainSince && hoursSince(ctx, uncertainSince) > IDEMPOTENCY_HOURS) {
      return { ...cur, status: 'failed', error: 'unknown_outcome', payload: null, updatedAt: at };
    }
    const next = { ...cur, ...(fresh || {}), createdAt: cur?.createdAt || at, attempts: cur?.attempts || 0 };
    if (uncertainSince) next.payload = cur.payload;
    if (!next.payload) return undefined;
    claimed = true;
    return { ...next, status: 'sending', claimToken: token, claimedAt: at, uncertainSince, error: null, updatedAt: at };
  });
  return { claimed, doc: { ...doc, id: key } }; // update no devuelve el id
}

async function deliver(ctx, doc) {
  let uncertainSince = doc.uncertainSince;
  let { attempts } = doc;
  let out;
  for (let i = 0; i < TRIES_PER_CALL; i++) {
    attempts += 1;
    out = await post(ctx, doc);
    if (out.uncertain) uncertainSince ||= iso(ctx);
    if (out.ok || !out.retryNow || i === TRIES_PER_CALL - 1) break;
    await sleep(ctx, Math.min(out.retryAfterMs ?? 1000 * 3 ** i, 10_000));
  }
  const expired = attempts >= 24 || hoursSince(ctx, doc.createdAt) > MAX_AGE_HOURS;
  const status = out.ok ? 'sent' : out.permanent || expired ? 'failed' : 'retry';
  const waitMin = out.waitMinutes ?? Math.min(10 * 2 ** Math.floor(attempts / TRIES_PER_CALL), 720);
  await ctx.store.update('outbox', doc.id, (cur) => (cur?.claimToken !== doc.claimToken ? undefined : {
    ...cur, status, attempts, uncertainSince, error: out.ok ? null : out.error, updatedAt: iso(ctx),
    // Enviado o descartado: el contenido y la dirección ya no hacen falta.
    ...(status === 'retry' ? { nextAttemptAt: new Date(ctx.now().getTime() + waitMin * 60000).toISOString() } : { payload: null }),
    ...(out.ok ? { sentAt: iso(ctx), providerId: out.providerId || null } : {}),
  }));
  if (out.ok) {
    ctx.log('email_sent', { kind: doc.kind });
    await resolveAlert(ctx, 'email-account');
    return { status: 'sent', final: true };
  }
  ctx.log('email_failed', { kind: doc.kind, status, reason: out.error });
  if (out.account) {
    await raiseAlert(ctx, {
      id: 'email-account', kind: 'account', needsOwner: true,
      message: `Resend is refusing our mail (${out.error}). Check the account, the API key, the verified domain and the plan limit.`,
    });
  }
  return { status: 'failed', reason: out.error, final: false, ...(status === 'failed' ? { dead: true } : {}) };
}

async function post(ctx, doc) {
  let res; let body = {};
  try {
    res = await ctx.fetch(API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ctx.config.email.resendKey}`, 'Content-Type': 'application/json',
        'Idempotency-Key': `p5-${sha(doc.id)}`,
      },
      body: JSON.stringify(doc.payload), signal: AbortSignal.timeout(15_000),
    });
    body = await res.json().catch(() => ({}));
  } catch (e) { return { error: `network:${e?.name || 'error'}`, uncertain: true, retryNow: true }; }
  if (res.ok) return { ok: true, providerId: body.id };

  const name = String(body.name || `http_${res.status}`).replace(/[^\w-]/g, '').slice(0, 60);
  // Misma clave con otro cuerpo: el primero ya fue aceptado.
  if (res.status === 409 && name === 'invalid_idempotent_request') return { ok: true };
  if (res.status === 409) return { error: name, uncertain: true, retryNow: true };
  if (res.status === 429) {
    if (/quota/.test(name)) return { error: name, account: true, waitMinutes: 360 };
    const s = Number(res.headers.get('retry-after'));
    return { error: name, retryNow: true, retryAfterMs: s > 0 ? s * 1000 : undefined };
  }
  if (res.status >= 500) return { error: name, uncertain: true, retryNow: true };
  if (res.status === 401 || res.status === 403 || /api key/i.test(body.message || '')) return { error: name, account: true, waitMinutes: 60 };
  return { error: name, permanent: true };
}

/** Recupera lo que quedó a medias: reservas abandonadas, reintentos y lo guardado mientras no había clave. */
export async function flushOutbox(ctx, { hasTime = () => true } = {}) {
  const out = { sent: 0, failed: 0, dropped: 0 };
  if (!ctx.config.email.resendKey) return out;
  for (const status of ['sending', 'retry', 'dry_run']) {
    for (const doc of await listAll(ctx, 'outbox', { status })) {
      if (!hasTime()) return out;
      try {
        // La captación en frío nunca sale acumulada: saltaría su tope diario.
        if (doc.kind === 'outreach' && (status === 'dry_run' || !ctx.config.outreach.enabled)) continue;
        const why = staleReport(ctx, doc) ? 'old_week' : status === 'sending' || doc.uncertainSince ? null : await noLongerWanted(ctx, doc);
        if (why) {
          await ctx.store.update('outbox', doc.id, (cur) => (cur?.status === status ? { ...cur, status: 'failed', error: why, payload: null } : undefined));
          out.dropped += 1;
          continue;
        }
        // Lo guardado sin clave puede no tener remitente.
        const from = doc.kind === 'outreach' ? ctx.config.outreach.from : ctx.config.email.from;
        if (!doc.payload?.from && !from) continue;
        const c = await claim(ctx, doc.id, doc.payload && !doc.payload.from ? { payload: { ...doc.payload, from } } : null);
        if (!c.claimed) continue;
        out[(await deliver(ctx, c.doc)).status === 'sent' ? 'sent' : 'failed'] += 1;
      } catch (e) {
        out.failed += 1;
        ctx.log('outbox_error', { error: safeError(e) });
      }
    }
  }
  return out;
}

/** Un informe atrasado de otra semana no sale: ese día ya toca el nuevo. */
const staleReport = (ctx, doc) => doc.id.startsWith('report:') && !doc.id.endsWith(`:${weekKey(ctx.now())}`);

async function noLongerWanted(ctx, doc) {
  if (hoursSince(ctx, doc.createdAt) > MAX_AGE_HOURS) return 'too_old';
  const to = doc.payload?.to?.[0];
  if (!to || (await suppressionBlocks(ctx, to, doc.kind, doc.customerId))) return 'suppressed';
  if (doc.kind === 'report' && doc.customerId && !doc.id.startsWith('winback:')) {
    const c = await ctx.store.get('customers', doc.customerId);
    if (!c || c.status === 'cancelled') return 'cancelled';
  }
  return null;
}
