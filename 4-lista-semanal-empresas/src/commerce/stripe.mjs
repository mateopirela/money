// Cliente mínimo de la API REST de Stripe, sin SDK.
import { createHmac, timingSafeEqual } from 'node:crypto';

// Comprobada en docs.stripe.com el 2026-12-28. En la familia "endive":
// - la suscripción de una factura está en invoice.parent.subscription_details.subscription;
// - la factura no trae payment_intent: los cobros se leen en /v1/invoice_payments;
// - Checkout ya no acepta payment_method_types, sino allowed_payment_method_types.
export const STRIPE_VERSION = '2026-12-16.endive';
const BASE = 'https://api.stripe.com/v1/';
const TRIES = 3, TIMEOUT_MS = 10000;

export const sleep = (ctx, ms) => (ctx.sleep ? ctx.sleep(ms) : new Promise((r) => setTimeout(r, ms)));

// El mensaje solo lleva estado y código: los textos de Stripe pueden incluir datos del cliente.
export class StripeError extends Error {
  constructor(status, code) { super(`stripe ${status} ${code}`); this.status = status; this.code = code; }
}

export function formEncode(params) {
  const out = [];
  const add = (k, v) => {
    if (v === undefined || v === null) return;
    if (typeof v === 'object') for (const [i, x] of Object.entries(v)) add(`${k}[${i}]`, x);
    else out.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  };
  for (const [k, v] of Object.entries(params)) add(k, v);
  return out.join('&');
}

async function request(ctx, method, path, params, key) {
  const qs = params ? formEncode(params) : '';
  const headers = { authorization: `Bearer ${ctx.env.STRIPE_SECRET_KEY}`, 'stripe-version': STRIPE_VERSION };
  if (method === 'POST') { headers['content-type'] = 'application/x-www-form-urlencoded'; headers['idempotency-key'] = key; }
  const url = BASE + path + (method !== 'POST' && qs ? `?${qs}` : '');
  for (let i = 1; ; i++) {
    let r, body, err;
    try {
      r = await ctx.fetch(url, { method, headers, ...(method === 'POST' ? { body: qs } : {}), signal: AbortSignal.timeout(TIMEOUT_MS) });
      body = await r.json();
      if (r.ok) return body;
      err = new StripeError(r.status, body?.error?.code ?? body?.error?.type ?? 'unknown');
    } catch { err = new StripeError(r?.status ?? 0, 'no_response'); }
    const hint = r?.headers?.get?.('stripe-should-retry');
    const retry = hint === 'true' || (hint !== 'false' && (err.code === 'no_response' || [409, 429].includes(err.status) || err.status >= 500));
    if (!retry || i >= TRIES) throw err;
    await sleep(ctx, 400 * 2 ** (i - 1));
  }
}

export const stripeGet = (ctx, path, params) => request(ctx, 'GET', path, params);
export const stripeDelete = (ctx, path) => request(ctx, 'DELETE', path);
export function stripePost(ctx, path, params, key) {
  if (!key) throw new Error('Falta la clave de idempotencia');
  return request(ctx, 'POST', path, params, key);
}

export function verifySignature(secret, rawBody, header, nowMs, toleranceSec = 300) {
  if (!secret) return false;
  let t = null; const sigs = [];
  for (const part of String(header ?? '').split(',')) {
    const i = part.indexOf('='), k = part.slice(0, i).trim(), v = part.slice(i + 1).trim();
    if (k === 't') t = v; else if (k === 'v1') sigs.push(v);
  }
  if (!t || !/^\d+$/.test(t)) return false;
  const want = createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest();
  // Puede haber varias firmas v1 mientras se cambia el secreto.
  const ok = sigs.some((s) => { const got = /^[0-9a-f]{64}$/i.test(s) ? Buffer.from(s, 'hex') : null; return got && timingSafeEqual(want, got); });
  return ok && Math.abs(nowMs / 1000 - Number(t)) <= toleranceSec;
}
