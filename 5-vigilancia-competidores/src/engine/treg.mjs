// Única puerta a treg: reserva presupuesto antes de llamar, etiqueta al cliente, pone tope de coste
// y liquida al coste real. Los cuerpos de error de treg (llevan saldo y enlaces de recarga) no salen de aquí.
import { newId, sha, weekKey } from '../core/util.mjs';

const MESSAGES = {
  budget: 'treg: presupuesto agotado', balance: 'treg: saldo o clave insuficiente', provider: 'treg: el proveedor falló',
  request: 'treg: petición rechazada', empty: 'treg: sin resultados', timeout: 'treg: sin respuesta a tiempo',
  free_quota: 'treg: cupo gratuito agotado',
};

export class TregError extends Error {
  /** `data` solo existe en 'empty': la respuesta válida del proveedor, para leer sus avisos. */
  constructor(code, { retryable = false, status = 0, reason = '', callId = null, costUsd = 0, data = null } = {}) {
    super(`${MESSAGES[code] || code}${reason ? ` (${reason})` : ''}`);
    this.name = 'TregError';
    Object.assign(this, { code, retryable, status, reason, callId, costUsd });
    Object.defineProperty(this, 'data', { value: data, enumerable: false });
  }
}

const TIMEOUT_MS = 45_000;
const MAX_WAIT_S = 15;
const HOLD_TTL_MS = 15 * 60_000;
/** Lo que no es de un cliente que paga (herramienta gratis, nichos, contacto) no puede pasar de la mitad del día. */
export const SHARED_DAILY_FRACTION = 0.5;

const toMicro = (usd) => Math.round(usd * 1e6);
const sleep = (ctx, ms) => (ctx.sleep ? ctx.sleep(ms) : new Promise((r) => { setTimeout(r, ms); }));

// ---------- presupuesto ----------
// Documento `tregBudget/{clave}`: { spent, shared, holds: { id: { micro, shared, at } } }, en micro-USD.
// En un mismo proceso se serializa con una cola; entre procesos protege el control de versión del almacén.
const queues = new WeakMap();
function serial(store, fn) {
  const prev = queues.get(store) || Promise.resolve();
  const next = prev.then(fn, fn);
  queues.set(store, next.catch(() => {}));
  return next;
}
async function updateBudget(ctx, key, fn) {
  return serial(ctx.store, async () => {
    for (let i = 0; ; i++) {
      try { return await ctx.store.update('tregBudget', key, fn); } catch (e) {
        if (i >= 4) throw e;
        await sleep(ctx, 50 * 2 ** i);
      }
    }
  });
}
const sum = (o, f) => Object.values(o).reduce((a, h) => a + f(h), 0);

async function reserve(ctx, key, holdId, micro, cap, { shared = false, sharedCap = Infinity } = {}) {
  const at = ctx.now().getTime();
  let ok = false;
  await updateBudget(ctx, key, (doc) => {
    ok = false;
    const d = { spent: 0, shared: 0, holds: {}, ...doc };
    // Una reserva vieja es de un proceso que murió: se da por gastada, nunca por libre.
    for (const [id, h] of Object.entries(d.holds)) {
      if (at - h.at > HOLD_TTL_MS) { d.spent += h.micro; if (h.shared) d.shared += h.micro; delete d.holds[id]; }
    }
    if (d.spent + sum(d.holds, (h) => h.micro) + micro > cap) return null;
    if (shared && d.shared + sum(d.holds, (h) => (h.shared ? h.micro : 0)) + micro > sharedCap) return null;
    d.holds[holdId] = { micro, shared, at };
    ok = true;
    return d;
  });
  return ok;
}
async function settle(ctx, key, holdId, micro) {
  await updateBudget(ctx, key, (d) => {
    const h = d?.holds?.[holdId];
    if (!h) return null; // ya se dio por gastada al caducar
    delete d.holds[holdId];
    d.spent += micro;
    if (h.shared) d.shared += micro;
    return d;
  });
}

