import test from 'node:test';
import assert from 'node:assert/strict';
import { tregCall, tregBalanceUsd, TregError } from '../../src/engine/treg.mjs';
import { json, testCtx } from './helpers.mjs';

const EP = 'crawl4ai.shopify.store.products';
const opts = (o = {}) => ({ customerId: 'cus_1', idempotencyKey: 'k', maxCostUsd: 0.002, ...o });
const day = (ctx) => ctx.store.get('tregBudget', 'day:2026-12-28');
const code = (c, extra = {}) => (e) => e instanceof TregError && e.code === c && Object.entries(extra).every(([k, v]) => e[k] === v);

test('etiqueta, tope, clave y liquidación al coste real', async () => {
  let h;
  const ctx = await testCtx({ env: { TREG_TOKEN: 'tok' }, fetch: async (u, i) => { h = i.headers; return json({ ok: 1 }, { 'x-treg-cost-micro': '790', 'x-treg-call-id': 'abc' }); } });
  const r = await tregCall(ctx, EP, {}, opts());
  assert.deepEqual(r, { data: { ok: 1 }, callId: 'abc', costUsd: 0.00079 });
  assert.equal(h['X-Treg-Meta'], 'customer=cus_1');
  assert.equal(h['X-Treg-Route-Max-Cost'], '0.002');
  assert.equal(h['Idempotency-Key'], 'k');
  assert.equal(h['X-Treg-Token'], 'tok');
  const d = await day(ctx);
  assert.equal(d.spent, 790); assert.deepEqual(d.holds, {});
  assert.equal((await ctx.store.get('tregCalls', 'abc')).costMicro, 790);
});

test('50 llamadas a la vez no rebasan el presupuesto diario ni el del cliente', async () => {
  let n = 0;
  const fetch = async () => { n++; await new Promise((r) => { setTimeout(r, 2); }); return json({}, { 'x-treg-cost-micro': '2000' }); };
  const all = (ctx, f) => Promise.allSettled(Array.from({ length: 50 }, (_, i) => tregCall(ctx, EP, {}, opts({ idempotencyKey: `k${i}`, customerId: f(i) }))));
  let ctx = await testCtx({ fetch, env: { TREG_DAILY_BUDGET_USD: '0.02' } });
  let r = await all(ctx, (i) => `cus_${i}`);
  assert.equal(n, 10);
  assert.ok(r.filter((x) => x.status === 'rejected').every((x) => x.reason.code === 'budget'));
  n = 0; ctx = await testCtx({ fetch, env: { TREG_CUSTOMER_WEEKLY_USD: '0.006' } });
  await all(ctx, () => 'cus_a');
  assert.equal(n, 3);
  assert.equal((await day(ctx)).spent, 6000); // lo rechazado al cliente devuelve su reserva del día
});

test('lo gratuito no se come el presupuesto de quien paga', async () => {
  const ctx = await testCtx({ fetch: async () => json({}, { 'x-treg-cost-micro': '2000' }), env: { TREG_DAILY_BUDGET_USD: '0.008' } });
  await tregCall(ctx, EP, {}, opts({ customerId: 'niche' })); await tregCall(ctx, EP, {}, opts({ customerId: 'free-tool' }));
  await assert.rejects(tregCall(ctx, EP, {}, opts({ customerId: 'outreach' })), code('budget'));
  await tregCall(ctx, EP, {}, opts());
});

test('corte de red: repite una sola vez, con la misma clave, y si no se sabe se da por cobrado', async () => {
  const keys = [];
  const ctx = await testCtx({ fetch: async (u, i) => { keys.push(i.headers['Idempotency-Key']); throw new Error('reset'); } });
  await assert.rejects(tregCall(ctx, EP, {}, opts()), code('timeout', { retryable: true }));
  assert.deepEqual(keys, ['k', 'k']);
  assert.equal((await day(ctx)).spent, 2000);
});

test('clasifica errores, no reintenta los 4xx y no filtra el cuerpo de treg', async () => {
  const secret = { error: 'insufficient_balance', topup_url: 'https://treg.to/topup', balance_micro: 5 };
  const own = { 'x-treg-error': '1', 'x-treg-cost-micro': '0' };
  const cases = [
    [402, own, secret, 'balance', 1], [402, { ...own, 'x-treg-error-code': 'route_max_cost' }, {}, 'request', 1], [429, own, { error: 'tag_spend_cap_reached' }, 'budget', 1],
    [451, own, { error: 'opted_out' }, 'request', 1], [404, {}, 'nope', 'request', 1], [404, { 'x-treg-result-state': 'empty' }, {}, 'empty', 1],
    [424, {}, {}, 'provider', 1], [502, {}, {}, 'provider', 1], [202, {}, {}, 'timeout', 1],
    [429, { ...own, 'retry-after': '2' }, { error: 'share_busy' }, 'provider', 4], [429, { ...own, 'retry-after': '3600' }, { error: 'share_busy' }, 'provider', 1],
  ];
  for (const [status, h, body, want, times] of cases) {
    let n = 0;
    const ctx = await testCtx({ fetch: async () => { n++; return json(body, { status, ...h }); } });
    await assert.rejects(tregCall(ctx, EP, {}, opts()), (e) => {
      assert.equal(e.code, want, `${status} ${JSON.stringify(body)}`);
      assert.ok(!/topup|balance_micro/.test(JSON.stringify(e) + e.message + JSON.stringify(ctx.logs)));
      return true;
    });
    assert.equal(n, times, `${status}: ${n} envíos`);
  }
});

test('un 200 vacío lanza empty y las rutas :free no se aceptan', async () => {
  const ctx = await testCtx({ fetch: async () => json({ rows: [] }, { 'x-treg-result-state': 'empty', 'x-treg-cost-micro': '0' }) });
  await assert.rejects(tregCall(ctx, EP, {}, opts()), code('empty'));
  await assert.rejects(tregCall(ctx, `${EP}:free`, {}, opts()));
});

test('saldo', async () => {
  const ctx = await testCtx({ fetch: async (u) => json(u.endsWith('/orgs') ? [{ org_id: 7, active: true }] : u.endsWith('/orgs/7/balance') ? { balance_usd: 0.9 } : {}) });
  assert.equal(await tregBalanceUsd(ctx), 0.9);
});
