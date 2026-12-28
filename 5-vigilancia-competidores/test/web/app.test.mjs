import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { sha, signToken } from '../../src/core/util.mjs';
import { LIMITS } from '../../src/web/app.mjs';
import { checkoutUrl, confirmUrl, manageUrl, reportUrl, unsubscribeUrl } from '../../src/web/customers.mjs';
import { SIGNUP, STRIPE_ENV, get, linkIn, makeCtx, post, signedUp, snapshot, tokenIn } from './helpers.mjs';

test('portada: muestra etiquetada, un solo h1, cabeceras y CSP con la huella del estilo del informe', async () => {
  const ctx = await makeCtx();
  const res = await get(ctx, '/?rival=Rival.com&rival=<x>&src=niche');
  const body = await res.text();
  assert.equal(res.status, 200);
  assert.equal(body.match(/<h1\b/g).length, 1);
  assert.match(body, /Sample/);
  assert.match(body, /value="rival\.com"/);
  assert.match(body, /name="src" value="niche"/);
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /sha256-/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('la portada sigue en pie si falla el informe de muestra', async () => {
  const ctx = await makeCtx({ deps: { renderReportPage: () => { throw new Error('x'); } } });
  assert.equal((await get(ctx, '/')).status, 200);
});

test('alta con doble paso: GET no confirma, POST sí, y el ciclo arranca en segundo plano', async () => {
  const ctx = await makeCtx();
  const res = await post(ctx, '/signup', [...SIGNUP, ['code', 'partner3'], ['src', 'free-check']]);
  assert.match(await res.text(), /Check your inbox/);
  let [c] = await ctx.store.list('customers');
  assert.equal(c.status, 'pending');
  assert.equal(c.email, 'ana@shop.com');
  assert.equal(c.storeDomain, 'shop.com');
  assert.equal(c.plan, 'bundle');
  assert.deepEqual(c.rivals.map((r) => r.domain), ['rival-one.com', 'rival-two.com']);
  assert.equal(c.source.channel, 'free-check');
  assert.equal(await ctx.store.get('customer_emails', sha('ana@shop.com')).then((x) => x.customerId), c.id);

  const url = linkIn(ctx.calls.email[0]);
  const seen = await get(ctx, url);
  assert.equal(seen.headers.get('referrer-policy'), 'no-referrer');
  assert.match(seen.headers.get('x-robots-tag'), /noindex/);
  assert.equal((await ctx.store.get('customers', c.id)).status, 'pending');

  const ok = await post(ctx, '/confirm', { t: tokenIn(url) }, { origin: 'null' }); // no-referrer produce Origin: null
  assert.equal(ok.status, 303);
  c = await ctx.store.get('customers', c.id);
  assert.equal(c.status, 'trial');
  assert.equal(c.trialStartWeek, '2026-12-28');
  await Promise.all(ctx.calls.bg);
  assert.equal(ctx.calls.tick, 1);
});

test('si el ciclo está ocupado se vuelve a intentar', async () => {
  let n = 0;
  const ctx = await makeCtx({ deps: { runTick: async () => { n += 1; return { status: n < 3 ? 'busy' : 'done' }; } } });
  await signedUp(ctx);
  await Promise.all(ctx.calls.bg);
  assert.equal(n, 3);
});

test('errores del formulario: conserva lo escrito, escapado', async () => {
  const ctx = await makeCtx();
  const res = await post(ctx, '/signup', [['email', '"><script>x'], ['store', 'shop.com'], ['rival', 'shop.com'], ['code', 'NOPE']]);
  const body = await res.text();
  assert.equal(res.status, 422);
  assert.doesNotMatch(body, /<script>x/);
  assert.match(body, /own store/);
  assert.match(body, /recognize that partner code/);
  assert.equal((await ctx.store.list('customers')).length, 0);
});

test('un correo ya registrado recibe su enlace, la pantalla no lo revela y nada cambia', async () => {
  const ctx = await makeCtx();
  const { customer } = await signedUp(ctx);
  const res = await post(ctx, '/signup', [['email', 'ana@shop.com'], ['store', 'evil.com'], ['rival', 'other.com']]);
  assert.match(await res.text(), /Check your inbox/);
  assert.match(ctx.calls.email.at(-1).text, /\/manage\?t=/);
  assert.equal((await ctx.store.get('customers', customer.id)).storeDomain, 'shop.com');
});

test('sin correo configurado no se dice que se envió', async () => {
  const ctx = await makeCtx({ deps: { sendEmail: async () => ({ status: 'dry_run' }) } });
  const res = await post(ctx, '/signup', SIGNUP);
  assert.equal(res.status, 503);
  assert.doesNotMatch(await res.text(), /Check your inbox/);
});

test('formularios: rechaza otro origen, exceso de tamaño, tipo distinto y robots', async () => {
  const ctx = await makeCtx();
  assert.equal((await post(ctx, '/signup', SIGNUP, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post(ctx, '/signup', SIGNUP, { 'sec-fetch-site': '', origin: 'https://evil.com' })).status, 403);
  assert.equal((await post(ctx, '/signup', SIGNUP, { 'sec-fetch-site': '' })).status, 403);
  assert.equal((await post(ctx, '/signup', `email=${'a'.repeat(20000)}`)).status, 413);
  assert.equal((await post(ctx, '/signup', '{}', { 'content-type': 'application/json' })).status, 415);
  await post(ctx, '/signup', [...SIGNUP, ['company_fax', 'x']]);
  assert.equal((await ctx.store.list('customers')).length, 0);
  assert.equal(ctx.calls.email.length, 0);
});

test('consulta gratuita: GET no gasta, POST sí, y el resultado se lee de lo guardado', async () => {
  const ctx = await makeCtx();
  await get(ctx, '/free-check?domain=rival.com');
  assert.equal(ctx.calls.collect.length, 0);
  const res = await post(ctx, '/free-check', { domain: 'https://www.Rival.com/products', src: 'ads' });
  assert.equal(res.status, 303);
  assert.deepEqual(ctx.calls.collect, [{ domain: 'rival.com', customerId: 'free-tool', sources: ['products', 'metaAds'] }]);
  const page = await get(ctx, res.headers.get('location'));
  const body = await page.text();
  assert.match(page.headers.get('x-robots-tag'), /noindex/);
  assert.match(body, /\$10\.00 to \$80\.00/);
  assert.match(body, /30\+/);
  assert.match(body, /August 1, 2026/);
  assert.match(body, /&lt;b&gt;asks/);
  assert.match(body, /rival=rival\.com&amp;src=ads/);
  assert.equal(ctx.calls.collect.length, 1);
});

test('consulta gratuita: direcciones internas, topes por visitante y global', async () => {
  const ctx = await makeCtx();
  for (const d of ['localhost', '127.0.0.1', 'http://169.254.169.254/x', '[::1]', 'a.internal', 'file:///etc/passwd']) assert.equal((await post(ctx, '/free-check', { domain: d })).status, 422, d);
  assert.equal(ctx.calls.collect.length, 0);
  for (let i = 0; i < LIMITS.freePerVisitor; i++) assert.equal((await post(ctx, '/free-check', { domain: `r${i}.com` })).status, 303);
  assert.equal((await post(ctx, '/free-check', { domain: 'otra.com' })).status, 429);

  await ctx.store.put('rateLimits', '2026-12-30:free:all', { day: '2026-12-30', kind: 'free', count: LIMITS.freeGlobal });
  const other = { 'x-client-ip': '9.9.9.9' };
  assert.equal((await post(ctx, '/free-check', { domain: 'nueva.com' }, other)).status, 429);
  assert.equal((await post(ctx, '/free-check', { domain: 'r1.com' }, other)).status, 303); // ya leída esta semana: no cuesta
  const dump = JSON.stringify(await ctx.store.list('rateLimits'));
  assert.doesNotMatch(dump, /1\.2\.3\.4|9\.9\.9\.9/);
});

test('consulta gratuita: un fallo se cuenta como fallo, no como cero', async () => {
  const bad = { status: 'error', complete: false, items: [], reason: 'budget' };
  const ctx = await makeCtx({ deps: { collectSnapshot: async (_, d) => snapshot(d, { products: bad, metaAds: bad }) } });
  assert.equal((await post(ctx, '/free-check', { domain: 'rival.com' })).status, 429);
  const half = await makeCtx({ deps: { collectSnapshot: async (c, d) => { const s = snapshot(d, { metaAds: { ...bad, reason: 'unverified' } }); await c.store.put('snapshots', `${d}:${s.week}`, s); return s; } } });
  const res = await post(half, '/free-check', { domain: 'rival.com' });
  const body = await (await get(half, res.headers.get('location'))).text();
  assert.match(body, /not showing a number/);
  assert.doesNotMatch(body, /Active Meta ads/);
});

test('gestión: exige enlace firmado, cambia rivales y muestra informes', async () => {
  const ctx = await makeCtx();
  const { customer, manage } = await signedUp(ctx);
  assert.equal((await get(ctx, '/manage?t=falso')).status, 410);
  assert.equal((await get(ctx, `/manage?t=${tokenIn(checkoutUrl(ctx, customer.id))}`)).status, 410); // token de otro uso
  const id = `${customer.id}:2026-12-28`;
  await ctx.store.put('reports', id, { customerId: customer.id, week: '2026-12-28', headline: 'Titular <1>' });
  const body = await (await get(ctx, manage.href)).text();
  assert.match(body, /Titular &lt;1&gt;/);
  const t = manage.searchParams.get('t');
  assert.equal((await post(ctx, '/manage', [['t', t], ['action', 'rivals'], ['rival', 'nuevo.com']])).status, 303);
  assert.deepEqual((await ctx.store.get('customers', customer.id)).rivals, [{ domain: 'nuevo.com', name: 'nuevo.com' }]);
  assert.equal((await post(ctx, '/manage', [['t', t], ['action', 'rivals'], ['rival', 'no es']])).status, 422);

  assert.equal((await get(ctx, reportUrl(ctx, id))).status, 200);
  const other = signToken(ctx.config.appSecret, 'report', 'cus_otro:2026-12-28');
  assert.equal((await get(ctx, `/r/${encodeURIComponent(id)}?t=${other}`)).status, 410);
});

test('los enlaces caducan y se piden de nuevo sin revelar si hay cuenta', async () => {
  const ctx = await makeCtx();
  const { manage } = await signedUp(ctx);
  ctx.setNow('2027-12-30T00:00:00Z');
  assert.equal((await get(ctx, manage.href)).status, 410);
  const a = await (await post(ctx, '/manage/link', { email: 'ana@shop.com' })).text();
  const b = await (await post(ctx, '/manage/link', { email: 'nadie@shop.com' })).text();
  assert.equal(a, b);
  await Promise.all(ctx.calls.bg);
  assert.equal((await get(ctx, linkIn(ctx.calls.email.at(-1)))).status, 200);
});

test('los enlaces de cuenta duran 30 días', async () => {
  const ctx = await makeCtx();
  const { manage } = await signedUp(ctx);
  ctx.setNow('2027-01-28T15:00:00Z');
  assert.equal((await get(ctx, manage.href)).status, 200);
  ctx.setNow('2027-01-30T15:00:00Z');
  assert.equal((await get(ctx, manage.href)).status, 410);
});

test('anular enlaces corta los anteriores de cuenta, pago y confirmación, y deja uno nuevo que sirve', async () => {
  const ctx = await makeCtx();
  const { customer, manage } = await signedUp(ctx);
  const old = [manage.href, checkoutUrl(ctx, customer.id), confirmUrl(ctx, customer.id)];
  ctx.setNow('2026-12-31T15:00:00Z');
  const res = await post(ctx, '/manage', { t: manage.searchParams.get('t'), action: 'revoke' });
  const fresh = res.headers.get('location');
  assert.equal(res.status, 303);
  assert.match(await (await get(ctx, fresh)).text(), /Older links no longer work/);
  for (const url of old) assert.equal((await get(ctx, url)).status, 410, new URL(url).pathname);
  assert.equal((await post(ctx, '/confirm', { t: tokenIn(old[2]) })).status, 410);
  assert.equal((await post(ctx, '/manage', { t: tokenIn(old[0]), action: 'cancel' })).status, 410);
  assert.equal((await ctx.store.get('customers', customer.id)).status, 'trial');
  await post(ctx, '/manage/link', { email: customer.email });
  await Promise.all(ctx.calls.bg);
  assert.equal((await get(ctx, linkIn(ctx.calls.email.at(-1)))).status, 200);
});

test('cancelar en la prueba termina en el acto y guarda el motivo', async () => {
  const ctx = await makeCtx();
  const { customer, manage } = await signedUp(ctx);
  const res = await post(ctx, '/manage', { t: manage.searchParams.get('t'), action: 'cancel', reason: 'caro' });
  const c = await ctx.store.get('customers', customer.id);
  assert.equal(c.status, 'cancelled');
  assert.equal(c.cancelReason, 'caro');
  assert.match(await (await get(ctx, res.headers.get('location'))).text(), /won&#39;t be charged again/);
});

test('si Stripe falla al cancelar, se dice que NO está cancelado', async () => {
  const ctx = await makeCtx({ env: STRIPE_ENV });
  const { customer, manage } = await signedUp(ctx);
  await ctx.store.update('customers', customer.id, (c) => ({ ...c, status: 'active', stripeSubscriptionId: 'sub_1' }));
  const res = await post(ctx, '/manage', { t: manage.searchParams.get('t'), action: 'cancel' });
  assert.equal(res.status, 502);
  assert.match(await res.text(), /NOT cancelled/);
  const c = await ctx.store.get('customers', customer.id);
  assert.equal(c.status, 'active');
  assert.ok(!c.cancelAtPeriodEnd);
});

test('baja de correos: GET pregunta; POST y un clic (RFC 8058) la aplican', async () => {
  const ctx = await makeCtx();
  const url = unsubscribeUrl(ctx, 'Ana@Shop.com');
  assert.doesNotMatch(url, /ana@/i);
  assert.equal((await get(ctx, url)).status, 200);
  assert.equal(ctx.calls.suppressed.length, 0);
  const one = await post(ctx, url, 'List-Unsubscribe=One-Click', { 'sec-fetch-site': '' });
  assert.equal(one.status, 200);
  await post(ctx, '/unsubscribe', { t: tokenIn(url) });
  assert.deepEqual(ctx.calls.suppressed, Array(2).fill({ email: 'ana@shop.com', reason: 'unsubscribe' }));
  assert.equal((await post(ctx, '/unsubscribe?t=x', 'List-Unsubscribe=One-Click')).status, 400);
});

test('quien paga y se da de baja ve que el plan sigue, y puede reactivar los correos', async () => {
  const ctx = await makeCtx();
  const { customer, manage } = await signedUp(ctx);
  await ctx.store.update('customers', customer.id, (c) => ({ ...c, status: 'active' }));
  const body = await (await post(ctx, unsubscribeUrl(ctx, customer.email), 'x=1')).text();
  assert.match(body, /still charges/);
  assert.doesNotMatch(body, /\/manage\?t=/); // el enlace de baja no caduca: no puede dar acceso a la cuenta
  ctx.setNow('2026-12-31T00:00:00Z');
  await ctx.store.put('suppressions', sha(customer.email), { reason: 'unsubscribe', at: ctx.now().toISOString() });
  assert.match(await (await get(ctx, manage.href)).text(), /Turn emails back on/);
  await post(ctx, '/manage', { t: manage.searchParams.get('t'), action: 'emails_on' });
  assert.equal(await ctx.store.get('suppressions', sha(customer.email)), null);
});

test('sin Stripe, la página de pago dice que aún no está abierta', async () => {
  const ctx = await makeCtx();
  const { customer } = await signedUp(ctx);
  const url = checkoutUrl(ctx, customer.id);
  for (const res of [await get(ctx, url), await post(ctx, '/checkout', { t: tokenIn(url) })]) {
    assert.equal(res.status, 200);
    assert.match(await res.text(), /aren&#39;t open yet|aren't open yet/);
  }
});

test('ciclo: secreto exacto, y borra contadores viejos', async () => {
  const ctx = await makeCtx();
  await ctx.store.put('rateLimits', 'viejo', { day: '2026-12-27', count: 1 });
  assert.equal((await get(ctx, '/api/tick')).status, 401);
  assert.equal((await get(ctx, '/api/tick', { authorization: 'Bearer cron-secretO' })).status, 401);
  assert.equal((await get(ctx, '/api/tick', { authorization: 'Bearer cron-secreto' })).status, 200);
  assert.equal(ctx.calls.tick, 1);
  assert.equal((await ctx.store.list('rateLimits')).length, 0);
  assert.equal((await get(await makeCtx({ env: { CRON_SECRET: '' } }), '/api/tick', { authorization: 'Bearer ' })).status, 503);
});

const SECRET = `whsec_${Buffer.from('clave-svix').toString('base64')}`;
const svix = (ctx, event, { at = ctx.now(), key = 'clave-svix' } = {}) => {
  const raw = JSON.stringify(event); const ts = String(Math.floor(at.getTime() / 1000));
  const sig = createHmac('sha256', key).update(`msg_1.${ts}.${raw}`).digest('base64');
  return post(ctx, '/api/inbound-email', raw, { 'content-type': 'application/json', 'sec-fetch-site': '', 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': `v1,AAAA v1,${sig}` });
};
test('correo entrante: firma, cuerpo pedido a la API y sin bucles', async () => {
  let mail = { from: 'Ana <Ana@Shop.com>', subject: 'Hi', text: null, html: '<style>p{}</style><p>Cancel &amp; refund</p>', message_id: '<m1>', headers: {} };
  const asked = [];
  const ctx = await makeCtx({ env: { EMAIL_WEBHOOK_SECRET: SECRET, RESEND_API_KEY: 're_x', EMAIL_REPLY_TO: 'Help <help@app.test>' }, fetch: async (u) => { asked.push(u); return Response.json(mail); } });
  const event = { type: 'email.received', data: { email_id: '4ef9a417-02e9-4d39-ad75-9611e0fcc33c', from: 'ana@shop.com' } };
  assert.equal((await svix(ctx, event, { key: 'otra' })).status, 401);
  assert.equal((await svix(ctx, event, { at: new Date(ctx.now() - 6 * 60000) })).status, 401);
  assert.equal(asked.length, 0);
  assert.equal((await svix(ctx, event)).status, 200);
  assert.equal(asked[0], 'https://api.resend.com/emails/receiving/4ef9a417-02e9-4d39-ad75-9611e0fcc33c');
  assert.equal(ctx.calls.inbound[0].from, 'ana@shop.com');
  assert.equal(ctx.calls.inbound[0].text, 'Cancel & refund');
  assert.equal(ctx.calls.inbound[0].messageId, '<m1>');
  mail = { ...mail, headers: { 'Auto-Submitted': 'auto-replied' } };
  await svix(ctx, event);
  mail = { ...mail, headers: {}, from: 'help@app.test' };
  await svix(ctx, event);
  assert.equal(ctx.calls.inbound.length, 1);
  await svix(ctx, { type: 'email.bounced', data: { to: ['x@y.com'], bounce: { type: 'Permanent' } } });
  await svix(ctx, { type: 'email.bounced', data: { to: ['z@y.com'], bounce: { type: 'Transient' } } });
  assert.deepEqual(ctx.calls.suppressed, [{ email: 'x@y.com', reason: 'bounce' }]);
});

test('robots, mapa, llms, salud, legales, 404, HEAD y método incorrecto', async () => {
  const ctx = await makeCtx();
  assert.match(await (await get(ctx, '/robots.txt')).text(), /Sitemap: https:\/\/app\.test\/sitemap\.xml/);
  assert.match(await (await get(ctx, '/sitemap.xml')).text(), /<loc>https:\/\/app\.test\/reports\/pet\/2026-12-28<\/loc><lastmod>2026-12-28/);
  for (const p of ['/llms.txt', '/health', '/privacy', '/terms', '/style.css', '/site.js', '/scene.js', '/font.woff2', '/street.webp', '/streetm.webp', '/favicon.svg']) assert.equal((await get(ctx, p)).status, 200, p);
  assert.equal((await get(ctx, '/nada')).status, 404);
  assert.equal((await get(ctx, '/api/nada')).status, 404);
  assert.equal((await get(ctx, '/style.css/../../src/core/config.mjs')).status, 404);
  assert.equal((await get(ctx, '/api/stripe/webhook')).status, 405);
});

test('captación recibe el resto de rutas y sale con nuestras cabeceras; un fallo no filtra detalles', async () => {
  const ctx = await makeCtx({ deps: { handleGrowthRequest: async (_, req, layout) => (new URL(req.url).pathname === '/reports' ? new Response(layout({ title: 'N', body: '<p>nicho</p>', jsonLd: { a: '</script>' } }), { headers: { 'content-type': 'text/html' } }) : Promise.reject(new Error('ana@shop.com'))) } });
  const res = await get(ctx, '/reports');
  const body = await res.text();
  assert.match(body, /nicho/);
  assert.match(body, /\\u003c\/script>/);
  assert.ok(res.headers.get('content-security-policy'));
  const bad = await get(ctx, '/x');
  assert.equal(bad.status, 500);
  assert.doesNotMatch(await bad.text() + JSON.stringify(ctx.calls.log), /ana@shop/);
});

test('ningún registro lleva correos ni tokens en el recorrido completo', async () => {
  const ctx = await makeCtx();
  const { customer } = await signedUp(ctx);
  await get(ctx, manageUrl(ctx, customer.id));
  assert.doesNotMatch(JSON.stringify(ctx.calls.log), /shop\.com|\?t=/);
});
