// El único punto del proyecto que llama a treg. Cada llamada sale con tope de precio y clave de idempotencia,
// y la suma de la ejecución nunca pasa de maxUsd ni de maxCalls.
import { newId, sha } from '../core/util.mjs';

const BASE = 'https://treg.to/call/';

export function openTreg(ctx, { maxUsd = 0, maxCalls = 15, perCallUsd = 0.01 } = {}) {
  const run = newId();
  const usage = { calls: 0, free: 0, paid: 0, usd: 0, callIds: [], stopped: null };
  let queue = Promise.resolve();

  async function http(id, body, capUsd, free) {
    usage.calls++; free ? usage.free++ : usage.paid++;
    const headers = {
      'content-type': 'application/json',
      'x-treg-route-max-cost': String(capUsd),
      'idempotency-key': sha(`${run}|${id}|${JSON.stringify(body)}`),
    };
    // La ruta :free rechaza las etiquetas (400 sponsored_unsupported), así que solo van en las de pago.
    if (!free) headers['x-treg-meta'] = 'customer=internal';
    if (ctx.env.TREG_TOKEN) headers['x-treg-token'] = ctx.env.TREG_TOKEN;
    let r;
    try {
      r = await ctx.fetch(BASE + id, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    } catch {
      usage.usd += capUsd; // no sabemos si se cobró: contamos el tope
      return { ok: false, status: 0 };
    }
    const micro = Number(r.headers.get('x-treg-cost-micro') ?? NaN);
    // Sin cabecera de coste en una respuesta buena de pago contamos el tope.
    usage.usd += Number.isFinite(micro) ? micro / 1e6 : (r.ok ? capUsd : 0);
    const callId = r.headers.get('x-treg-call-id');
    if (callId) usage.callIds.push(callId);
    if (r.status === 402) usage.stopped = 'sin saldo (402)';
    if (r.status === 401 || r.status === 403) usage.stopped = `sin permiso (${r.status})`;
    let data = null;
    try { data = await r.json(); } catch { /* cuerpo vacío o cortado */ }
    if (r.status === 202) return { ok: false, pending: true, status: 202 };
    return { ok: r.ok && data !== null, status: r.status, data };
  }

  async function one(id, body) {
    if (usage.stopped) return { ok: false, stopped: usage.stopped };
    if (usage.calls >= maxCalls) return { ok: false, stopped: (usage.stopped = 'tope de llamadas') };
    const free = await http(`${id}:free`, body, 0, true);
    // 400 y 422 son un fallo nuestro: repetirlo pagando daría lo mismo.
    if (free.ok || free.pending || usage.stopped || [400, 422].includes(free.status)) return free;
    if (usage.calls >= maxCalls || usage.usd + perCallUsd > maxUsd + 1e-9) return { ...free, reason: 'gratis no disponible y sin presupuesto' };
    return http(id, body, perCallUsd, false);
  }

  return {
    usage,
    // De una en una: las llamadas gratis no admiten paralelo y así el presupuesto no tiene carreras.
    call(id, body) { const p = queue.then(() => one(id, body)); queue = p.catch(() => {}); return p; },
  };
}