// ---------- llamada ----------
const num = (v) => (v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

function classify(status, h) {
  const own = h.get('x-treg-error') === '1';
  const reason = own ? String(h.get('x-treg-error-code') || '').replace(/[^a-z0-9_]/gi, '').slice(0, 60) : '';
  const base = { status, reason };
  if (!own) {
    if (status === 424 || status === 429 || status >= 500) return ['provider', { ...base, retryable: true }];
    return ['request', base];
  }
  if (/free/.test(reason) && status === 429) return ['free_quota', base];
  if (reason === 'route_max_cost') return ['request', base];
  if (status === 402 || reason === 'funds_required' || reason === 'own_key_required') return ['balance', base];
  if (/(spend|daily|budget|call)_?cap_reached|tag_.*(reached|blocked)/.test(reason)) return ['budget', base];
  if (status === 409 || status === 429 || status >= 500) return ['provider', { ...base, retryable: true }];
  if (status === 410) return ['provider', base];
  return ['request', base];
}

/** El cuerpo solo se mira para saber el nombre del rechazo; nunca se guarda ni se propaga. */
async function refusalCode(res) {
  try { const b = JSON.parse(await res.text()); return String(b.error?.code || b.error || b.code || b.detail?.error || ''); } catch { return ''; }
}

export async function tregCall(ctx, endpointId, body, { customerId, idempotencyKey, maxCostUsd } = {}) {
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(customerId || '')) throw new Error('tregCall necesita customerId');
  if (!idempotencyKey) throw new Error('tregCall necesita idempotencyKey');
  if (!/^[a-z0-9][a-z0-9.-]+$/i.test(endpointId)) throw new Error('endpoint no válido (las rutas :free no se usan)');
  const cfg = ctx.config.treg;
  const maxUsd = Math.min(maxCostUsd ?? cfg.maxCostPerCall, cfg.maxCostPerCall);
  const maxMicro = toMicro(maxUsd);
  const holdId = newId('hold');
  const paying = customerId.startsWith('cus_');
  const now = ctx.now();
  const dayKey = `day:${now.toISOString().slice(0, 10)}`;
  const weekDoc = paying ? `${customerId}:${weekKey(now)}` : null;
  const dayCap = toMicro(cfg.dailyBudgetUsd);

  if (!(await reserve(ctx, dayKey, holdId, maxMicro, dayCap, { shared: !paying, sharedCap: dayCap * SHARED_DAILY_FRACTION }))) {
    ctx.log('treg_budget_refused', { scope: 'day', endpointId, customerId });
    throw new TregError('budget', { reason: 'day' });
  }
  let weekHeld = false;
  let result;
  try {
    if (weekDoc) {
      weekHeld = await reserve(ctx, weekDoc, holdId, maxMicro, toMicro(cfg.perCustomerWeeklyUsd));
      if (!weekHeld) {
        ctx.log('treg_budget_refused', { scope: 'customer', endpointId, customerId });
        throw new TregError('budget', { reason: 'customer' });
      }
    }
    result = await send(ctx, endpointId, body, { customerId, idempotencyKey, maxUsd, maxMicro });
  } catch (e) {
    result = { micro: 0, error: e };
  }
  const { micro, error } = result;
  await settle(ctx, dayKey, holdId, micro);
  if (weekHeld) await settle(ctx, weekDoc, holdId, micro);
  if (result.sent) {
    const callId = result.callId || newId('call');
    await ctx.store.put('tregCalls', callId, {
      callId, endpointId, customerId, costMicro: micro, at: now.toISOString(), status: result.status,
      outcome: error ? error.code || 'error' : 'ok', key: sha(idempotencyKey).slice(0, 16), replay: !!result.replay,
    }).catch(() => ctx.log('treg_call_not_recorded', { callId }));
    ctx.log('treg_call', { endpointId, customerId, status: result.status, costUsd: micro / 1e6, outcome: error ? error.code : 'ok' });
  }
  if (error) throw error;
  return { data: result.data, callId: result.callId, costUsd: micro / 1e6 };
}

