import test from 'node:test';
import assert from 'node:assert/strict';
import { montar } from './ayuda.js';
import { hmac, hash } from '../src/nucleo/util.js';
import { tick } from '../src/nucleo/rutinas.js';
import { vecinos } from '../src/web/vecinos.js';
import { enlacePanel, pagina, crearPago } from '../src/web/index.js';
import { terminosOferta } from '../src/web/oferta.js';

const original = { ...vecinos };
const DIA = 1440;
const form = (o) => new URLSearchParams(o).toString();

/** Stripe de mentira con memoria: guarda la suscripción y las partidas pendientes. */
function stripeFalso(ahora) {
  const st = { subs: {}, items: {}, sesiones: {}, n: 0 };
  const seg = () => Math.floor(ahora().getTime() / 1000);
  const datos = (p) => Object.fromEntries(new URLSearchParams(p.cuerpo ?? ''));
  const nueva = (id, cliente_id, prueba = 14) => (st.subs[id] = { id, customer: 'cus_1', status: prueba ? 'trialing' : 'active', metadata: { cliente_id }, trial_end: prueba ? seg() + prueba * 86400 : null,
    cancel_at_period_end: false, cancel_at: null, items: { data: [{ current_period_start: seg(), current_period_end: seg() + (prueba || 30) * 86400 }] } });
  const respuestas = new Proxy({
    'POST api.resend.com/emails': () => ({ json: { id: `e${++st.n}` } }),
    'POST api.stripe.com/v1/checkout/sessions': (p) => { const id = `cs_${++st.n}`; st.sesiones[id] = { id, status: 'open', url: `https://checkout.stripe.com/${id}`, expires_at: seg() + 86400, datos: datos(p) }; return { json: st.sesiones[id] }; },
    'GET api.stripe.com/v1/invoiceitems': () => ({ json: { data: Object.values(st.items) } }),
    'POST api.stripe.com/v1/invoiceitems': (p) => { const id = `ii_${++st.n}`; st.items[id] = { id, ...datos(p), metadata: { concepto: 'instalacion' } }; return { json: st.items[id] }; },
    'POST api.stripe.com/v1/billing_portal/configurations': () => ({ json: { id: 'bpc_1' } }),
    'POST api.stripe.com/v1/billing_portal/sessions': () => ({ json: { url: 'https://billing.stripe.com/p/x' } }),
  }, { get(o, k) {
    if (o[k]) return o[k];
    const s = /^(GET|POST|DELETE) api\.stripe\.com\/v1\/(subscriptions|invoiceitems|checkout\/sessions)\/([^/]+)(\/expire)?$/.exec(String(k));
    if (!s) return undefined;
    return (p) => {
      const caja = { subscriptions: st.subs, invoiceitems: st.items, 'checkout/sessions': st.sesiones }[s[2]], x = caja[s[3]];
      if (st.caido) return { estado: 500, json: {} };
      if (!x) return { estado: 404, json: { error: { code: 'resource_missing' } } };
      if (s[1] === 'DELETE') { if (s[2] === 'invoiceitems') delete caja[s[3]]; else x.status = 'canceled'; }
      if (s[1] === 'POST' && s[4]) x.status = 'expired';
      else if (s[1] === 'POST') x.cancel_at_period_end = datos(p).cancel_at_period_end === 'true';
      return { json: x };
    };
  } });
  return { st, nueva, respuestas };
}

