import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { AVISOS_STRIPE, prepararResend, prepararStripe, secretos, variables } from '../configurar.mjs';
import { crearPortero, destinos, firmaValida, tocaVigilancia } from '../portero.mjs';
import { WEBHOOK_EVENTS } from '../../1-informe-visibilidad-ia/src/web/stripe.mjs';

const C = { DOMINIO: 'x.com', CORREO_DUENO: 'yo@casa.com', NOMBRE_LEGAL: 'X LLC', DIRECCION_POSTAL: '1 Main St, Tampa', TREG_TOKEN: 'treg_1234567890', ANTHROPIC_API_KEY: 'sk-ant-1', RESEND_API_KEY: 're_1', STRIPE_SECRET_KEY: 'sk_test_1' };
const json = (x, status = 200) => new Response(JSON.stringify(x), { status });

function stripeFalso() {
  const w = [], calls = []; let n = 0;
  return { w, calls, fetch: async (u, o) => {
    const url = new URL(u), path = url.pathname.replace('/v1/', ''), b = new URLSearchParams(o.body);
    calls.push(`${o.method} ${path}`);
    if (path === 'webhook_endpoints' && o.method === 'GET') return json({ data: w.map(({ secret, ...x }) => x) });
    if (path === 'webhook_endpoints') { const x = { id: `we_${++n}`, url: b.get('url'), events: b.getAll('enabled_events[0]'), secret: `whsec_${n}`, metadata: { creado_por: b.get('metadata[creado_por]') } }; w.push(x); return json(x); }
    if (path.startsWith('webhook_endpoints/')) { w.splice(w.findIndex((x) => path.endsWith(x.id)), 1); return json({}); }
    if (path === 'prices' && o.method === 'GET') return json({ data: [] });
    return json({ id: `${path.split('/')[0]}_${++n}` });
  } };
}

test('Stripe: un aviso por producto, sin duplicar al repetir, y se sustituye si se perdió el secreto', async () => {
  const s = stripeFalso(), g = secretos({});
  await prepararStripe(C, g, s.fetch);
  assert.equal(s.w.length, 5);
  await prepararStripe(C, g, s.fetch);
  assert.equal(s.w.length, 5);
  delete g.stripe['test:x.com'].secretos.lista;
  await prepararStripe(C, g, s.fetch);
  assert.equal(s.w.length, 5);
  const v = variables(C, g);
  assert.equal(new Set(Object.keys(AVISOS_STRIPE).map((k) => v[k].STRIPE_WEBHOOK_SECRET)).size, 5);
  assert.ok(v.vigilancia.STRIPE_PRICE_STANDARD && v.lista.STRIPE_PORTAL_CONFIG && v.anuncios.STRIPE_PORTAL_CONFIG);
});

test('los avisos del informe son los que escucha su código', () => assert.deepEqual([...AVISOS_STRIPE.informe.events].sort(), [...WEBHOOK_EVENTS].sort()));

test('Resend: crea dominio con recepción y un solo aviso', async () => {
  const hooks = [], bodies = []; let dom = null;
  const f = async (u, o) => {
    const p = new URL(u).pathname, b = o.body ? JSON.parse(o.body) : null; if (b) bodies.push(b);
    if (p === '/domains' && o.method === 'GET') return json({ data: dom ? [dom] : [] });
    if (p === '/domains') { dom = { id: 'd1', name: b.name, status: 'not_started', records: [{ type: 'TXT', name: 'send', value: 'v', status: 'not_started' }] }; return json(dom); }
    if (p === '/domains/d1') return json(dom);
    if (p === '/webhooks' && o.method === 'GET') return json({ data: hooks });
    if (p === '/webhooks') { hooks.push({ id: 'w1', endpoint: b.endpoint }); return json({ id: 'w1', signing_secret: 'whsec_AAAA' }); }
    return json({});
  };
  const g = secretos({});
  assert.equal((await prepararResend(C, g, f)).dns.length, 1);
  await prepararResend(C, g, f);
  assert.equal(hooks.length, 1);
  assert.equal(bodies[0].capabilities.receiving, 'enabled');
  const v = variables(C, g);
  assert.equal(v.recepcionista.RESEND_WEBHOOK_SECRET, 'whsec_AAAA');
  assert.equal(v.vigilancia.EMAIL_WEBHOOK_SECRET, 'whsec_AAAA');
});

test('la captación en frío nunca se enciende sola, y sin claves no se inventa ninguna', () => {
  const v = variables(C, secretos({}));
  assert.deepEqual([v.informe, v.anuncios, v.vigilancia].map((x) => x.OUTREACH_ENABLED), ['false', 'false', 'false']);
  assert.ok(!('CAPTACION_ACTIVA' in v.recepcionista) && !('CORREO_FRIO_AUTORIZADO' in v.recepcionista));
  const n = variables({ DOMINIO: 'x.com' }, secretos({}));
  assert.ok(!n.informe.SMTP_URL && !n.lista.STRIPE_SECRET_KEY && !n.lista.MAIL_FROM);
});

test('cada correo va a su producto', () => {
  const r = (to, cc) => destinos({ type: 'email.received', data: { from: 'a@b.com', to, cc } }, 'x.com');
  assert.deepEqual(r(['Rival <rivals@x.com>']), ['vigilancia']);
  assert.deepEqual(r(['phone@x.com'], ['ads@x.com']), ['recepcionista', 'dueno']);
  assert.deepEqual(r(['nadie@x.com', 'rivals@otro.com']), []);
  assert.deepEqual(destinos({ type: 'email.bounced', data: { from: 'Rival Monday <rivals@x.com>', to: ['c@d.com'] } }, 'x.com'), ['vigilancia']);
});

test('el portero exige firma, pasa el mensaje intacto y avisa de los fallos', async () => {
  const secret = `whsec_${Buffer.from('clave').toString('base64')}`, seen = []; let status = 200;
  const f = async (u, o) => { seen.push({ u, body: o.body.toString(), h: o.headers }); return new Response('', { status }); };
  const s = crearPortero({ env: { DOMINIO: 'x.com', RESEND_API_KEY: 're_1', RESEND_WEBHOOK_SECRET: secret, CORREO_DUENO: 'yo@casa.com' }, fetch: f });
  await new Promise((r) => s.listen(0, r));
  const raw = JSON.stringify({ type: 'email.received', data: { from: 'a@b.com', to: ['rivals@x.com'] } }), ts = String(Math.floor(Date.now() / 1000));
  const firma = `v1,${createHmac('sha256', Buffer.from('clave')).update(`id1.${ts}.${raw}`).digest('base64')}`;
  const post = (sig) => fetch(`http://127.0.0.1:${s.address().port}/avisos/resend`, { method: 'POST', body: raw, headers: { 'svix-id': 'id1', 'svix-timestamp': ts, 'svix-signature': sig } }).then((r) => r.status);
  try {
    assert.equal(await post('v1,AAAA'), 401);
    assert.equal(seen.length, 0);
    assert.equal(await post(firma), 200);
    assert.equal(seen[0].body, raw);
    assert.ok(firmaValida(secret, seen[0].h, Buffer.from(seen[0].body)));
    status = 500;
    assert.equal(await post(firma), 502);
  } finally { s.close(); }
});

test('hora de vigilancia', () => {
  assert.ok(tocaVigilancia(new Date('2026-12-29T12:15:00Z')));
  assert.ok(tocaVigilancia(new Date('2026-12-28T20:45:00Z')));
  assert.ok(!tocaVigilancia(new Date('2026-12-29T13:45:00Z')));
});
