import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { get, logEvent } from '../db.mjs';
import { PRICES } from '../config.mjs';
import { normalizeVertical } from '../questions.mjs';
import { ownDomain, stateCode, sameCompany, FREEMAIL, EMAIL, normEmail } from '../acquire/util.mjs';
import { dep, parse } from './deps.mjs';
import { esc } from './html.mjs';
import * as pages from './pages.mjs';
import { accountPage, accountAction, customerByToken } from './account.mjs';
import { createCheckout, handleStripeEvent } from './fulfill.mjs';
import { requestCheck, getCheck } from './check.mjs';
import { HttpError, clientIp, createLimiter, csrfOk, csrfToken, headersFor, readBody, readForm, sameOrigin, seal, unseal } from './security.mjs';

const MIN = 60_000, HOUR = 60 * MIN;
const asset = (name, type) => { const body = readFileSync(new URL(`./assets/${name}`, import.meta.url)); return { body, type, tag: createHash('sha256').update(body).digest('hex').slice(0, 12) }; };
const ASSETS = { 'site.css': asset('site.css', 'text/css; charset=utf-8'), 'icon.svg': asset('icon.svg', 'image/svg+xml'), 'font.woff2': asset('font.woff2', 'font/woff2'), 'scene.js': asset('scene.js', 'text/javascript; charset=utf-8'), 'city.webp': asset('city.webp', 'image/webp'), 'citym.webp': asset('citym.webp', 'image/webp') };
const CSS = `/assets/site.css?v=${ASSETS['site.css'].tag}`, SCENE = `/assets/scene.js?v=${ASSETS['scene.js'].tag}`;

// ---------- Validación ----------

