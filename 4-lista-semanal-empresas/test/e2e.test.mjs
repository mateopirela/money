// Recorrido completo con los módulos de verdad; solo son de mentira la red y el reloj.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { MemoryStore } from '../src/core/store.mjs';
import { agentsFor, shift } from '../src/cli.mjs';
import { handle } from '../src/web/app.mjs';

const B = 'https://ex.com';
const env = { SITE_URL: B, LSE_SECRET: 's'.repeat(40), STRIPE_SECRET_KEY: 'sk', STRIPE_WEBHOOK_SECRET: 'wh', RESEND_API_KEY: 're', MAIL_FROM: 'L <l@ex.com>', POSTAL_ADDRESS: '1 Main St', OPERATOR_NAME: 'Op' };

function world() {
  const w = { t: Date.parse('2026-11-16T13:23:00Z'), mails: [], logs: [], session: null, sub: null, serp: 0 };
  const j = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
  // 24 empresas; cada semana publica una vacante nueva de un puesto distinto.
  const roles = ['Customer Support Specialist', 'Help Desk Analyst', 'Technical Support Engineer'];
  const jobs = (slug) => roles.map((title, i) => ({ id: `${slug}${i}`, title, first_published: new Date(Date.parse('2026-11-15T12:00:00Z') + i * 7 * 864e5).toISOString(), location: { name: 'Austin, TX' }, company_name: `Co ${slug}`, absolute_url: 'https://x' }))
    .filter((x) => Date.parse(x.first_published) <= w.t);
  w.ctx = {
    env, store: new MemoryStore(), now: () => new Date(w.t), log: (...a) => w.logs.push(a.join(' ')), sleep: async () => {},
    seedBoards: Array.from({ length: 24 }, (_, i) => ({ ats: 'greenhouse', slug: `co${i}`, company: `Co co${i}`, site: null })),
    fetch: async (url, o = {}) => {
      const u = new URL(url), p = u.pathname;
      if (u.host === 'treg.to') { w.serp++; return j({ output: { results: [] } }); }
      if (u.host === 'boards-api.greenhouse.io') { const [, slug, id] = p.match(/boards\/([^/]+)\/jobs(?:\/(\w+))?/); return id ? j({ content: 'We use Zendesk.' }) : j({ jobs: jobs(slug) }); }
      if (u.host === 'api.resend.com') { w.mails.push(JSON.parse(o.body)); return j({ id: 'm' }); }
      if (u.host === 'api.stripe.com') {
        if (o.method === 'POST' && p.endsWith('/checkout/sessions')) {
          const f = new URLSearchParams(o.body), metadata = Object.fromEntries([...f].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
          return j(w.session = { id: 'cs_1', status: 'open', payment_status: 'unpaid', metadata, url: 'https://checkout.stripe.com/cs_1', created: w.t / 1000 });
        }
        if (p.includes('/checkout/sessions/')) return j(w.session);
        if (p.includes('/subscriptions/')) return j(w.sub);
      }
      throw new Error(`sin simular: ${o.method} ${url}`);
    },
  };
  w.get = (path) => handle(new Request(B + path), w.ctx);
  w.post = (path, body) => handle(new Request(B + path, { method: 'POST', body: new URLSearchParams(body), headers: { origin: B, 'sec-fetch-site': 'same-origin' } }), w.ctx);
  w.turno = () => shift(w.ctx, agentsFor('turno', w.ctx));
  w.hook = (type, object) => {
    const raw = JSON.stringify({ id: `evt_${type}`, type, data: { object } }), t = Math.floor(w.t / 1000);
    return handle(new Request(`${B}/stripe/webhook`, { method: 'POST', body: raw, headers: { 'stripe-signature': `t=${t},v1=${createHmac('sha256', 'wh').update(`${t}.${raw}`).digest('hex')}` } }), w.ctx);
  };
  w.link = (mail, path) => new URL(mail.html.match(new RegExp(`href="(${B}${path}[^"]+)"`))[1].replace(/&amp;/g, '&'));
  return w;
}

test('de la vacante al cliente que paga, sin pasos manuales', async () => {
  const w = world();
  assert.deepEqual(await w.turno(), []);
  assert.equal((await w.get('/n/support')).status, 200);

  // Se apunta, confirma y recibe la muestra en el siguiente turno.
  await w.post('/subscribe', { email: 'ana@agency.com', niche: 'support' });
  assert.equal(w.mails.length, 1);
  const confirm = w.link(w.mails[0], '/confirm');
  await handle(new Request(confirm), w.ctx);
  await w.turno();
  assert.equal(w.mails.length, 1, 'abrir el enlace no confirma');
  await w.post('/confirm', { token: confirm.searchParams.get('token') });
  await w.turno(); await w.turno();
  assert.equal(w.mails.length, 2, 'una muestra, aunque el turno se repita');
  assert.match(w.mails[1].subject, /sample/i);

  // Compra: el aviso de Stripe entrega el número en el momento.
  const pay = await w.post('/checkout', { niche: 'support', terms: 'yes' });
  assert.equal(pay.status, 303);
  assert.match(pay.headers.get('location'), /^https:\/\/checkout\.stripe\.com/);
  Object.assign(w.session, { status: 'complete', payment_status: 'paid', subscription: 'sub_1', invoice: 'in_1', customer: 'cus_1', customer_details: { email: 'ana@agency.com' } });
  w.sub = { id: 'sub_1', status: 'active', start_date: w.t / 1000 };
  assert.equal((await w.hook('checkout.session.completed', w.session)).status, 200);
  assert.equal(w.mails.length, 3);
  const list = w.link(w.mails[2], '/list');
  const page = await handle(new Request(list), w.ctx);
  assert.equal(page.status, 200);
  assert.equal((await page.text()).match(/job-boards\.greenhouse\.io/g).length >= 24, true);
  assert.equal((await w.get(`/list.csv?t=${list.searchParams.get('t')}`)).status, 200);

  // Semana siguiente: número nuevo, un correo de cliente y un resumen, una sola vez.
  w.t += 7 * 864e5; const before = w.mails.length;
  await w.turno(); await w.turno();
  assert.equal(w.mails.length, before + 2);

  // Cancela: pierde el acceso y la plaza queda libre.
  w.sub.status = 'canceled';
  await w.hook('customer.subscription.deleted', { id: 'sub_1' });
  assert.notEqual((await handle(new Request(list), w.ctx)).status, 200);
  assert.deepEqual(await w.ctx.store.list('seats'), []);

  assert.doesNotMatch(w.logs.join('\n'), /@agency|[?&]t(oken)?=/, 'nada privado en los registros');
});

test('si un agente falla, los demás siguen y el turno acaba en error', async () => {
  const w = world(), real = w.ctx.fetch;
  w.ctx.fetch = async (u, o) => (String(u).includes('greenhouse') ? new Response('', { status: 500 }) : real(u, o));
  assert.deepEqual(await w.turno(), ['analista']);
  assert.equal(await w.ctx.store.get('issues', 'support:2026-W47'), null);
  w.ctx.fetch = real; w.t += 864e5;
  assert.deepEqual(await w.turno(), []);
  assert.equal((await w.ctx.store.get('issues', 'support:2026-W47')).items.length, 24);
});