async function preparar(o = {}) {
  let p; const s = stripeFalso(() => p.ctx.ahora());
  p = await montar({ respuestas: s.respuestas, ...o });
  const llamadas = [];
  Object.assign(vecinos, original, { aprovisionarCliente: async (_, id) => { llamadas.push(`alta:${id}`); if (p.falla) throw new Error('sin número'); }, liberarCliente: async (_, id) => { llamadas.push(`baja:${id}`); },
    sincronizarPerfil: async (_, id) => { llamadas.push(`perfil:${id}`); }, numeroDemo: async () => null, leadPorToken: async () => null, registrarInteres: async (_, x) => { llamadas.push(x); } });
  const post = (url, cuerpo, cabeceras = {}) => p.pedir('POST', url, { cuerpo: form(cuerpo), cabeceras });
  let n = 0;
  const evento = (type, object, { id = `evt_${++n}`, secreto = 'whsec_stripe', t = Math.floor(p.ctx.ahora() / 1000) } = {}) => {
    const cuerpo = JSON.stringify({ id, type, data: { object } });
    return p.pedir('POST', '/webhooks/stripe', { cuerpo, cabeceras: { 'stripe-signature': `t=${t},v1=${hmac(secreto, `${t}.${cuerpo}`)}` } });
  };
  const cliente = (id) => p.ctx.db.una('select * from clientes where id=$1', [id]);
  const entrar = async (id) => {
    const url = await enlacePanel(p.ctx, id), r = await p.pedir('POST', new URL(url).pathname);
    return { cookie: r.cabeceras['set-cookie'].split(';')[0], url };
  };
  const csrf = async (cookie) => /name="csrf" value="([^"]+)"/.exec((await p.pedir('GET', '/panel/account', { cabeceras: { cookie } })).cuerpo)[1];
  const crear = async (id = 'cli_a', mas = {}) => {
    const c = { estado: 'prueba', nombre: 'Example Plumbing', email: `${id}@example.com`, ...mas };
    await p.ctx.db.filas(`insert into clientes (id, estado, nombre_negocio, email, telefono_negocio, telefono_dueno, perfil, precio_centimos, instalacion_centimos, creado, actualizado) values ($1,$2,$3,$4,'+18135550142','+18135550143','{}',29700,29900,$5,$5)`, [id, c.estado, c.nombre, c.email, p.ctx.ahora()]);
    return id;
  };
  return Object.assign(p, s, { llamadas, post, evento, cliente, entrar, csrf, crear, correos: () => p.ctx.db.filas(`select * from avisos where canal='email' order by creado`) });
}
const ALTA = { negocio: 'Example Plumbing', contacto: 'Sam Example', email: 'Owner@Example.com', telefono_negocio: '813-555-0142', telefono_dueno: '813-555-0143', sms_ok: '1', oficio: 'plumbing', s0: '1', estado_us: 'FL', ciudades: 'Tampa, Brandon', zips: '33602',
  h_lun: '1', h_lun_a: '08:00', h_lun_b: '17:00', emergencias: 'si', u0: '1', tarifas: 'Service call: $89, waived with repair', acepta_pago: '1', acepta_terminos: '1', intento: 'a'.repeat(32) };

