import { createHash } from 'node:crypto';
import { config } from './config.mjs';
import { db, now, newId } from './db.mjs';

export class TregError extends Error {
  constructor(code, status, detail = '') { super(`treg ${code} (${status}) ${detail}`.trim()); this.code = code; this.status = status; this.permanent = status >= 400 && status < 500 && ![402, 408, 424, 429].includes(status); }
}
const spentToday = (customerId) => {
  const day = now().slice(0, 10);
  const q = customerId
    ? db().prepare('SELECT COALESCE(SUM(cost_micro),0) c FROM treg_calls WHERE created_at>=? AND customer_id=?').get(day, customerId)
    : db().prepare('SELECT COALESCE(SUM(cost_micro),0) c FROM treg_calls WHERE created_at>=?').get(day);
  return q.c / 1e6;
};
export const tregSpentToday = spentToday;

/**
 * ÚNICO punto de llamada a treg. Etiqueta al cliente, pone topes, idempotencia y apunta el gasto.
 * preferFree prueba antes la ruta `:free`; si está agotada pasa a la de pago dentro del tope.
 * Devuelve {data, costUsd, callId, empty}.
 */
export async function treg(endpoint, body, { customerId, maxCostUsd, idempotencyKey, preferFree = true, timeoutMs = 60_000 } = {}) {
  if (!customerId || !/^[\w.\-:]{1,128}$/.test(customerId)) throw new Error('treg: customerId obligatorio y sin email');
  const c = config().treg;
  const cap = Math.min(maxCostUsd ?? c.maxCostPerCall, c.maxCostPerCall);
  const key = idempotencyKey || createHash('sha256').update(JSON.stringify([endpoint, body, customerId, now().slice(0, 10)])).digest('hex');
  let last;
  for (const free of preferFree ? [true, false] : [false]) {
    if (!free) {
      if (spentToday() + cap > c.dailyCapUsd) throw new TregError('local_daily_cap', 429);
      if (spentToday(customerId) + cap > c.customerDailyCapUsd) throw new TregError('local_customer_cap', 429);
    }
    const id = free ? `${endpoint}:free` : endpoint;
    const headers = {
      'content-type': 'application/json', 'x-treg-meta': `customer=${customerId}, product=ads`,
      'x-treg-route-max-cost': String(cap), 'idempotency-key': `${key}${free ? '-f' : ''}`,
    };
    if (c.token) headers['x-treg-token'] = c.token;
    const res = await fetch(`https://treg.to/call/${id}`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    const costMicro = Number(res.headers.get('x-treg-cost-micro') || 0);
    const callId = res.headers.get('x-treg-call-id');
    db().prepare('INSERT INTO treg_calls VALUES(?,?,?,?,?,?,?)').run(newId('tc'), callId, id, customerId, costMicro, res.status, now());
    let data; try { data = JSON.parse(text); } catch { data = null; }
    if (res.ok && res.status !== 202 && data) {
      return { data, costUsd: costMicro / 1e6, callId, empty: res.headers.get('x-treg-result-state') === 'empty' };
    }
    last = new TregError(res.headers.get('x-treg-error-code') || data?.error || `http_${res.status}`, res.status);
    if (!free || res.status === 451) throw last;
  }
  throw last;
}
