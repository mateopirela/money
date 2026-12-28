import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flushOutbox, isSuppressed, sendEmail, suppress } from '../../src/ops/email.mjs';
import { world } from './helpers.mjs';

const mail = (x = {}) => ({ key: 'k1', to: 'Ann@Shop.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi', kind: 'transactional', ...x });

test('repetir o enviar a la vez la misma clave produce un solo correo', async () => {
  const w = await world();
  const rs = await Promise.all([1, 2, 3].map(() => sendEmail(w.ctx, mail())));
  assert.deepEqual(rs.map((r) => r.status).sort(), ['duplicate', 'duplicate', 'sent']);
  assert.equal((await sendEmail(w.ctx, mail())).status, 'duplicate');
  assert.equal(w.requests.length, 1);
  const doc = await w.ctx.store.get('outbox', 'k1');
  assert.equal(doc.payload, null, 'lo enviado no guarda contenido ni dirección');
  assert.ok(!JSON.stringify(doc).includes('shop.com'));
});

test('muerte entre reserva y envío: se recupera con la misma clave y el mismo cuerpo', async () => {
  const w = await world();
  const real = w.ctx.store.update;
  let n = 0;
  // Resend acepta el correo, pero el proceso muere antes de anotarlo.
  w.ctx.store.update = (c, id, fn) => (c === 'outbox' && ++n === 2 ? Promise.reject(new Error('proceso muerto')) : real(c, id, fn));
  await assert.rejects(sendEmail(w.ctx, mail()));
  w.ctx.store.update = real;
  assert.equal((await w.ctx.store.get('outbox', 'k1')).status, 'sending');

  const soon = await sendEmail(w.ctx, mail());
  assert.deepEqual([soon.status, soon.final], ['duplicate', false]);
  w.advance(10 * 60000);
  assert.equal((await sendEmail(w.ctx, mail({ text: 'otro cuerpo' }))).status, 'sent');
  assert.equal(w.requests.length, 2);
  assert.equal(w.requests[0].key, w.requests[1].key);
  assert.deepEqual(w.requests[0].body, w.requests[1].body);
  assert.equal(w.mails.length, 1);
});

test('una reserva dudosa de más de un día no se reenvía', async () => {
  const w = await world();
  w.resend = () => { throw new Error('corte'); };
  assert.equal((await sendEmail(w.ctx, mail())).status, 'failed');
  w.resend = null;
  w.advance(25 * 3600000);
  await flushOutbox(w.ctx);
  assert.equal(w.mails.length, 0);
  const r = await sendEmail(w.ctx, mail());
  assert.deepEqual([r.status, r.reason, r.dead], ['failed', 'unknown_outcome', true]);
});

test('429 y 5xx se reintentan; un rechazo del destinatario no; una cuenta suspendida avisa', async () => {
  const w = await world();
  w.resend = ({ n }) => (n === 1 ? { status: 429, body: { name: 'rate_limit_exceeded' }, headers: { 'retry-after': '1' } } : n === 2 ? { status: 500 } : null);
  assert.equal((await sendEmail(w.ctx, mail())).status, 'sent');
  assert.equal(w.requests.length, 3);
  w.resend = () => ({ status: 422, body: { name: 'validation_error' } });
  assert.equal((await sendEmail(w.ctx, mail({ key: 'k2' }))).dead, true);
  assert.equal(w.requests.length, 4);
  w.resend = () => ({ status: 403, body: { name: 'suspended_api_key' } });
  await sendEmail(w.ctx, mail({ key: 'k3' }));
  assert.equal((await w.ctx.store.get('alerts', 'email-account')).needsOwner, true);
  w.resend = null;
  w.advance(2 * 3600000);
  assert.equal((await flushOutbox(w.ctx)).sent, 1);
  assert.equal((await w.ctx.store.get('alerts', 'email-account')).status, 'resolved');
});

test('informes y captación llevan baja en un clic y dirección; sin dirección no salen', async () => {
  const w = await world();
  await sendEmail(w.ctx, mail({ kind: 'report' }));
  const [m] = w.mails;
  assert.match(m.headers['List-Unsubscribe'], /^<https:\/\/rm\.example\.com\/unsubscribe\?t=/);
  assert.equal(m.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.ok(m.text.includes('1 Main St') && m.html.includes('1 Main St') && m.html.includes('/unsubscribe'));

  const bare = await world({ env: { POSTAL_ADDRESS: '' } });
  assert.equal((await sendEmail(bare.ctx, mail({ kind: 'report' }))).reason, 'no_postal_address');
  assert.equal((await sendEmail(bare.ctx, mail({ key: 'k2' }))).status, 'sent');
});

test('captación: apagada no sale; encendida usa su propio remitente', async () => {
  const off = await world();
  assert.equal((await sendEmail(off.ctx, mail({ kind: 'outreach' }))).reason, 'outreach_disabled');
  const on = await world({ env: { OUTREACH_ENABLED: 'true' } });
  assert.equal((await sendEmail(on.ctx, mail({ kind: 'outreach' }))).reason, 'no_outreach_from');
  on.ctx.config.outreach.from = 'Sam <sam@other.com>';
  assert.equal((await sendEmail(on.ctx, mail({ kind: 'outreach' }))).status, 'sent');
  assert.equal(on.mails[0].from, 'Sam <sam@other.com>');
});

test('la baja frena informes y no lo transaccional; un rebote frena todo', async () => {
  const w = await world();
  await suppress(w.ctx, 'ann@shop.com', 'unsubscribe');
  assert.equal(await isSuppressed(w.ctx, ' ANN@shop.com '), true);
  assert.equal((await sendEmail(w.ctx, mail({ kind: 'report' }))).status, 'suppressed');
  assert.equal((await sendEmail(w.ctx, mail({ key: 'k2' }))).status, 'sent');
  await suppress(w.ctx, 'ann@shop.com', 'bounce');
  await suppress(w.ctx, 'ann@shop.com', 'unsubscribe');
  assert.equal((await sendEmail(w.ctx, mail({ key: 'k3' }))).status, 'suppressed');
});

test('sin clave queda guardado y sale cuando la hay', async () => {
  const w = await world({ env: { RESEND_API_KEY: '', EMAIL_FROM: '' } });
  assert.equal((await sendEmail(w.ctx, mail())).status, 'dry_run');
  assert.equal(w.requests.length, 0);
  w.ctx.config.email.resendKey = 're_x';
  w.ctx.config.email.from = 'A <a@rm.example.com>';
  assert.equal((await flushOutbox(w.ctx)).sent, 1);
  assert.equal(w.mails[0].from, 'A <a@rm.example.com>');
});