async function send(ctx, endpointId, body, { customerId, idempotencyKey, maxUsd, maxMicro }) {
  const { baseUrl, token } = ctx.config.treg;
  const headers = {
    'Content-Type': 'application/json',
    'X-Treg-Meta': `customer=${customerId}`,
    'X-Treg-Route-Max-Cost': String(maxUsd),
    'Idempotency-Key': idempotencyKey,
    'Cache-Control': 'no-cache', // vigilamos cambios: una respuesta de archivo diría "sin cambios" en falso
    ...(token ? { 'X-Treg-Token': token } : {}),
  };
  let drops = 0;
  let waits = 0;
  for (;;) {
    let res;
    let text;
    try {
      res = await ctx.fetch(`${baseUrl}/call/${endpointId}`, {
        method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error',
      });
      if (res.ok) text = await res.text();
    } catch {
      // Pudo cobrarse. Se repite una vez con la MISMA clave, que devuelve lo ya pagado.
      if (drops++ < 1) continue;
      return { sent: true, status: 0, micro: maxMicro, error: new TregError('timeout', { retryable: true, costUsd: maxUsd }) };
    }
    const h = res.headers;
    const status = res.status;
    const callId = h.get('x-treg-call-id');
    const replay = h.get('x-treg-idempotent-replay') === 'true';
    const cost = num(h.get('x-treg-cost-micro'));

    if (status === 202) { // sigue en marcha y puede cobrar: ni repetir ni cambiar de proveedor
      const micro = cost ?? maxMicro;
      return { sent: true, status, callId, micro, error: new TregError('timeout', { status, reason: 'pending', callId, costUsd: micro / 1e6 }) };
    }
    const empty = h.get('x-treg-result-state') === 'empty';
    if (res.ok) {
      const micro = replay ? 0 : cost ?? maxMicro;
      const done = { sent: true, status, callId, micro, replay };
      let data;
      try { data = JSON.parse(text); } catch { return { ...done, error: new TregError('provider', { status, reason: 'bad_json', callId, costUsd: micro / 1e6 }) }; }
      if (empty) return { ...done, error: new TregError('empty', { status, callId, costUsd: micro / 1e6, data }) };
      return { ...done, data };
    }

    let codeHeaders = h;
    if (h.get('x-treg-error') === '1' && !h.get('x-treg-error-code')) {
      codeHeaders = new Headers(h);
      codeHeaders.set('x-treg-error-code', (await refusalCode(res)).replace(/[^a-z0-9_]/gi, '').slice(0, 60));
    }
    const [code, info] = empty ? ['empty', { status }] : classify(status, codeHeaders);
    const wait = num(h.get('retry-after'));
    // Solo esperas cortas y solo de rechazos de treg que lo piden (429, 503, 409): no cobran.
    if (h.get('x-treg-error') === '1' && info.retryable && wait !== null && wait <= MAX_WAIT_S && waits++ < 3) {
      await sleep(ctx, Math.max(wait, 1) * 1000);
      continue;
    }
    // Un 424 pudo cobrarse aunque no diga cuánto; el resto de errores sin cabecera no se cobra.
    const micro = cost ?? (status === 424 ? maxMicro : 0);
    return { sent: true, status, callId, micro, error: new TregError(code, { ...info, callId, costUsd: micro / 1e6 }) };
  }
}

const orgIds = new WeakMap();
/** Saldo del equipo activo en USD. Lanza TregError si no se puede leer. */
export async function tregBalanceUsd(ctx) {
  const { baseUrl, token } = ctx.config.treg;
  const get = async (path) => {
    let res;
    try {
      res = await ctx.fetch(`${baseUrl}${path}`, { headers: token ? { 'X-Treg-Token': token } : {}, signal: AbortSignal.timeout(15_000) });
      if (res.ok) return await res.json();
    } catch { throw new TregError('timeout', { retryable: true }); }
    throw new TregError(res.status >= 500 ? 'provider' : 'request', { status: res.status, retryable: res.status >= 500 });
  };
  if (!orgIds.has(ctx.config)) {
    const orgs = await get('/orgs');
    const org = Array.isArray(orgs) ? orgs.find((o) => o.active) || orgs[0] : null;
    if (!org) throw new TregError('request', { reason: 'no_org' });
    orgIds.set(ctx.config, org.org_id);
  }
  const b = await get(`/orgs/${encodeURIComponent(orgIds.get(ctx.config))}/balance`);
  const usd = num(b?.balance_usd) ?? (num(b?.balance_micro) === null ? null : b.balance_micro / 1e6);
  if (usd === null) throw new TregError('provider', { reason: 'bad_json' });
  return usd;
}