test('vida completa: alta, prueba, activo, impago, pausado, recuperado y cancelado', async () => {
  const p = await preparar();
  const r = await p.post('/start', ALTA);
  assert.equal(r.estado, 303); assert.match(r.cabeceras.location, /^https:\/\/checkout\.stripe\.com/);
  assert.equal((await p.post('/start', ALTA)).cabeceras.location, r.cabeceras.location); // doble pulsación
  const [c, ...mas] = await p.ctx.db.filas('select * from clientes'); assert.equal(mas.length, 0);
  assert.equal(c.estado, 'pendiente_pago'); assert.equal(c.email, 'owner@example.com'); assert.equal(c.zona_horaria, 'America/New_York');
  assert.deepEqual(c.perfil.tarifas, [{ servicio: 'Service call', texto: '$89, waived with repair' }]);
  const con = await p.ctx.db.filas('select * from consentimientos'); assert.deepEqual(con.map((x) => x.tipo).sort(), ['sms_dueno', 'suscripcion', 'terminos']);
  assert.match(con.find((x) => x.tipo === 'suscripcion').texto, /\$0 today.*January 11, 2027.*\$596.*\$297 every month/s);
  const d = Object.values(p.st.sesiones)[0].datos;
  assert.equal(d.mode, 'subscription'); assert.equal(d['subscription_data[trial_period_days]'], '14'); assert.equal(d.payment_method_collection, 'always'); assert.equal(d['metadata[cliente_id]'], c.id);
  assert.equal(d['line_items[0][price_data][unit_amount]'], '29700'); assert.equal(d['line_items[1][quantity]'], undefined); assert.match(d['custom_text[submit][message]'], /\$299 one-time setup/);
  assert.ok(d['custom_text[submit][message]'].length < 1200);
  assert.ok(p.peticiones.find((x) => x.herramienta.endsWith('checkout/sessions')).cabeceras['Idempotency-Key']);

  const sub = p.nueva('sub_1', c.id);
  p.falla = true; // el teléfono falla: Stripe recibe 200 igualmente
  assert.equal((await p.evento('checkout.session.completed', { mode: 'subscription', subscription: 'sub_1', metadata: { cliente_id: c.id } })).estado, 200);
  p.falla = false;
  let x = await p.cliente(c.id); assert.equal(x.estado, 'prueba'); assert.equal(x.stripe_cliente, 'cus_1'); assert.ok(x.prueba_hasta);
  assert.deepEqual(p.llamadas, [`alta:${c.id}`]);
  const item = Object.values(p.st.items)[0]; assert.equal(item.subscription, 'sub_1'); assert.equal(item.amount, '29900');
  await p.evento('customer.subscription.updated', sub); assert.equal(Object.keys(p.st.items).length, 1);
  assert.equal((await crearPago(p.ctx, c.id)).url, 'https://app.example.com/panel/billing');

  p.avanzar(11 * DIA); await p.evento('customer.subscription.trial_will_end', sub);
  const fin = (await p.correos()).find((m) => m.clave.startsWith('fin-prueba:3')); assert.match(fin.asunto, /January 11, 2027: \$596/); assert.match(fin.texto, /\/cancel\//);

  p.avanzar(3 * DIA); sub.status = 'active'; sub.items.data[0].current_period_end += 30 * 86400;
  await p.evento('invoice.paid', { id: 'in_1', parent: { subscription_details: { subscription: 'sub_1' } }, lines: { data: [{ metadata: { concepto: 'instalacion' } }] } });
  x = await p.cliente(c.id); assert.equal(x.estado, 'activo'); assert.ok(x.instalacion_pagada);

  p.avanzar(30 * DIA); sub.status = 'past_due';
  await p.evento('invoice.payment_failed', { id: 'in_2', amount_due: 29700, subscription: 'sub_1' });
  x = await p.cliente(c.id); assert.equal(x.estado, 'activo'); assert.ok(x.impago_desde); // sigue contestando
  assert.ok((await p.correos()).some((m) => m.clave === 'impago:in_2'));
  p.avanzar(6 * DIA); await tick(p.ctx, { solo: 'reconciliar-stripe', forzar: true }); assert.equal((await p.cliente(c.id)).estado, 'activo');
  p.avanzar(1 * DIA + 5); await tick(p.ctx, { solo: 'reconciliar-stripe', forzar: true }); assert.equal((await p.cliente(c.id)).estado, 'pausado');
  assert.equal(p.llamadas.at(-1), `baja:${c.id}`);

  sub.status = 'active'; await p.evento('invoice.paid', { id: 'in_2', subscription: 'sub_1' });
  x = await p.cliente(c.id); assert.equal(x.estado, 'activo'); assert.equal(x.impago_desde, null); assert.equal(p.llamadas.at(-1), `alta:${c.id}`);

  sub.status = 'canceled'; await p.evento('customer.subscription.deleted', sub);
  assert.equal((await p.cliente(c.id)).estado, 'cancelado'); assert.equal(p.llamadas.at(-1), `baja:${c.id}`);
  await p.cerrar();
});

test('impago largo: la suscripción se cierra a los 30 días', async () => {
  const p = await preparar(), id = await p.crear(), sub = p.nueva('sub_1', id); sub.status = 'past_due';
  await p.evento('customer.subscription.updated', sub); p.avanzar(8 * DIA); await tick(p.ctx, { solo: 'reconciliar-stripe', forzar: true });
  assert.equal((await p.cliente(id)).estado, 'pausado');
  p.avanzar(23 * DIA); await tick(p.ctx, { solo: 'reconciliar-stripe', forzar: true });
  assert.equal(sub.status, 'canceled'); assert.equal((await p.cliente(id)).estado, 'cancelado');
  await p.cerrar();
});

test('webhook: firma mala, caducada, repetido, fuera de orden y Stripe caído', async () => {
  const p = await preparar(), id = await p.crear('cli_a', { estado: 'pendiente_pago' }), sub = p.nueva('sub_1', id);
  assert.equal((await p.evento('customer.subscription.updated', sub, { secreto: 'otro' })).estado, 400);
  assert.equal((await p.evento('customer.subscription.updated', sub, { t: Math.floor(p.ctx.ahora() / 1000) - 301 })).estado, 400);
  assert.equal((await p.pedir('POST', '/webhooks/stripe', { cuerpo: '{}' })).estado, 400);
  assert.equal(p.peticiones.length, 0);
  // Llega primero la baja, luego un "updated" antiguo que dice trialing: manda lo que Stripe dice ahora.
  await p.evento('customer.subscription.created', sub, { id: 'evt_x' }); const n = p.peticiones.length;
  assert.equal((await p.evento('customer.subscription.created', sub, { id: 'evt_x' })).estado, 200); assert.equal(p.peticiones.length, n);
  const vieja = structuredClone(sub); sub.status = 'canceled';
  await p.evento('customer.subscription.deleted', sub); await p.evento('customer.subscription.updated', vieja);
  assert.equal((await p.cliente(id)).estado, 'cancelado'); assert.equal(Object.keys(p.st.items).length, 0);
  // Caída pasajera: 500 para que reintente, y tras cinco veces 200 y queda para la rutina.
  const otro = await p.crear('cli_b', { estado: 'pendiente_pago' }), s2 = p.nueva('sub_2', otro); p.st.caido = true;
  for (let i = 0; i < 4; i++) assert.equal((await p.evento('customer.subscription.created', s2, { id: 'evt_y' })).estado, 500);
  assert.equal((await p.evento('customer.subscription.created', s2, { id: 'evt_y' })).estado, 200);
  p.st.caido = false; p.avanzar(10); await tick(p.ctx, { solo: 'reconciliar-stripe', forzar: true });
  assert.equal((await p.cliente(otro)).estado, 'prueba');
  await p.evento('charge.dispute.created', { id: 'dp_1', amount: 29700, reason: 'fraudulent' });
  assert.equal((await p.ctx.ajuste('alertas_operador')).at(-1).clave, 'stripe:disputa:dp_1');
  await p.cerrar();
});

test('dos pagos: se cancela la segunda suscripción', async () => {
  const p = await preparar(), id = await p.crear('cli_a', { estado: 'pendiente_pago' }); p.nueva('sub_1', id); p.nueva('sub_2', id);
  await p.evento('checkout.session.completed', { mode: 'subscription', subscription: 'sub_1', metadata: { cliente_id: id } });
  await p.evento('checkout.session.completed', { mode: 'subscription', subscription: 'sub_2', metadata: { cliente_id: id } });
  assert.equal(p.st.subs.sub_2.status, 'canceled'); assert.equal((await p.cliente(id)).stripe_suscripcion, 'sub_1');
  await p.cerrar();
});

test('baja en prueba: inmediata y sin cobrar la instalación; de pago: al final del periodo y se puede deshacer', async () => {
  const p = await preparar(), id = await p.crear('cli_a', { estado: 'pendiente_pago' }), sub = p.nueva('sub_1', id);
  await p.evento('customer.subscription.created', sub); assert.equal(Object.keys(p.st.items).length, 1);
  const enlace = /https:\/\/app\.example\.com(\/cancel\/\S+)/.exec((await p.correos()).find((m) => m.clave.startsWith('bienvenida')).texto)[1];
  assert.equal((await p.pedir('GET', enlace)).estado, 200); assert.equal(sub.status, 'trialing'); // abrir no cancela
  assert.equal((await p.pedir('GET', `${enlace}x`)).estado, 404);
  assert.match((await p.post(enlace, {})).cuerpo, /subscription is cancelled/);
  assert.equal(sub.status, 'canceled'); assert.equal(Object.keys(p.st.items).length, 0); assert.equal((await p.cliente(id)).estado, 'cancelado');

  const b = await p.crear('cli_b', { estado: 'activo' }), s2 = p.nueva('sub_2', b, 0); await p.evento('customer.subscription.updated', s2);
  const { cookie } = await p.entrar(b), t = await p.csrf(cookie);
  await p.post('/panel/billing/cancel', { csrf: t }, { cookie });
  assert.equal(s2.cancel_at_period_end, true); assert.equal((await p.cliente(b)).estado, 'activo'); assert.ok((await p.cliente(b)).cancela_el);
  assert.ok((await p.correos()).some((m) => m.clave.startsWith('baja:sub_2')));
  await p.post('/panel/billing/resume', { csrf: t }, { cookie }); assert.equal(s2.cancel_at_period_end, false); assert.equal((await p.cliente(b)).cancela_el, null);
  // Con Stripe caído la baja queda pedida y la rutina la termina.
  p.st.caido = true; assert.match((await p.post('/panel/billing/cancel', { csrf: t }, { cookie })).cabeceras.location, /pending/);
  p.st.caido = false; p.avanzar(60); await tick(p.ctx, { solo: 'reconciliar-stripe', forzar: true }); assert.equal(s2.cancel_at_period_end, true);
  await p.cerrar();
});

test('quien vuelve paga ese día, sin otra prueba, y no arrastra la baja anterior', async () => {
  const p = await preparar(), id = await p.crear('cli_a', { estado: 'pendiente_pago' }), s1 = p.nueva('sub_1', id);
  await p.evento('customer.subscription.created', s1); const { cookie } = await p.entrar(id), t = await p.csrf(cookie);
  await p.post('/panel/billing/cancel', { csrf: t }, { cookie });
  assert.match((await p.pedir('GET', '/panel/billing', { cabeceras: { cookie } })).cuerpo, /charge your card \$596 today/);
  assert.match((await p.post('/panel/billing/start', { csrf: t, acepta_pago: '1' }, { cookie })).cabeceras.location, /checkout\.stripe/);
  const d = Object.values(p.st.sesiones).at(-1).datos; assert.equal(d['subscription_data[trial_period_days]'], undefined); assert.equal(d['line_items[1][price_data][unit_amount]'], '29900');
  p.nueva('sub_9', id, 0); await p.evento('checkout.session.completed', { mode: 'subscription', subscription: 'sub_9', payment_status: 'paid', metadata: { cliente_id: id, instalacion: 'ahora' } });
  p.avanzar(60); await tick(p.ctx, { solo: 'reconciliar-stripe', forzar: true });
  const c = await p.cliente(id); assert.equal(c.estado, 'activo'); assert.ok(c.instalacion_pagada); assert.equal(p.st.subs.sub_9.status, 'active');
  assert.equal((await p.post('/start', ALTA)).estado, 409); // mismo teléfono: ya tiene cuenta
  await p.cerrar();
});

test('alta: errores, trampa, límite y freno', async () => {
  const p = await preparar();
  const r = await p.post('/start', { negocio: '"><script>alert(1)</script>', tarifas: 'x', emergencias: 'si' });
  assert.equal(r.estado, 422); assert.doesNotMatch(r.cuerpo, /<script>/); assert.match(r.cuerpo, /Tick this box to accept the subscription terms/);
  assert.equal((await p.post('/start', { ...ALTA, acepta_pago: '' })).estado, 422);
  assert.equal((await p.post('/start', { ...ALTA, website2: 'x' })).cabeceras.location, '/');
  assert.equal((await p.ctx.db.filas('select 1 as x from clientes')).length, 0);
  await p.post('/start', { ...ALTA, sms_ok: '', telefono_dueno: '', intento: 'b'.repeat(32), ciudades: 'El Paso', zips: '79901', estado_us: 'TX' });
  const c = await p.ctx.db.una('select * from clientes'); assert.equal(c.telefono_dueno, null); assert.equal(c.zona_horaria, 'America/Denver');
  let u; for (let i = 0; i < 9; i++) u = await p.post('/start', { ...ALTA, intento: `${i}`.repeat(32), email: `a${i}@example.com` });
  assert.equal(u.estado, 429);
  await p.ctx.fijarAjuste('freno_altas', true); assert.equal((await p.pedir('GET', '/start')).estado, 503);
  await p.cerrar();
});

test('alta a medias: un solo recordatorio, y un pago cuyo aviso se perdió se recupera', async () => {
  const p = await preparar(); await p.post('/start', ALTA); await p.post('/start', { ...ALTA, intento: 'c'.repeat(32) });
  p.avanzar(240); for (let i = 0; i < 3; i++) { await tick(p.ctx, { solo: 'reconciliar-stripe', forzar: true }); p.avanzar(60); }
  const m = (await p.correos()).filter((x) => x.clave.startsWith('alta-a-medias')); assert.equal(m.length, 1);
  const url = /https:\/\/app\.example\.com(\/start\/resume\/\S+)/.exec(m[0].texto)[1];
  assert.equal((await p.pedir('GET', url)).estado, 200); assert.match((await p.post(url, { acepta_pago: '1' })).cabeceras.location, /checkout/);
  const c = await p.ctx.db.una('select * from clientes where stripe_sesion is not null limit 1'); p.nueva('sub_1', c.id);
  Object.assign(p.st.sesiones[c.stripe_sesion], { status: 'complete', mode: 'subscription', subscription: 'sub_1', metadata: { cliente_id: c.id } });
  await tick(p.ctx, { solo: 'reconciliar-stripe', forzar: true }); assert.equal((await p.cliente(c.id)).estado, 'prueba');
  p.avanzar(40 * DIA); await tick(p.ctx, { solo: 'limpiar-sesiones', forzar: true }); assert.equal((await p.ctx.db.filas('select 1 as x from clientes')).length, 1);
  await p.cerrar();
});

test('panel: enlace de un solo uso, 15 minutos, sin guardar la llave', async () => {
  const p = await preparar(), id = await p.crear();
  assert.match((await p.pedir('GET', '/panel')).cuerpo, /Sign in/);
  const si = await p.post('/panel/login', { email: `${id}@example.com` }), no = await p.post('/panel/login', { email: 'nadie@example.com' });
  assert.equal(si.cuerpo.replace(`${id}@example.com`, ''), no.cuerpo.replace('nadie@example.com', '')); // no revela quién tiene cuenta
  const enviado = p.peticiones.find((x) => x.herramienta === 'POST api.resend.com/emails'), ruta = /app\.example\.com(\/panel\/login\/[\w-]+)/.exec(enviado.cuerpo.text)[1], token = ruta.split('/').at(-1);
  assert.doesNotMatch(JSON.stringify(await p.ctx.db.filas('select * from avisos')), new RegExp(token)); assert.ok(await p.ctx.db.una('select 1 as x from accesos where hash=$1', [hash(token)]));
  assert.equal((await p.pedir('GET', ruta)).estado, 200); assert.equal((await p.pedir('GET', ruta)).estado, 200); // un antivirus no lo gasta
  const r = await p.pedir('POST', ruta); assert.match(r.cabeceras['set-cookie'], /^__Host-panel=.*HttpOnly; Secure; SameSite=Lax/);
  assert.equal((await p.pedir('POST', ruta)).estado, 410);
  const cookie = r.cabeceras['set-cookie'].split(';')[0];
  assert.match((await p.pedir('GET', '/panel', { cabeceras: { cookie } })).cuerpo, /Example Plumbing/);
  assert.doesNotMatch((await p.pedir('GET', '/panel', { cabeceras: { cookie: `${cookie}a` } })).cuerpo, /Example Plumbing/);
  const tarde = new URL(await enlacePanel(p.ctx, id)).pathname; p.avanzar(16); assert.equal((await p.pedir('POST', tarde)).estado, 410);
  await p.post('/panel/logout', { csrf: await p.csrf(cookie) }, { cookie }); assert.doesNotMatch((await p.pedir('GET', '/panel', { cabeceras: { cookie } })).cuerpo, /Example Plumbing/);
  await p.cerrar();
});

async function conDatos(p, id) {
  const x = (s) => `${s}_${id}`, f = (q, v) => p.ctx.db.filas(q, v);
  await f(`insert into lineas (id, cliente_id, agente_id, numero, estado) values ($1,$2,$3,'+18135550199','activa')`, [x('lin'), id, x('ag')]);
  await f(`insert into llamadas (id, linea_id, cliente_id, de, duracion_s, resumen, transcripcion, creado) values ($1,$2,$3,'+18135550150',95,$4,$5,$6)`, [x('lla'), x('lin'), id, `<b>resumen ${id}</b>`, JSON.stringify([{ quien: 'caller', texto: '<img src=x onerror=alert(1)>' }]), p.ctx.ahora()]);
  await f(`insert into recados (id, cliente_id, urgente, nombre, motivo) values ($1,$2,true,'<script>x</script>',$3)`, [x('rec'), id, `recado ${id}`]);
  await f(`insert into citas (id, cliente_id, nombre, telefono, inicio, fin) values ($1,$2,'Dana','+18135550150','2026-12-30T15:00:00Z','2026-12-30T17:00:00Z')`, [x('cit'), id]);
}

test('panel: aislamiento entre clientes, CSRF y HTML escapado', async () => {
  const p = await preparar(), a = await p.crear('cli_a'), b = await p.crear('cli_b'); await conDatos(p, a); await conDatos(p, b);
  const { cookie } = await p.entrar(a), t = await p.csrf(cookie), ver = (u) => p.pedir('GET', u, { cabeceras: { cookie } });
  for (const u of ['/panel', '/panel/calls', '/panel/messages', '/panel/appointments', '/panel/settings', '/panel/line', '/panel/billing', '/panel/account', '/panel/account/export', '/panel/calls/lla_cli_a']) {
    const r = await ver(u); assert.equal(r.estado, 200, u); assert.doesNotMatch(r.cuerpo, /cli_b/, u); assert.equal(r.cabeceras['cache-control'], 'no-store');
    if (u !== '/panel/account/export') assert.doesNotMatch(r.cuerpo, /<script>|<img src=x|<b>resumen/, u);
  }
  assert.equal((await ver('/panel/calls/lla_cli_b')).estado, 404);
  assert.equal((await p.post('/panel/messages/rec_cli_b', { csrf: t, atendido: '1' }, { cookie })).estado, 404);
  assert.equal((await p.post('/panel/appointments/cit_cli_b', { csrf: t, hacer: 'cancelar' }, { cookie })).estado, 404);
  assert.equal((await p.ctx.db.una(`select estado from citas where id='cit_cli_b'`)).estado, 'solicitada');
  const deB = await p.csrf((await p.entrar(b)).cookie);
  for (const u of ['/panel/messages/rec_cli_a', '/panel/billing/cancel', '/panel/settings', '/panel/account/delete', '/panel/logout']) for (const csrf of ['', deB]) assert.equal((await p.post(u, { csrf, atendido: '1' }, { cookie })).estado, 403, u);
  assert.equal((await p.ctx.db.una(`select atendido from recados where id='rec_cli_a'`)).atendido, false);
  assert.equal((await p.post('/panel/messages/rec_cli_a', { csrf: t, atendido: '1' }, { cookie })).estado, 303);
  await p.cerrar();
});

test('panel: la cita avisa por SMS solo a quien aceptó; ajustes llegan a la voz; borrar limpia todo', async () => {
  const p = await preparar({}), id = await p.crear(); await conDatos(p, id);
  p.nueva('sub_1', id); await p.evento('customer.subscription.created', p.st.subs.sub_1);
  const { cookie } = await p.entrar(id), t = await p.csrf(cookie), avisos = () => p.ctx.db.filas(`select * from avisos where clave like 'cita:%:panel:%'`);
  assert.match((await p.post('/panel/appointments/cit_cli_a', { csrf: t, hacer: 'confirmar' }, { cookie })).cabeceras.location, /sms=no/); assert.equal((await avisos()).length, 0);
  await p.ctx.db.filas(`insert into avisos (id, clave, canal, para, texto, cliente_id) values ('av1','cita:cit_cli_a:cliente','sms','+18135550150','x',$1)`, [id]);
  assert.match((await p.post('/panel/appointments/cit_cli_a', { csrf: t, hacer: 'cancelar' }, { cookie })).cabeceras.location, /sms=si/);
  const [a] = await avisos(); assert.match(a.texto, /Example Plumbing: your visit on Wednesday, December 30, 10:00 AM to 12:00 PM is cancelled/);
  const g = await p.post('/panel/settings', { ...ALTA, csrf: t, zona: 'America/Chicago', modo_agenda: 'confirmada', transferir: '1' }, { cookie }); assert.match(g.cabeceras.location, /saved=1/);
  const c = await p.cliente(id); assert.equal(c.perfil.modo_agenda, 'confirmada'); assert.equal(c.zona_horaria, 'America/Chicago'); assert.equal(p.llamadas.at(-1), `perfil:${id}`);
  assert.equal((await p.post('/panel/settings', { ...ALTA, csrf: t, sms_ok: '' }, { cookie })).estado, 422);
  assert.equal((await p.post('/panel/account/delete', { csrf: t, confirma: 'no' }, { cookie })).estado, 422);
  assert.equal((await p.post('/panel/account/delete', { csrf: t, confirma: 'delete' }, { cookie })).estado, 200);
  const d = await p.cliente(id); assert.equal(d.estado, 'cancelado'); assert.equal(d.nombre_negocio, 'Deleted account'); assert.equal(p.st.subs.sub_1.status, 'canceled');
  for (const tabla of ['llamadas', 'recados', 'citas', 'sesiones']) assert.equal((await p.ctx.db.filas(`select 1 as x from ${tabla} where cliente_id=$1`, [id])).length, 0, tabla);
  assert.ok((await p.ctx.db.filas('select 1 as x from avisos where cliente_id=$1', [id])).length === 0);
  await p.cerrar();
});

test('público: portada, legales, mapa y demostración de un posible cliente', async () => {
  const p = await preparar();
  for (const u of ['/', '/start', '/terms', '/privacy', '/ai-disclosure', '/estilo.css', '/robots.txt', '/sitemap.xml']) assert.equal((await p.pedir('GET', u)).estado, 200, u);
  assert.doesNotMatch((await p.pedir('GET', '/')).cuerpo, /demo line/);
  vecinos.numeroDemo = async () => ({ numero: '+18135550100' }); assert.match((await p.pedir('GET', '/')).cuerpo, /\(813\) 555-0100/);
  assert.equal((await p.pedir('GET', '/demo/nada')).estado, 404);
  await p.ctx.db.filas(`insert into leads (id, clave, empresa) values ('lead_1','k','x')`);
  vecinos.leadPorToken = async (_, t) => (t === 'tok' ? { id: 'lead_1', empresa: '<i>Example Air</i>', codigo_demo: '123456', email: 'pat@example.com', perfil_demo: { oficio: 'hvac', servicios: ['AC repair'], zona: { ciudades: ['Tampa'] } } } : null);
  const d = await p.pedir('GET', '/demo/tok'); assert.match(d.cuerpo, /123456/); assert.match(d.cuerpo, /noindex/); assert.doesNotMatch(d.cuerpo, /<i>Example/); assert.match(d.cuerpo, /\/start\?lead=tok/);
  await p.pedir('GET', '/demo/tok'); assert.equal((await p.ctx.db.filas(`select 1 as x from visitas where tipo='demo_web'`)).length, 1);
  assert.equal((await p.post('/demo/tok', { email: 'mal' })).estado, 422);
  await p.post('/demo/tok', { email: 'pat@example.com', nota: 'hi', ok: '1' }); assert.equal(p.llamadas.at(-1).origen, 'demo_web');
  assert.match((await p.pedir('GET', '/start?lead=tok')).cuerpo, /value="pat@example.com"/);
  assert.match(pagina({ titulo: 'T', descripcion: 'D', cuerpo: '<p>x</p>', indexar: true, ruta: '/guides' }), /<link rel="canonical" href="[^"]+\/guides">/);
  await p.cerrar();
});

test('quien vuelve paga el precio que se le enseña y recibe una página de pago nueva', async () => {
  const p = await preparar({ env: { PRECIO_MENSUAL_USD: '347' } }), id = await p.crear('cli_v', { estado: 'pendiente_pago' });
  const u1 = (await crearPago(p.ctx, id)).url, sub = p.nueva('sub_v', id, 0);
  await p.evento('customer.subscription.updated', sub); p.avanzar(60); sub.status = 'canceled'; await p.evento('customer.subscription.deleted', sub);
  await p.ctx.db.filas('update clientes set precio_centimos=29700 where id=$1', [id]); p.avanzar(60);
  assert.match(terminosOferta(p.ctx, await p.cliente(id)).resumen, /\$347 every month/);
  assert.notEqual((await crearPago(p.ctx, id)).url, u1);
  assert.equal(Object.values(p.st.sesiones).at(-1).datos['line_items[0][price_data][unit_amount]'], '34700');
  await p.cerrar();
});

test('dos eventos de Stripe a la vez: la instalación queda pagada', async () => {
  const p = await preparar(), id = await p.crear(), sub = p.nueva('sub_1', id);
  await p.evento('customer.subscription.created', sub); sub.status = 'past_due'; await p.evento('customer.subscription.updated', sub);
  p.avanzar(8 * 1440); await tick(p.ctx, { solo: 'reconciliar-stripe', forzar: true }); sub.status = 'active';
  await Promise.all([p.evento('customer.subscription.updated', sub), p.evento('invoice.paid', { id: 'in_1', subscription: 'sub_1', lines: { data: [{ metadata: { concepto: 'instalacion' } }] } })]);
  const c = await p.cliente(id); assert.equal(c.estado, 'activo'); assert.ok(c.instalacion_pagada);
  await p.cerrar();
});
