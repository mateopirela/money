// Pregunta las claves una vez, crea en Stripe y Resend lo que haga falta y escribe un archivo de variables por producto.
// Nunca enseña una clave. Se puede repetir: lo que ya existe se conserva. Lo que falte deja esa función apagada.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

export const CAMPOS = [
  ['DOMINIO', 'Dominio, sin https ni www', /^(?=.{4,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/],
  ['CORREO_DUENO', 'Tu correo, para avisos', /^[^\s@]+@[^\s@]+\.[^\s@]+$/],
  ['NOMBRE_LEGAL', 'Nombre legal de quien vende (persona o empresa)', /\S{2}/],
  ['DIRECCION_POSTAL', 'Dirección postal (sale en los correos)', /.{8}/],
  ['TREG_TOKEN', 'Token de equipo de treg', /^\S{10,}$/, true],
  ['ANTHROPIC_API_KEY', 'Clave de la API de Claude', /^sk-ant-\S+$/, true],
  ['RESEND_API_KEY', 'Clave de Resend con «Full access»', /^re_\S+$/, true],
  ['STRIPE_SECRET_KEY', 'Clave secreta de Stripe (sk_test_… para probar, sk_live_… para cobrar)', /^(sk|rk)_(test|live)_\S+$/, true],
];
const V = '2026-12-16.endive';
const comun = ['checkout.session.completed', 'invoice.paid', 'invoice.payment_failed', 'customer.subscription.updated', 'customer.subscription.deleted'];
export const AVISOS_STRIPE = {
  informe: { sub: 'visibility', path: '/webhooks/stripe', version: V, events: [...comun, 'checkout.session.async_payment_succeeded', 'charge.refunded', 'charge.dispute.created'] },
  recepcionista: { sub: 'phone', path: '/webhooks/stripe', version: '2025-03-31.basil', events: [...comun, 'customer.subscription.created', 'customer.subscription.paused', 'customer.subscription.resumed', 'customer.subscription.trial_will_end', 'charge.dispute.created'] },
  anuncios: { sub: 'ads', path: '/stripe/webhook', version: V, events: [...comun, 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed', 'checkout.session.expired', 'refund.failed', 'charge.refunded', 'charge.dispute.created', 'charge.dispute.closed'] },
  lista: { sub: 'leads', path: '/stripe/webhook', version: V, events: [...comun, 'checkout.session.expired', 'charge.refunded', 'charge.dispute.created'] },
  vigilancia: { sub: 'rivals', path: '/api/stripe/webhook', version: V, events: comun },
};
const PRECIOS = { STRIPE_PRICE_STANDARD: ['money_rivals_standard', 19900, 'Rival Monday'], STRIPE_PRICE_BUNDLE: ['money_rivals_bundle', 14900, 'Rival Monday (ads customers)'] };

const form = (o, p = '', out = new URLSearchParams()) => {
  for (const [k, v] of Object.entries(o)) typeof v === 'object' ? form(v, p ? `${p}[${k}]` : k, out) : out.append(p ? `${p}[${k}]` : k, String(v));
  return out;
};
async function pedir(f, url, key, { method = 'GET', body, headers = {} } = {}) {
  const r = await f(url, { method, headers: { authorization: `Bearer ${key}`, ...headers }, body, signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${new URL(url).host} respondió ${r.status}: ${String(j.error?.message ?? j.message ?? '').slice(0, 160)}`);
  return j;
}

/** Avisos de pago, precios y portal. Todo por modo: probar y cobrar de verdad no comparten nada. */
export async function prepararStripe(c, g, f = fetch) {
  const key = c.STRIPE_SECRET_KEY, modo = /_live_/.test(key) ? 'live' : 'test';
  const s = (method, path, params) => pedir(f, `https://api.stripe.com/v1/${path}${method === 'GET' && params ? `?${form(params)}` : ''}`, key,
    { method, headers: { 'stripe-version': V, 'content-type': 'application/x-www-form-urlencoded' }, body: method === 'POST' ? form(params).toString() : undefined });
  const mem = ((g.stripe ??= {})[`${modo}:${c.DOMINIO}`] ??= { secretos: {} });
  const existentes = (await s('GET', 'webhook_endpoints', { limit: 100 })).data;
  for (const [name, a] of Object.entries(AVISOS_STRIPE)) {
    const url = `https://${a.sub}.${c.DOMINIO}${a.path}`, mine = existentes.filter((w) => w.url === url);
    if (mine.some((w) => w.id === mem.secretos[name]?.id)) continue;
    // Stripe solo enseña el secreto al crearlo: uno nuestro cuyo secreto se perdió no sirve y se sustituye.
    const w = await s('POST', 'webhook_endpoints', { url, enabled_events: a.events, api_version: a.version, metadata: { creado_por: 'money' } });
    mem.secretos[name] = { id: w.id, secret: w.secret };
    for (const old of mine.filter((x) => x.metadata?.creado_por === 'money')) await s('DELETE', `webhook_endpoints/${old.id}`);
  }
  for (const [name, [lookup, amount, title]] of Object.entries(PRECIOS)) {
    const found = (await s('GET', 'prices', { lookup_keys: [lookup], active: true, limit: 1 })).data[0];
    mem[name] = (found ?? await s('POST', 'prices', { currency: 'usd', unit_amount: amount, recurring: { interval: 'month' }, lookup_key: lookup, product_data: { name: title } })).id;
  }
  const portal = async (sub) => (await s('POST', 'billing_portal/configurations', {
    business_profile: { privacy_policy_url: `https://${sub}.${c.DOMINIO}/privacy`, terms_of_service_url: `https://${sub}.${c.DOMINIO}/terms` },
    features: { invoice_history: { enabled: true }, payment_method_update: { enabled: true }, customer_update: { enabled: true, allowed_updates: ['address', 'tax_id'] }, subscription_cancel: { enabled: true, mode: 'at_period_end' } },
  })).id;
  mem.portalAnuncios ??= await portal('ads');
  mem.portalLista ??= await portal('leads');
  return mem;
}

/** Dominio de envío y recepción, y un aviso único. Devuelve los registros DNS que falten por comprobar. */
export async function prepararResend(c, g, f = fetch) {
  const r = (method, path, body) => pedir(f, `https://api.resend.com${path}`, c.RESEND_API_KEY, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const mem = ((g.resend ??= {})[c.DOMINIO] ??= {});
  const found = (await r('GET', '/domains')).data.find((d) => d.name === c.DOMINIO);
  const id = found?.id ?? (await r('POST', '/domains', { name: c.DOMINIO, capabilities: { sending: 'enabled', receiving: 'enabled' } })).id;
  let d = await r('GET', `/domains/${id}`);
  if (d.status !== 'verified') { await r('POST', `/domains/${id}/verify`).catch(() => {}); d = await r('GET', `/domains/${id}`); }
  const endpoint = `https://${c.DOMINIO}/avisos/resend`;
  const hooks = (await r('GET', '/webhooks')).data.filter((w) => w.endpoint === endpoint);
  if (!hooks.some((w) => w.id === mem.id)) {
    for (const w of hooks) await r('DELETE', `/webhooks/${w.id}`); // antes de crear: el plan gratuito solo admite uno
    const w = await r('POST', '/webhooks', { endpoint, events: ['email.received', 'email.delivered', 'email.bounced', 'email.complained', 'email.failed', 'email.suppressed'] });
    Object.assign(mem, { id: w.id, secret: w.signing_secret });
  }
  return { verificado: d.status === 'verified', dns: (d.records ?? []).filter((x) => x.status !== 'verified') };
}

/** Variables de cada producto. La captación en frío queda apagada siempre: encenderla es otra decisión. */
export function variables(c, g) {
  const D = c.DOMINIO, S = g.secretos, st = c.STRIPE_SECRET_KEY ? g.stripe?.[`${/_live_/.test(c.STRIPE_SECRET_KEY) ? 'live' : 'test'}:${D}`] : null;
  const stripe = (name) => (st ? { STRIPE_SECRET_KEY: c.STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET: st.secretos[name].secret } : {});
  const rs = c.RESEND_API_KEY ? g.resend?.[D]?.secret : '';
  const claude = { ANTHROPIC_API_KEY: c.ANTHROPIC_API_KEY }, treg = { TREG_TOKEN: c.TREG_TOKEN }, resend = { RESEND_API_KEY: c.RESEND_API_KEY };
  const de = (name, box) => `${name} <${box}@${D}>`;
  return {
    informe: { NODE_ENV: 'production', PORT: 8080, BASE_URL: `https://visibility.${D}`, ENCRYPTION_KEY: S.informe, DB_PATH: '/data/app.sqlite', TRUSTED_PROXIES: 1, ...treg, ...claude, ...stripe('informe'),
      SENDER_NAME: c.NOMBRE_LEGAL, POSTAL_ADDRESS: c.DIRECCION_POSTAL, OWNER_EMAIL: c.CORREO_DUENO, SUPPORT_EMAIL: `visibility@${D}`, OUTREACH_ENABLED: 'false',
      // Puerto 2465: muchos alojamientos cierran el 465 y el 587. Resend solo para clientes; prohíbe el correo en frío.
      ...(c.RESEND_API_KEY ? { MAIL_FROM: `visibility@${D}`, SMTP_URL: `smtps://resend:${encodeURIComponent(c.RESEND_API_KEY)}@smtp.resend.com:2465` } : {}) },
    recepcionista: { URL_PUBLICA: `https://phone.${D}`, DATABASE_URL: `postgres://money:${S.postgres}@postgres:5432/money`, SECRETO_APP: S.recepcionista, CRON_SECRET: S.cronRecepcionista, OPERADOR_TOKEN: S.operador, ...treg, ...claude, ...resend,
      RESEND_WEBHOOK_SECRET: rs, CORREO_SERVICIO: c.RESEND_API_KEY ? de('Afterhours Desk', 'phone') : '', CORREO_DUENO: c.CORREO_DUENO, DIRECCION_POSTAL: c.DIRECCION_POSTAL, RAZON_SOCIAL: c.NOMBRE_LEGAL, ...stripe('recepcionista') },
    anuncios: { DATA_DIR: '/data', PORT: 8080, PUBLIC_URL: `https://ads.${D}`, APP_SECRET: S.anuncios, TRUST_PROXY_HOPS: 1, ...treg, ...claude, ...resend, MAIL_FROM: c.RESEND_API_KEY ? de('Ads From Reviews', 'ads') : '',
      SITE_NAME: 'Ads From Reviews', BUSINESS_NAME: c.NOMBRE_LEGAL, POSTAL_ADDRESS: c.DIRECCION_POSTAL, COMPETITOR_WATCH_URL: `https://rivals.${D}/ads-clients?code=${S.socio}`, OUTREACH_ENABLED: 'false', ...stripe('anuncios'), STRIPE_PORTAL_CONFIG: st?.portalAnuncios },
    lista: { SITE_URL: `https://leads.${D}`, LSE_SECRET: S.lista, LSE_SQLITE: '/data/lista.sqlite', ...treg, ...claude, ...resend, MAIL_FROM: c.RESEND_API_KEY ? de('Opening Signals', 'leads') : '', CONTACT_EMAIL: c.RESEND_API_KEY ? `leads@${D}` : '',
      POSTAL_ADDRESS: c.DIRECCION_POSTAL, OPERATOR_NAME: c.NOMBRE_LEGAL, ...stripe('lista'), STRIPE_PORTAL_CONFIG: st?.portalLista },
    vigilancia: { BASE_URL: `https://rivals.${D}`, PORT: 8787, APP_SECRET: S.vigilancia, CRON_SECRET: S.cronVigilancia, TRUST_PROXY: 'true', ...treg, ...claude, ...resend, POSTAL_ADDRESS: c.DIRECCION_POSTAL,
      EMAIL_FROM: c.RESEND_API_KEY ? de('Rival Monday', 'rivals') : '', EMAIL_REPLY_TO: c.RESEND_API_KEY ? `rivals@${D}` : '', EMAIL_WEBHOOK_SECRET: rs, OWNER_ALERT_EMAIL: c.CORREO_DUENO, PARTNER_CODES: S.socio, OUTREACH_ENABLED: 'false',
      ...stripe('vigilancia'), STRIPE_PRICE_STANDARD: st?.STRIPE_PRICE_STANDARD, STRIPE_PRICE_BUNDLE: st?.STRIPE_PRICE_BUNDLE },
    portero: { DOMINIO: D, ...resend, RESEND_WEBHOOK_SECRET: rs, CORREO_DUENO: c.CORREO_DUENO, CRON_RECEPCIONISTA: S.cronRecepcionista, CRON_VIGILANCIA: S.cronVigilancia },
    postgres: { POSTGRES_USER: 'money', POSTGRES_DB: 'money', POSTGRES_PASSWORD: S.postgres },
  };
}

const leer = (p, d) => (existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : d);
function guardar(p, text) { const t = `${p}.tmp`; writeFileSync(t, text, { mode: 0o600 }); chmodSync(t, 0o600); renameSync(t, p); }
export function secretos(g) {
  g.secretos ??= {};
  for (const k of ['informe', 'recepcionista', 'anuncios', 'lista', 'vigilancia', 'postgres', 'operador', 'cronRecepcionista', 'cronVigilancia']) g.secretos[k] ??= randomBytes(32).toString('hex');
  g.secretos.socio ??= randomBytes(5).toString('hex');
  return g;
}

async function preguntar(c) {
  let mute = false;
  const out = new Writable({ write(b, e, cb) { if (!mute) process.stdout.write(b, e); cb(); } });
  const rl = createInterface({ input: process.stdin, output: out, terminal: true });
  console.log('\nPulsa Intro para dejar un dato como está o para más tarde. Las claves no se ven al pegarlas.\n');
  for (const [k, label, ok, secret] of CAMPOS) {
    for (;;) {
      process.stdout.write(`${label}${c[k] ? (secret ? ' [ya guardada]' : ` [${c[k]}]`) : ''}:\n`);
      mute = Boolean(secret);
      let v = (await rl.question('> ')).trim();
      mute = false; if (secret) process.stdout.write('\n');
      if (k === 'DOMINIO') v = v.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
      if (!v) { if (k === 'DOMINIO' && !c[k]) { console.log('El dominio hace falta para empezar.'); continue; } break; }
      if (ok.test(v) && !/[\r\n]/.test(v)) { c[k] = v; break; }
      console.log('No tiene el formato esperado. Prueba otra vez.');
    }
  }
  rl.close();
}

async function main() {
  const dir = process.env.DATOS || '/etc/money', auto = process.argv.includes('--sin-preguntas');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const pc = join(dir, 'claves.json'), pg = join(dir, 'generado.json');
  const c = leer(pc, {}), g = secretos(leer(pg, {}));
  // La primera publicación automática trae el dominio en el entorno; uno ya guardado manda.
  if (!c.DOMINIO && CAMPOS[0][2].test(process.env.DOMINIO ?? '')) c.DOMINIO = process.env.DOMINIO;
  if (!auto) await preguntar(c);
  if (!c.DOMINIO) { console.log('Falta el dominio.'); process.exitCode = 1; return; }
  guardar(pc, JSON.stringify(c, null, 1)); guardar(pg, JSON.stringify(g, null, 1));
  let bad = false;
  const paso = async (name, on, fn) => {
    if (!on) { console.log(`PENDIENTE  ${name}`); return; }
    try { console.log(`BIEN       ${name}${await fn() ?? ''}`); } catch (e) { bad = true; console.log(`FALLA      ${name}: ${e.message}`); }
    guardar(pg, JSON.stringify(g, null, 1)); // también si se cortó a medias: los secretos solo se ven una vez
  };
  if (!auto) {
    let dns = [];
    await paso('Stripe', c.STRIPE_SECRET_KEY, async () => { await prepararStripe(c, g); return /_live_/.test(c.STRIPE_SECRET_KEY) ? ' (cobros reales)' : ' (modo de prueba)'; });
    await paso('Resend', c.RESEND_API_KEY, async () => { const r = await prepararResend(c, g); dns = r.dns; return r.verificado ? ' (dominio verificado)' : ' (falta verificar el dominio)'; });
    if (dns.length) {
      console.log('\nRegistros DNS que Resend espera (en Resend, Domains, «Auto configure» los pone solo si el dominio está en Cloudflare):');
      for (const r of dns) console.log(`  ${r.type}  ${r.name}  ${r.value}${r.priority !== undefined ? `  prioridad ${r.priority}` : ''}`);
    }
    for (const [name, k] of [['treg', 'TREG_TOKEN'], ['Claude', 'ANTHROPIC_API_KEY'], ['Nombre legal', 'NOMBRE_LEGAL'], ['Dirección postal', 'DIRECCION_POSTAL'], ['Correo de avisos', 'CORREO_DUENO']]) console.log(`${c[k] ? 'GUARDADO  ' : 'PENDIENTE '} ${name}`);
  }
  // Si Stripe falló antes de crear sus avisos, los productos arrancan sin cobro en vez de no arrancar.
  const st = c.STRIPE_SECRET_KEY && g.stripe?.[`${/_live_/.test(c.STRIPE_SECRET_KEY) ? 'live' : 'test'}:${c.DOMINIO}`];
  const listo = st && Object.keys(AVISOS_STRIPE).every((k) => st.secretos[k]);
  for (const [name, vars] of Object.entries(variables(listo ? c : { ...c, STRIPE_SECRET_KEY: '' }, g))) {
    guardar(join(dir, `${name}.env`), `${Object.entries(vars).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${v}`).join('\n')}\n`);
  }
  guardar(join(dir, 'compose.env'), `DOMINIO=${c.DOMINIO}\nDATOS=${process.env.DATOS_FUERA || dir}\n`);
  if (bad) console.log('\nLo que falla queda apagado; lo demás se publica igual.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