const one = (s, max) => String(s || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
function website(s) {
  const v = one(s, 300);
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    if (u.username || u.password || u.port || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname)) return null;
    return `${u.origin}${u.pathname}`;
  } catch { return null; }
}
/** Ciudad y servicio acaban dentro de una pregunta a la IA: solo letras y signos normales. */
export function readBusiness(f) {
  const v = { name: one(f.name, 120), city: one(f.city, 80), state: stateCode(one(f.state, 30)) || '', website: website(f.website), vertical: normalizeVertical(one(f.vertical, 60)) };
  const errors = {};
  if (v.name.length < 2 || !/\p{L}/u.test(v.name) || /[<>{}]/.test(v.name)) errors.name = 'Enter the business name.';
  if (!/^\p{L}[\p{L} .'’-]{1,79}$/u.test(v.city)) errors.city = 'Enter the city, without the state.';
  if (!v.state) errors.state = 'Choose a state.';
  if (!v.website) errors.website = 'Enter the website, such as example.com.';
  if (!/^\p{L}[\p{L}\d &'’/-]{2,59}$/u.test(v.vertical)) errors.vertical = 'Enter a service in a few words, such as “dental implants”.';
  return { v, errors };
}

const maskEmail = (e) => { const [a, d] = e.split('@'); return `${a.slice(0, 1)}***@${d}`; };

// ---------- Aplicación ----------

export function createApp(ctx) {
  const allow = createLimiter(ctx);

  function send(req, res, status, body, headers = {}, opts) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
    res.writeHead(status, { ...headersFor(ctx, opts), 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': buf.length, ...headers });
    res.end(req.method === 'HEAD' ? undefined : buf);
  }
  const show = (req, res, page, { status = 200, cache } = {}) => send(req, res, status, pages.layout(ctx, { ...page, cssHref: CSS, sceneHref: SCENE }), {
    ...(cache ? { 'Cache-Control': `public, max-age=${cache}` } : {}), ...(page.index ? {} : { 'X-Robots-Tag': 'noindex, nofollow' }),
  }, { script: page.script });
  const redirect = (req, res, to) => send(req, res, 303, '', { Location: to });
  const say = (req, res, status, title, text) => show(req, res, { path: '', title, body: pages.message(title, text) }, { status });
  const missing = (req, res) => say(req, res, 404, 'Page not found', 'The address may be incomplete. If it came from an email, open the link from there again.');
  const limit = (req, name, max, win) => { if (!allow(`${name}:${clientIp(ctx, req)}`, max, win)) throw new HttpError(429, 'demasiadas peticiones'); };

  /** Lee y comprueba un formulario propio. */
  async function form(req, scope, { max = 20 } = {}) {
    if (!sameOrigin(ctx, req)) throw new HttpError(403, 'origen ajeno');
    limit(req, scope.split(':')[0], max, HOUR);
    const f = await readForm(req);
    return { f, valid: csrfOk(ctx, scope, f.csrf) };
  }
  const EXPIRED = 'This page was open for too long. Please send it again.';

  const sampleReport = (token) => {
    if (!/^[\w-]{24}$/.test(token || '')) return null;
    const r = get(ctx.db, 'SELECT * FROM reports WHERE token=?', token);
    return r && r.business_id ? { report: r, business: get(ctx.db, 'SELECT * FROM businesses WHERE id=?', r.business_id) } : null;
  };

  const ROUTES = [
    ['GET', /^\/$/, (req, res) => show(req, res, pages.home(ctx), { cache: 300 })],
    ['GET', /^\/healthz$/, (req, res) => { get(ctx.db, 'SELECT 1'); send(req, res, 200, '{"ok":true}', { 'Content-Type': 'application/json' }); }],
    ['GET', /^\/privacy$/, (req, res) => show(req, res, pages.privacyPage(ctx), { cache: 300 })],
    ['GET', /^\/terms$/, (req, res) => show(req, res, pages.termsPage(ctx), { cache: 300 })],
    ['GET', /^\/assets\/([\w.]+)$/, (req, res, [name], q) => {
      const a = Object.hasOwn(ASSETS, name) ? ASSETS[name] : null;
      if (!a) return missing(req, res);
      send(req, res, 200, a.body, { 'Content-Type': a.type, 'Cache-Control': q?.get('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=86400' });
    }],
    ['GET', /^\/robots\.txt$/, (req, res) => send(req, res, 200, `User-agent: *\nDisallow: /account/\nDisallow: /check/\nDisallow: /thanks\nDisallow: /u/\n\nSitemap: ${ctx.config.baseUrl}/sitemap.xml\n`, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' })],
    ['GET', /^\/sitemap\.xml$/, async (req, res) => {
      const cities = await cityList();
      const urls = [...['/', '/pricing', '/check', '/agencies', '/privacy', '/terms', '/removal', ...(cities.length ? ['/cities'] : [])].map((p) => [p]), ...cities.map((c) => [`/cities/${c.slug}`, c.measuredAt])];
      send(req, res, 200, `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([p, at]) => `<url><loc>${esc(ctx.config.baseUrl + p)}</loc>${at ? `<lastmod>${at.slice(0, 10)}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    }],
    ['GET', /^\/cities$/, async (req, res) => show(req, res, pages.citiesPage(ctx, await cityList()), { cache: 300 })],
    ['GET', /^\/cities\/([a-z0-9-]{1,120})$/, async (req, res, [slug]) => {
      const d = await cached(`city:${slug}`, async () => (await dep(ctx, 'cityRanking'))(ctx, slug));
      return d ? show(req, res, pages.cityPage(ctx, d), { cache: 300 }) : missing(req, res);
    }],

    ['GET', /^\/check$/, (req, res, _m, q) => show(req, res, pages.checkPage(ctx, { csrf: csrfToken(ctx, 'check'), v: { name: one(q.get('name'), 120), city: one(q.get('city'), 80), state: one(q.get('state'), 2), vertical: one(q.get('vertical'), 60) || ctx.config.market.vertical } }))],
    ['POST', /^\/check$/, async (req, res) => {
      const { f, valid } = await form(req, 'check', { max: 10 });
      // A un robot se le contesta como si todo hubiera ido bien.
      if (f.company_fax) return say(req, res, 200, 'Thank you', 'We received your request.');
      const { v, errors } = readBusiness(f);
      const email = normEmail(f.email);
      if (!EMAIL.test(email) || email.length > 200) errors.email = 'Enter a valid email address.';
      if (f.consent !== 'yes') errors.consent = 'Tick this box so we can email you the result.';
      const again = (notice, status = 422) => show(req, res, pages.checkPage(ctx, { csrf: csrfToken(ctx, 'check'), v: { ...f, email: f.email }, errors, notice }), { status });
      if (Object.keys(errors).length) return again();
      if (!valid) return again(EXPIRED);
      if (await (await dep(ctx, 'isSuppressed'))(ctx, email)) return again('This address asked us not to email it, so we can’t send a result there. Please use another address.');
      const r = requestCheck(ctx, { ...v, email });
      if (r.tooMany) return again('That is the most free checks we run for one email address: 3 in a day and 5 in 30 days. Please try again later.', 429);
      if (r.full) return again('Too many free checks are waiting right now, so we can’t take a new one. Please try again tomorrow.', 503);
      return redirect(req, res, `/check/${r.token}`);
    }],
    ['GET', /^\/check\/([\w-]{24})$/, (req, res, [token]) => { const c = getCheck(ctx, token); return c ? show(req, res, pages.checkStatus(ctx, c, token)) : missing(req, res); }],

    ['GET', /^\/r\/([\w-]{24})$/, async (req, res, [token]) => {
      const r = get(ctx.db, 'SELECT * FROM reports WHERE token=?', token);
      if (!r) return missing(req, res);
      const c = r.customer_id && get(ctx.db, 'SELECT plan, brand_json FROM customers WHERE id=?', r.customer_id);
      const order = r.customer_id && get(ctx.db, "SELECT details_json FROM orders WHERE report_id=? AND kind='whitelabel' ORDER BY id LIMIT 1", r.id);
      const name = order && parse(order.details_json).brand;
      const brand = name ? { ...(c?.plan === 'whitelabel' ? parse(c.brand_json) : {}), name } : c?.plan === 'whitelabel' ? parse(c.brand_json, null) : null;
      send(req, res, 200, await (await dep(ctx, 'renderReport'))(ctx, r, brand ? { brand } : {}), { 'X-Robots-Tag': 'noindex, nofollow' }, { inlineStyle: true });
    }],

    ['GET', /^\/pricing$/, (req, res, _m, q) => {
      const s = sampleReport(q.get('report'));
      show(req, res, pages.pricingPage(ctx, { csrf: csrfToken(ctx, 'checkout'), v: { kind: q.get('plan'), vertical: ctx.config.market.vertical }, business: s?.business, report: s?.report.token }));
    }],
    ['GET', /^\/agencies$/, (req, res) => show(req, res, pages.agenciesPage(ctx, { csrf: csrfToken(ctx, 'checkout'), v: { vertical: ctx.config.market.vertical } }))],
    ['POST', /^\/checkout$/, async (req, res) => {
      const { f, valid } = await form(req, 'checkout');
      if (f.company_fax) return redirect(req, res, '/pricing');
      const kind = Object.hasOwn(PRICES, f.kind || '') ? f.kind : null;
      if (!kind) return redirect(req, res, '/pricing');
      const s = kind !== 'whitelabel' ? sampleReport(f.report) : null;
      const { v, errors } = s ? { v: {}, errors: {} } : readBusiness(f);
      const brand = one(f.brand, 80);
      if (kind === 'whitelabel' && (brand.length < 2 || /[<>{}]/.test(brand))) errors.brand = 'Enter your agency’s name.';
      const again = (notice, status = 422) => show(req, res, (kind === 'whitelabel' ? pages.agenciesPage : pages.pricingPage)(ctx, { csrf: csrfToken(ctx, 'checkout'), v: f, errors, notice, business: s?.business, report: s?.report.token }), { status });
      if (Object.keys(errors).length) return again();
      // El botón del informe de muestra no lleva token: allí basta con que el navegador confirme el origen.
      const fromReport = s && (req.headers.origin || req.headers['sec-fetch-site'] === 'same-origin');
      if (!valid && !fromReport) return again(EXPIRED);
      const details = s ? { name: s.business.name, city: s.business.city, state: s.business.state, website: s.business.website || parse(s.report.data_json).business?.website, vertical: parse(s.report.data_json).vertical || s.business.vertical } : { ...v, brand: kind === 'whitelabel' ? brand : undefined };
      try {
        const out = await createCheckout(ctx, { plan: kind, details, businessId: s?.business.id, reportToken: s?.report.token, source: s ? 'report' : kind === 'whitelabel' ? 'agencies' : 'pricing' });
        return redirect(req, res, out.url);
      } catch (err) {
        ctx.log(`checkout: ${err.code || err.name}`);
        logEvent(ctx, 'alert.checkout_failed', null, { code: String(err.code || err.name) });
        return again('We could not open the payment page. You have not been charged. Please try again in a few minutes.', 503);
      }
    }],
    ['GET', /^\/thanks$/, (req, res, _m, q) => {
      const o = /^cs_[\w]{10,200}$/.test(q.get('session_id') || '') ? get(ctx.db, 'SELECT status FROM orders WHERE stripe_session_id=?', q.get('session_id')) : null;
      const page = o ? { path: '/thanks', title: 'Payment received', body: pages.message('Payment received', 'We are working on your report. We will email you when it is ready, and the confirmation we just sent has the link to your account.', '') }
        : { path: '/thanks', title: 'Thank you', refresh: 10, body: pages.message('Thank you', 'We are waiting for our payment provider to confirm. Some payment methods take longer. We will email you as soon as it is confirmed.', '') };
      show(req, res, page);
    }],

    ['GET', /^\/account\/([\w-]{24})$/, (req, res, [token]) => {
      const c = customerByToken(ctx, token);
      return c ? show(req, res, accountPage(ctx, c, { csrf: csrfToken(ctx, `account:${c.id}`) })) : missing(req, res);
    }],
    ['POST', /^\/account\/([\w-]{24})$/, async (req, res, [token]) => {
      const c = customerByToken(ctx, token);
      if (!c) return missing(req, res);
      const scope = `account:${c.id}`;
      const { f, valid } = await form(req, scope, { max: 60 });
      let out;
      if (!valid) out = { error: EXPIRED };
      else {
        try { out = await accountAction(ctx, c, f); } catch (err) {
          ctx.log(`cuenta, acción ${one(f.action, 20)}: ${err.code || err.name}`);
          out = { error: 'That did not work, and nothing has changed. Please try again in a few minutes.' };
        }
      }
      if (out.redirect) return redirect(req, res, out.redirect);
      return show(req, res, accountPage(ctx, customerByToken(ctx, token), { ...out, csrf: csrfToken(ctx, scope), values: out.error ? { url: f.url, username: f.username } : {} }), { status: out.error ? 422 : 200 });
    }],

    ['GET', /^\/u\/([\w-]{40,600})$/, async (req, res, [token]) => {
      const email = (await dep(ctx, 'verifyUnsubscribeToken'))(ctx, token);
      return email ? show(req, res, pages.unsubscribePage({ masked: maskEmail(email) })) : missing(req, res);
    }],
    // Sin CSRF ni límite: los clientes de correo hacen este POST por su cuenta (RFC 8058) y el token ya autoriza.
    ['POST', /^\/u\/([\w-]{40,600})$/, async (req, res, [token]) => {
      await readBody(req, 16_384);
      const email = (await dep(ctx, 'verifyUnsubscribeToken'))(ctx, token);
      if (!email) return missing(req, res);
      await (await dep(ctx, 'suppress'))(ctx, email, 'unsubscribe');
      return show(req, res, pages.unsubscribedPage());
    }],

    ['GET', /^\/removal$/, (req, res) => show(req, res, pages.removalPage(ctx, { csrf: csrfToken(ctx, 'removal') }))],
    ['POST', /^\/removal$/, async (req, res) => {
      const { f, valid } = await form(req, 'removal', { max: 5 });
      if (f.company_fax) return say(req, res, 200, 'Check your inbox', 'If the details match, a link is on its way.');
      const errors = {}, domain = ownDomain(website(f.website) || ''), email = normEmail(f.email), at = email.split('@')[1];
      if (!domain) errors.website = 'Enter the business’s own website, such as example.com.';
      if (!EMAIL.test(email)) errors.email = 'Enter a valid email address.';
      else if (FREEMAIL.test(at)) errors.email = 'Use an address at the business’s own domain.';
      else if (domain && !sameCompany(at, domain)) errors.email = `Use an address that ends in @${domain}.`;
      const again = (notice) => show(req, res, pages.removalPage(ctx, { csrf: csrfToken(ctx, 'removal'), v: f, errors, notice }), { status: 422 });
      if (Object.keys(errors).length) return again();
      if (!valid) return again(EXPIRED);
      // Solo se escribe si ese dominio está en la base, y pocas veces al día: el formulario no sirve para molestar a nadie.
      const known = get(ctx.db, 'SELECT 1 FROM businesses WHERE domain=?', domain);
      if (known && allow(`removal-mail:${domain}`, 2, 24 * HOUR)) {
        const link = `${ctx.config.baseUrl}/removal/${seal(ctx, 'removal', domain, 48 * HOUR)}`;
        const { brand } = ctx.config;
        try {
          await ctx.mailer.send({ to: email, subject: `Confirm the removal of ${domain}`, text: `Someone asked us to remove ${domain} from our city pages and to stop all email to that domain.\n\nTo confirm, open this link within 48 hours:\n${link}\n\nIf it wasn't you, ignore this message and nothing will change.\n\n${brand.name}${brand.postalAddress ? `, ${brand.postalAddress}` : ''}`, headers: { 'Auto-Submitted': 'auto-generated' } });
        } catch (err) {
          ctx.log(`retirada: correo no enviado (${err.code || err.name})`);
          return again('We could not send the email. Please try again later.');
        }
      }
      return say(req, res, 200, 'Check your inbox', `If ${domain} is in our data, we have sent a link to the address you gave. Open it within 48 hours to confirm.`);
    }],
    ['GET', /^\/removal\/([\w.-]{40,600})$/, (req, res, [t]) => { const d = unseal(ctx, 'removal', t); return d ? show(req, res, pages.removalConfirm(d)) : say(req, res, 410, 'This link has expired', 'Ask for a new one on the removal page.'); }],
    ['POST', /^\/removal\/([\w.-]{40,600})$/, async (req, res, [t]) => {
      if (!sameOrigin(ctx, req)) throw new HttpError(403, 'origen ajeno');
      await readBody(req, 16_384);
      const domain = unseal(ctx, 'removal', t);
      if (!domain) return say(req, res, 410, 'This link has expired', 'Ask for a new one on the removal page.');
      const suppress = await dep(ctx, 'suppress');
      suppress(ctx, domain, 'removal');
      cache.clear();
      logEvent(ctx, 'business.removed', null);
      return say(req, res, 200, 'Removed', `${domain} is off our city pages, and we will not email anyone at that domain about our services.`);
    }],

    ['POST', /^\/webhooks\/stripe$/, async (req, res) => {
      // El límite va antes de leer el cuerpo y solo lo gastan las firmas malas: Stripe nunca lo agota.
      if (!req.headers['stripe-signature']) throw new HttpError(400, 'sin firma');
      limit(req, 'webhook', 100, 5 * MIN);
      const rawBody = await readBody(req, 1_048_576);
      let event;
      try { event = ctx.stripe.verifyWebhook(rawBody, req.headers['stripe-signature']); } catch { return send(req, res, 400, '{"error":"invalid signature"}', { 'Content-Type': 'application/json' }); }
      allow.giveBack(`webhook:${clientIp(ctx, req)}`);
      try {
        const result = await handleStripeEvent(ctx, event);
        return send(req, res, 200, JSON.stringify({ received: true, result }), { 'Content-Type': 'application/json' });
      } catch (err) {
        // Con 5xx Stripe lo vuelve a enviar más tarde.
        ctx.log(`webhook ${one(event?.type, 60)}: ${err.name}`);
        return send(req, res, err instanceof TypeError ? 400 : 503, '{"error":"retry"}', { 'Content-Type': 'application/json' });
      }
    }],
  ];

  // Las páginas por ciudad releen todas las respuestas del estudio: se guardan unos minutos.
  const cache = new Map();
  async function cached(key, make, ttl = 10 * MIN) {
    const t = ctx.now().getTime(), hit = cache.get(key);
    if (hit && hit.until > t) return hit.value;
    const value = await make();
    if (cache.size > 500) cache.clear();
    cache.set(key, { value, until: t + ttl });
    return value;
  }
  const cityList = () => cached('list', async () => (await dep(ctx, 'listCities'))(ctx));

  async function route(req, res) {
    let url;
    try { url = new URL(`http://local${req.url}`); } catch { throw new HttpError(400, 'dirección no válida'); }
    const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, '') : '/';
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    const matches = ROUTES.filter(([, rx]) => rx.test(path));
    if (!matches.length) return missing(req, res);
    const hit = matches.find(([m]) => m === method);
    if (!hit) return send(req, res, 405, '', { Allow: matches.map(([m]) => m).join(', ') });
    // El webhook lleva su propio límite.
    if (path !== '/healthz' && path !== '/webhooks/stripe') limit(req, 'get', 600, 5 * MIN);
    return hit[2](req, res, path.match(hit[1]).slice(1), url.searchParams);
  }

  const SAY = {
    400: ['We could not read that request', 'Please go back and try again.'], 403: ['That form came from another site', 'Please open our page directly and send it again.'],
    413: ['That was too much text', 'Please shorten it and try again.'], 415: ['We could not read that request', 'Please go back and try again.'],
    429: ['Too many requests', 'Please wait a while and try again.'],
  };
  const server = createServer((req, res) => {
    route(req, res).catch((err) => {
      const status = err.status && SAY[err.status] && err instanceof HttpError ? err.status : 500;
      // Se anota la ruta sin el token.
      if (status === 500) { ctx.log(`error web en ${req.method} /${String(req.url).split(/[/?]/)[1] || ''}: ${err.name}`); }
      if (res.headersSent) return res.destroy();
      if (!req.complete) res.setHeader('Connection', 'close');
      const [title, text] = SAY[status] || ['Something went wrong on our side', 'Please try again in a few minutes.'];
      say(req, res, status, title, text);
    });
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  return server;
}
