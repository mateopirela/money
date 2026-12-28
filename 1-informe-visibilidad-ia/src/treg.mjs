// La ÚNICA puerta a treg. Aplica sus recomendaciones: etiqueta de cliente puesta por el código, tope por
// llamada, clave de idempotencia, respuestas frescas cuando importan, registro de coste y presupuesto total.
import { randomUUID } from 'node:crypto';
import { insert, update, get } from './db.mjs';

export class TregError extends Error {
  constructor(message, { status, code, retryable = false } = {}) {
    super(message);
    this.name = 'TregError';
    Object.assign(this, { status, code, retryable });
  }
}

export function createTreg({ db, config, now, fetch: doFetch = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const { baseUrl, token, totalBudget, perPaidOrder = 0, customerDailyBudget, checkBudget = 0 } = config.treg;
  const auth = token ? { 'X-Treg-Token': token } : {};

  // Lo reservado cuenta como gastado hasta conocer el coste real, así las llamadas en paralelo no se pasan.
  const spentMicro = (where = '1=1', ...args) =>
    Number(get(db, `SELECT COALESCE(SUM(COALESCE(cost_micro, reserved_micro)),0) AS s FROM ledger WHERE ${where}`, ...args).s);

  const orders = (where = '1=1', ...args) => Number(get(db, `SELECT COUNT(*) AS n FROM orders WHERE ${where}`, ...args).n);

  // Dos bolsas. Quien no paga ('house', 'check') comparte totalBudget. Los clientes ('cust_N') tienen el margen de cada
  // pedido cobrado alguna vez, aunque luego se devolviera, y lo que quede sin usar de la otra.
  const PAYING = "customer LIKE 'cust\\_%' ESCAPE '\\'";
  const baseLeft = () => totalBudget * 1e6 - spentMicro(`NOT ${PAYING}`);
  const paidLeft = () => perPaidOrder * 1e6 * orders() + Math.max(0, baseLeft()) - spentMicro(PAYING);

  function reserve({ endpoint, customer, feature, maxCostUsd, key }) {
    const reserved = Math.ceil(maxCostUsd * 1e6);
    const paying = customer.startsWith('cust_');
    if (reserved > (paying ? paidLeft() : baseLeft())) {
      throw new TregError('Presupuesto total de treg agotado', { code: 'total_budget' });
    }
    const day = now().toISOString().slice(0, 10);
    if (customer === 'check' && spentMicro("customer='check' AND created_at>=?", day.slice(0, 7)) + reserved > checkBudget * 1e6) {
      throw new TregError('Tope mensual de comprobaciones gratis agotado', { code: 'customer_budget' });
    }
    // Quien hace varios pedidos seguidos tiene el tope diario de cada uno.
    const recent = paying ? orders('customer_id=? AND created_at>=?', Number(customer.slice(5)) || 0, new Date(now() - 2 * 864e5).toISOString()) : 0;
    if (spentMicro('customer=? AND created_at>=?', customer, day) + reserved > customerDailyBudget * Math.max(1, recent) * 1e6) {
      throw new TregError(`Tope diario de treg agotado para ${customer}`, { code: 'customer_budget' });
    }
    return insert(db, 'ledger', { customer, feature, endpoint, idempotency_key: key, reserved_micro: reserved, status: 'reserved', created_at: now().toISOString() });
  }

  /**
   * call('treg.web.extract', { body: {url}, customer: 'house', feature: 'contact', maxCostUsd: 0.01 })
   * customer: identificador interno ('house', 'cust_12'), nunca un email. fresh: evita respuestas guardadas.
   * Devuelve { data, callId, costMicro, servedBy }.
   */
  async function call(endpoint, { body, query, customer, feature = 'general', maxCostUsd, fresh = false, idempotencyKey, timeoutMs = 120_000, retries = 2 } = {}) {
    if (!(maxCostUsd > 0)) throw new TypeError('maxCostUsd es obligatorio');
    if (!/^[\w.:-]{1,128}$/.test(customer || '')) throw new TypeError('customer debe ser un identificador interno, no un email');
    const key = idempotencyKey || randomUUID();
    const ledgerId = reserve({ endpoint, customer, feature, maxCostUsd, key });
    const url = new URL(`/call/${endpoint}`, baseUrl);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const headers = {
      ...auth, 'Idempotency-Key': key, 'X-Treg-Route-Max-Cost': String(maxCostUsd),
      'X-Treg-Meta': `customer=${customer}, feature=${feature}`,
      ...(fresh ? { 'Cache-Control': 'no-cache' } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    };

    let unsure = false; // algún intento quedó sin respuesta y pudo cobrarse
    for (let attempt = 0; ; attempt++) {
      let res, text;
      try {
        res = await doFetch(url, { method: body ? 'POST' : 'GET', headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs) });
        text = await res.text();
      } catch (err) {
        // Pudo cobrarse: se repite con la MISMA clave, y si no hay respuesta la reserva queda contada como gasto.
        unsure = true;
        if (attempt < retries) { await sleep(2000 * 2 ** attempt); continue; }
        update(db, 'ledger', ledgerId, { status: 'unknown' });
        throw new TregError(`Sin respuesta de treg: ${err.message}`, { code: 'network', retryable: true });
      }
      const callId = res.headers.get('x-treg-call-id');
      const headerCost = res.headers.get('x-treg-cost-micro');
      const original = res.headers.get('x-treg-original-cost-micro');
      let data;
      try { data = JSON.parse(text); } catch { data = text; }

      if (res.status === 202) {
        update(db, 'ledger', ledgerId, { status: 'pending', call_id: callId });
        throw new TregError('treg sigue trabajando en la llamada; no se repite', { status: 202, code: 'pending' });
      }
      if (res.ok) {
        // Sin cabecera de coste no se sabe cuánto fue: cuenta la reserva entera.
        const known = original ?? headerCost;
        const costMicro = known && Number.isFinite(Number(known)) ? Number(known) : null;
        update(db, 'ledger', ledgerId, { status: 'ok', call_id: callId, cost_micro: costMicro });
        return { data, callId, costMicro: costMicro ?? Math.ceil(maxCostUsd * 1e6), servedBy: res.headers.get('x-treg-served-by') || data?._treg?.served_by || null };
      }
      const detail = typeof data === 'string' ? data.slice(0, 200) : data?.message || data?.detail || data?.error?.message || '';
      const code = data?.error?.code || data?.error || data?.code || `http_${res.status}`;
      const retryable = res.status === 429 || res.status >= 500;
      if (retryable && attempt < retries) {
        await sleep(Math.min(Number(data?.retry_after_s || 0) * 1000 || 2000 * 2 ** attempt, 30_000));
        continue;
      }
      update(db, 'ledger', ledgerId, { status: 'error', call_id: callId, cost_micro: unsure ? null : Number(headerCost) || 0 });
      throw new TregError(`treg ${endpoint}: ${res.status} ${typeof code === 'string' ? code : JSON.stringify(code)} ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`.trim(), { status: res.status, code, retryable });
    }
  }

  async function balanceUsd() {
    const res = await doFetch(new URL('/home', baseUrl), { headers: auth, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new TregError(`treg /home: ${res.status}`, { status: res.status });
    return Number((await res.json()).balance_micro) / 1e6;
  }

  return { call, balanceUsd, spentUsd: () => spentMicro() / 1e6, /** Lo que queda para captación y comprobaciones. */ remainingUsd: () => baseLeft() / 1e6 };
}
