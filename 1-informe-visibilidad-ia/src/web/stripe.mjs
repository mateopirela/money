// Cliente REST mínimo de Stripe. Versión fijada: comprobada en docs.stripe.com/api/versioning el 28-12-2026.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const STRIPE_VERSION = '2026-12-16.endive';
export const WEBHOOK_EVENTS = [
  'checkout.session.completed', 'checkout.session.async_payment_succeeded', 'invoice.paid', 'invoice.payment_failed',
  'customer.subscription.updated', 'customer.subscription.deleted', 'charge.refunded', 'charge.dispute.created',
];

export class StripeError extends Error {
  constructor(message, { status, code, type, retryable = false } = {}) {
    super(message);
    this.name = 'StripeError';
    Object.assign(this, { status, code, type, retryable });
  }
}

/** {a:{b:[{c:1}]}} → a[b][0][c]=1. Lo indefinido no se envía; '' sí, porque en Stripe borra el campo. */
export function encodeForm(params, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') encodeForm(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

export function signPayload(rawBody, secret, timestamp) {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
}

export function verifySignature(rawBody, header, secret, { nowMs = Date.now(), toleranceSec = 300 } = {}) {
  if (!secret) throw new StripeError('Falta el secreto del webhook', { status: 400, code: 'no_secret' });
  const parts = String(header || '').split(',').map((p) => { const i = p.indexOf('='); return [p.slice(0, i).trim(), p.slice(i + 1).trim()]; });
  const t = parts.find(([k]) => k === 't')?.[1];
  const bad = () => new StripeError('Firma de webhook no válida', { status: 400, code: 'bad_signature' });
  if (!/^\d{1,12}$/.test(t || '')) throw bad();
  const expected = Buffer.from(signPayload(rawBody, secret, t), 'hex');
  let ok = false;
  for (const [k, v] of parts) {
    if (k !== 'v1' || !/^[0-9a-f]{64}$/.test(v)) continue;
    if (timingSafeEqual(Buffer.from(v, 'hex'), expected)) ok = true;
  }
  if (!ok || Math.abs(nowMs / 1000 - Number(t)) > toleranceSec) throw bad();
  return JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody);
}

export function createStripe(config, doFetch = fetch, { now = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), retries = 2, timeoutMs = 20_000 } = {}) {
  const { secretKey, webhookSecret, baseUrl } = config.stripe;

  async function request(method, path, params = {}, { idempotencyKey } = {}) {
    if (!secretKey) throw new StripeError('Stripe no está configurado', { code: 'not_configured' });
    const url = new URL(path, baseUrl);
    const form = encodeForm(params);
    const isGet = method === 'GET';
    if (isGet) for (const [k, v] of form) url.searchParams.append(k, v);
    const headers = { Authorization: `Bearer ${secretKey}`, 'Stripe-Version': STRIPE_VERSION };
    if (!isGet) headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    // Un POST sin clave no se repite: podría cobrar o devolver dos veces.
    const canRetry = method !== 'POST' || Boolean(idempotencyKey);

    for (let attempt = 0; ; attempt++) {
      let res, data;
      try {
        res = await doFetch(url, { method, headers, body: isGet ? undefined : form.toString(), signal: AbortSignal.timeout(timeoutMs) });
        data = JSON.parse(await res.text());
      } catch (err) {
        if (canRetry && attempt < retries) { await sleep(500 * 2 ** attempt); continue; }
        throw new StripeError(`Sin respuesta válida de Stripe: ${err.message}`, { status: res?.status, code: 'network', retryable: true });
      }
      if (res.ok) return data;
      const e = data?.error || {};
      const retryable = res.status === 429 || res.status === 409 || res.status >= 500;
      if (retryable && canRetry && attempt < retries) { await sleep(500 * 2 ** attempt); continue; }
      // El mensaje de Stripe puede repetir datos del cliente: solo se guardan código y tipo.
      throw new StripeError(`Stripe ${method} ${path.split('?')[0]}: ${res.status} ${e.code || e.type || ''}`.trim(), { status: res.status, code: e.code, type: e.type, retryable });
    }
  }

  return { request, verifyWebhook: (raw, header) => verifySignature(raw, header, webhookSecret, { nowMs: now().getTime() }) };
}
