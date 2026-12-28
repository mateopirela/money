import test from 'node:test';
import assert from 'node:assert/strict';
import { createStripe, encodeForm, signPayload, STRIPE_VERSION } from '../src/web/stripe.mjs';

const config = { stripe: { secretKey: 'sk_test_x', webhookSecret: 'whsec_1', baseUrl: 'https://api.stripe.example' } };
const now = () => new Date('2027-01-12T15:00:00Z');
const T = Math.floor(now().getTime() / 1000);
const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });

test('codifica objetos anidados y omite lo indefinido', () => {
  assert.equal(decodeURIComponent(encodeForm({ a: [{ b: 1, c: undefined }], m: { x: '' }, t: true }).toString()), 'a[0][b]=1&m[x]=&t=true');
});

test('versión fijada, clave de idempotencia y reintento con la misma clave', async () => {
  const seen = [];
  const s = createStripe(config, async (url, o) => { seen.push({ url: String(url), ...o }); return seen.length === 1 ? reply(500, { error: {} }) : reply(200, { id: 'ok' }); }, { now, sleep: async () => {} });
  assert.equal((await s.request('POST', '/v1/refunds', { payment_intent: 'pi_1' }, { idempotencyKey: 'k1' })).id, 'ok');
  assert.equal(seen.length, 2);
  assert.ok(seen.every((c) => c.headers['Idempotency-Key'] === 'k1' && c.headers['Stripe-Version'] === STRIPE_VERSION && c.body === 'payment_intent=pi_1'));
});

test('un POST sin clave no se repite y los GET llevan los datos en la URL', async () => {
  let n = 0, url;
  const s = createStripe(config, async (u) => { n++; url = String(u); throw new Error('corte'); }, { now, sleep: async () => {} });
  await assert.rejects(s.request('POST', '/v1/x', {}), { code: 'network' });
  assert.equal(n, 1);
  await assert.rejects(s.request('GET', '/v1/x', { payment: { type: 'p' } }));
  assert.equal(n, 4);
  assert.match(url, /\?payment%5Btype%5D=p$/);
});

test('el error guarda el código y no el mensaje', async () => {
  const s = createStripe(config, async () => reply(400, { error: { code: 'charge_already_refunded', message: 'ana@x.com' } }), { now });
  await assert.rejects(s.request('POST', '/v1/refunds', {}, { idempotencyKey: 'k' }), (e) => e.code === 'charge_already_refunded' && !/ana@/.test(e.message));
});

test('firma del webhook: válida, rotada, alterada, vieja, sin secreto', () => {
  const s = createStripe(config, null, { now });
  const raw = Buffer.from('{"id":"evt_1","type":"x"}');
  const good = signPayload(raw, 'whsec_1', T);
  assert.equal(s.verifyWebhook(raw, `t=${T},v1=${good}`).id, 'evt_1');
  assert.equal(s.verifyWebhook(raw, `t=${T},v1=${'0'.repeat(64)},v1=${good}`).id, 'evt_1');
  for (const h of ['', undefined, `t=${T}`, `v1=${good}`, `t=${T},v0=${good}`, `t=${T},v1=${good.slice(2)}`, `t=${T + 1},v1=${good}`, `t=,v1=${good}`]) assert.throws(() => s.verifyWebhook(raw, h), { code: 'bad_signature' });
  assert.throws(() => s.verifyWebhook(Buffer.from('{"id":"evt_2"}'), `t=${T},v1=${good}`), { code: 'bad_signature' });
  for (const t of [T - 301, T + 301]) assert.throws(() => s.verifyWebhook(raw, `t=${t},v1=${signPayload(raw, 'whsec_1', t)}`), { code: 'bad_signature' });
  const open = createStripe({ stripe: { ...config.stripe, webhookSecret: '' } }, null, { now });
  assert.throws(() => open.verifyWebhook(raw, `t=${T},v1=${signPayload(raw, '', T)}`), { code: 'no_secret' });
});
