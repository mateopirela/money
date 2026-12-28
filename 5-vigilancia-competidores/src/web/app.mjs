// Entrada única de la web: handleRequest(ctx, Request) -> Response. server.mjs y api/index.mjs solo adaptan.
import { readFile } from 'node:fs/promises';
import { addDays, esc, isEmail, normDomain, normEmail, readToken, safeEqual, sha, signToken, verifyToken, weekKey } from '../core/util.mjs';
import { billingOpen, createCheckout, createPortal, handleStripeWebhook, refundLastCharge, syncCheckoutSession } from '../billing/stripe.mjs';
import {
  InputError, LIVE, applyPartnerCode, cancelCustomer, checkoutUrl, clearOwnUnsubscribe, confirmCustomer, confirmUrl,
  createPendingCustomer, keepPlan, manageUrl, reportUrl, revokeLinks, updateRivals,
} from './customers.mjs';
import { background, dep, errName } from './deps.mjs';
import { track } from './events.mjs';
import { HttpError, hit, html, json, readBody, readForm, redirect, sameOrigin, secure, styleHashes, sweepLimits, text, verifySvix, visitorKey } from './http.mjs';
import { makeLayout } from './layout.mjs';
import * as pages from './pages.mjs';
import { SAMPLE_REPORT } from './sample.mjs';

// La herramienta gratuita comparte con los clientes el gasto diario de treg: 60 consultas son unos $0.18.
export const LIMITS = { freePerVisitor: 5, freeGlobal: 60, signupPerVisitor: 8, signupGlobal: 200, linkPerVisitor: 5, linkGlobal: 200, rivalEdits: 10, codeTries: 10 };
const FREE_WAIT_MS = 90_000;
const STATIC = {
  '/style.css': 'text/css; charset=utf-8', '/site.js': 'text/javascript; charset=utf-8', '/scene.js': 'text/javascript; charset=utf-8', '/favicon.svg': 'image/svg+xml; charset=utf-8',
  '/font.woff2': 'font/woff2', '/street.webp': 'image/webp', '/streetm.webp': 'image/webp',
};
const PRIVATE = /^\/(confirm|manage|r|unsubscribe|checkout|billing|signup|api)(\/|$)/;

const ROUTES = {
  'GET /': home, 'GET /signup': signupPage, 'POST /signup': signup,
  'GET /free-check': freeCheckPage, 'POST /free-check': freeCheck,
  'GET /confirm': confirmPage, 'POST /confirm': confirm,
  'GET /manage': managePage, 'POST /manage': manageAction, 'POST /manage/link': manageLink,
  'GET /unsubscribe': unsubscribePage, 'POST /unsubscribe': unsubscribe,
  'GET /checkout': checkoutPage, 'POST /checkout': checkout, 'GET /billing/success': billingSuccess,
  'GET /privacy': (r) => page(r, { title: 'Privacy policy', canonical: '/privacy', body: pages.privacy(r) }),
  'GET /terms': (r) => page(r, { title: 'Terms of service', canonical: '/terms', body: pages.terms(r) }),
  'GET /robots.txt': robots, 'GET /sitemap.xml': sitemap, 'GET /llms.txt': llms, 'GET /health': health,
  'POST /api/stripe/webhook': stripeWebhook, 'POST /api/inbound-email': inboundEmail,
  'GET /api/tick': tick, 'POST /api/tick': tick,
};
const OPEN_POST = new Set(['/unsubscribe', '/api/stripe/webhook', '/api/inbound-email', '/api/tick']); // se autentican por token o firma

export async function handleRequest(ctx, request) {
  const url = new URL(request.url);
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') || '/' : '/';
  const isHead = request.method === 'HEAD';
  const method = isHead ? 'GET' : request.method;
  const base = makeLayout(ctx);
  const styles = []; // huella de cada <style> de los fragmentos (informes, nichos) para la CSP
  const r = {
    ctx, request, url, path, layout: (o) => { styles.push(...styleHashes(o.body)); return base(o); }, brand: ctx.config.brand, contact: addressOf(ctx.config.email.replyTo),
    q: (k) => (url.searchParams.get(k) || '').slice(0, 2000),
  };
  let res;
  try {
    if (method === 'POST' && !OPEN_POST.has(path) && !sameOrigin(ctx, request)) throw new HttpError(403, 'cross-site');
    res = await route(r, method);
  } catch (e) {
    if (e instanceof HttpError) res = path.startsWith('/api/') ? json({ error: e.message }, e.status) : failed(r, e.status);
    else {
      ctx.log('web.error', { route: PRIVATE.exec(path)?.[1] || 'public', method, error: errName(e) });
      res = path.startsWith('/api/') ? json({ error: 'internal' }, 500) : failed(r, 500);
    }
  }
  const isPrivate = PRIVATE.test(path) || (path === '/free-check' && (method === 'POST' || url.searchParams.has('r')));
  const out = secure(res, { isPrivate, styles, https: ctx.config.baseUrl.startsWith('https:') });
  return isHead ? new Response(null, out) : out;
}

async function route(r, method) {
  const fn = ROUTES[`${method} ${r.path}`];
  if (fn) return fn(r);
  if (method === 'GET' && STATIC[r.path]) return asset(r.path);
  if (method === 'GET' && r.path.startsWith('/r/')) return reportPage(r);
  if (['GET', 'POST'].some((m) => ROUTES[`${m} ${r.path}`])) return new Response('Method not allowed', { status: 405, headers: { Allow: method === 'GET' ? 'POST' : 'GET' } });
  if (!r.path.startsWith('/api/')) {
    let own = null;
    try { own = await (await dep(r.ctx, 'handleGrowthRequest'))(r.ctx, r.request, r.layout); } catch (e) {
      if (e?.code !== 'ERR_MODULE_NOT_FOUND') throw e;
    }
    if (own) return own;
  }
  return r.path.startsWith('/api/') ? json({ error: 'not found' }, 404) : failed(r, 404);
}

const page = (r, o, status = 200, headers) => html(r.layout(o), status, headers);
const message = (r, title, inner, status = 200) => page(r, { title, noindex: true, body: pages.simple(title, inner) }, status);
const ERRORS = {
  403: ['That form came from another site', '<p>For your safety we only accept forms sent from our own pages. Open the page again and resend it.</p>'],
  404: ['Page not found', '<p>That address doesn\'t lead anywhere. You can go to the <a href="/">home page</a> or try the <a href="/free-check">free competitor check</a>.</p>'],
  413: ['That was too much text', '<p>Shorten what you sent and try again.</p>'],
  429: ["That's the limit for today", '<p>You\'ve reached today\'s limit for this form. It resets at midnight UTC.</p>'],
  500: ['Something broke on our side', '<p>Nothing you did. Try again in a minute; if you were changing something, check your account page to see whether it was saved.</p>'],
  503: ['Not open yet', '<p>We can\'t take signups at the moment. Please come back soon.</p>'],
};
const failed = (r, status) => message(r, ...(ERRORS[status] || ['We couldn\'t read that request', '<p>Go back and try again.</p>']), status);
const expiredLink = (r) => message(r, 'This link has expired', `<p>Links stop working after a while to protect your account. Get a fresh one by email.</p>${linkForm()}`, 410);
const linkForm = () => '<form method="post" action="/manage/link" class="card-form"><div class="field"><label for="email">Your email</label><input id="email" name="email" type="email" required autocomplete="email" maxlength="254"></div><button class="btn" data-busy="Sending…">Email me a link</button></form>';

/** Procedencia de la visita; viaja en campos ocultos hasta el alta. */
const source = (get) => {
  const c = (v) => String(v || '').replace(/[^\w.:/-]/g, '').slice(0, 80);
  return { src: c(get('src') || get('utm_source')), ref: c(get('ref') || get('utm_campaign')) };
};

// ---------- páginas públicas ----------
async function home(r) {
  const { ctx } = r;
  let sampleHtml = '';
  try { sampleHtml = (await dep(ctx, 'renderReportPage'))(SAMPLE_REPORT, { brand: r.brand }).replace(/<(\/?)h1\b/g, '<$1h2'); } catch (e) { ctx.log('sample.error', { error: errName(e) }); }
  const rivals = r.url.searchParams.getAll('rival').map(normDomain).filter(Boolean).slice(0, 5);
  const form = pages.signupForm({ rivals, store: normDomain(r.q('store')) || '', code: r.q('code').slice(0, 60), ...source(r.q) });
  const monday = new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(addDays(weekKey(ctx.now()), 7));
  return page(r, {
    title: `Competitor Price Monitoring for Shopify Brands | ${r.brand}`, canonical: '/',
    description: 'One email every Monday with what changed at up to five Shopify competitors: prices, new products, ads and complaints, plus what to do about it. Free trial, no card.',
    jsonLd: pages.faqJsonLd(r.brand, ctx.config.baseUrl), home: true,
    body: pages.landing({ sampleHtml, form, monday, rival: rivals[0] || '', from: { ...source(r.q), code: r.q('code').slice(0, 60) } }),
  });
}

const signupBody = (form) => `<section class="start"><div class="wrap split"><div><h1>Start your free trial</h1><p>Two reports, no card. First where your competitors stand today, then what changed by the following Monday.</p></div>${form}</div></section>`;
function signupPage(r) {
  return page(r, { title: 'Start your free trial', noindex: true, body: signupBody(pages.signupForm({ rivals: r.url.searchParams.getAll('rival').map(normDomain).filter(Boolean).slice(0, 5), code: r.q('code').slice(0, 60), ...source(r.q) })) });
}

async function signup(r) {
  const { ctx } = r;
  const f = await readForm(r.request);
  const inbox = () => message(r, 'Check your inbox', '<p>We sent you an email with a link. Open it to continue. If it isn\'t there in a few minutes, look in spam or <a href="/#start">try again</a>.</p>');
  if (f.get('company_fax')) return inbox(); // robot: misma respuesta, sin hacer nada
  const v = { email: f.get('email') || '', store: f.get('store') || '', rivals: f.getAll('rival').slice(0, 5), code: f.get('code') || '', ...source((k) => f.get(k)) };
  const again = (errors, status = 422) => page(r, { title: 'Start your free trial', noindex: true, body: signupBody(pages.signupForm(v, errors)) }, status);
  if (!ctx.config.appSecret) return failed(r, 503);
  if (!(await hit(ctx, 'signup', visitorKey(ctx, r.request), LIMITS.signupPerVisitor)) || !(await hit(ctx, 'signup', 'all', LIMITS.signupGlobal))) return failed(r, 429);
  let c;
  try {
    c = await createPendingCustomer(ctx, { email: v.email, storeDomain: v.store, rivals: v.rivals, partnerCode: v.code, source: { channel: v.src || (v.ref ? 'referral' : 'direct'), ref: v.ref, detail: '' } });
  } catch (e) {
    if (e instanceof InputError) return again(e.fields);
    throw e;
  }
  // Quien ya tiene cuenta recibe el enlace a ella. En pantalla no se nota: el formulario no revela quién es cliente.
  const status = c.status === 'pending' ? await sendConfirm(ctx, c) : await sendAccountLink(ctx, c);
  if (status === 'sent' || status === 'duplicate') return inbox();
  if (status === 'dry_run') return failed(r, 503);
  return again({ form: "We couldn't send an email to that address. Check it, or try another one." }, 502);
}

const day = (ctx) => ctx.now().toISOString().slice(0, 10);
async function mail(ctx, c, key, subject, paragraphs, button) {
  const text = [...paragraphs, `${button.label}: ${button.url}`, '', ctx.config.brand, ctx.config.postalAddress].filter((x) => x !== undefined).join('\n\n');
  const body = `<div style="font:16px/1.5 sans-serif;color:#14181c;max-width:34em">${paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}<p><a href="${esc(button.url)}" style="display:inline-block;background:#14181c;color:#fff;padding:12px 18px;text-decoration:none;font-weight:bold">${esc(button.label)}</a></p><p style="font-size:13px;color:#555">${esc(ctx.config.brand)}${ctx.config.postalAddress ? `, ${esc(ctx.config.postalAddress)}` : ''}</p></div>`;
  return (await (await dep(ctx, 'sendEmail'))(ctx, { key, to: c.email, subject, html: body, text, kind: 'transactional', customerId: c.id })).status;
}
/** Como mucho tres correos de cada tipo por dirección y día; el tope evita usar el formulario para molestar a otro. */
async function attempt(ctx, kind, c) {
  for (let n = 1; n <= 3; n++) if (await ctx.store.insert('mailTries', `${kind}:${c.id}:${day(ctx)}:${n}`, { day: day(ctx) })) return n;
  return 0;
}
async function sendConfirm(ctx, c) {
  const n = await attempt(ctx, 'confirm', c);
  if (!n) return 'duplicate';
  return mail(ctx, c, `confirm:${c.id}:${day(ctx)}:${n}`, 'Confirm your competitor report', [
    `Someone, hopefully you, asked ${ctx.config.brand} to watch ${c.rivals.map((x) => x.domain).join(', ')} for ${c.storeDomain}.`,
    'Confirm your email and we\'ll start on the first report. If this wasn\'t you, ignore this message and nothing will happen.',
  ], { label: 'Confirm my email', url: confirmUrl(ctx, c.id) });
}
async function sendAccountLink(ctx, c) {
  const n = await attempt(ctx, 'link', c);
  if (!n) return 'duplicate';
  return mail(ctx, c, `link:${c.id}:${day(ctx)}:${n}`, 'Your account link', [
    `Here is the link to your ${ctx.config.brand} account. From there you can change competitors, read past reports, and start or cancel your plan.`,
    'Don\'t forward it: anyone with the link can open your account.',
  ], { label: 'Open my account', url: manageUrl(ctx, c.id) });
}

// ---------- consulta gratuita ----------
async function freeCheckPage(r) {
  const { ctx } = r;
  if (r.url.searchParams.has('r')) {
    const id = verifyToken(ctx.config.appSecret, 'free', r.q('r'), ctx.now().getTime());
    const snap = id && (await ctx.store.get('snapshots', id)); // GET solo lee lo guardado: nunca gasta
    if (!snap) return page(r, { title: 'Free Shopify competitor check', noindex: true, body: pages.freeCheck(pages.freeCheckForm({ error: 'That result has expired. Run the check again.' })) }, 410);
    const s = source(r.q);
    const href = `/?${new URLSearchParams({ rival: snap.domain, src: s.src || 'free-check', ...(s.ref ? { ref: s.ref } : {}) })}#start`;
    return page(r, { title: `${snap.domain}: products, prices and ads`, noindex: true, body: pages.snapshotResult(snap, ctx.now(), href) });
  }
  return page(r, {
    title: 'Free Shopify Competitor Check: Products, Prices and Ads', canonical: '/free-check',
    description: 'Enter a Shopify competitor and see its product count, price range, active Meta ads and longest-running ad. Free, no email.',
    body: pages.freeCheck(pages.freeCheckForm({ value: normDomain(r.q('domain')) || '', ...source(r.q) })),
  });
}

async function freeCheck(r) {
  const { ctx } = r;
  const f = await readForm(r.request);
  const s = source((k) => f.get(k));
  const again = (error, status) => page(r, { title: 'Free Shopify competitor check', noindex: true, body: pages.freeCheck(pages.freeCheckForm({ value: (f.get('domain') || '').slice(0, 200), error, ...s })) }, status);
  if (f.get('company_fax')) return redirect('/free-check');
  if (!ctx.config.appSecret) return failed(r, 503);
  const domain = normDomain(f.get('domain')); // lo único que llega al motor; la web nunca abre la dirección escrita
  if (!domain) return again("That doesn't look like a store address. Use something like theirstore.com.", 422);
  if (!(await hit(ctx, 'free', visitorKey(ctx, r.request), LIMITS.freePerVisitor))) return again(`You've used today's ${LIMITS.freePerVisitor} free checks. They reset at midnight UTC, or start a trial to follow up to five stores.`, 429);
  const id = `${domain}:${weekKey(ctx.now())}`;
  const saved = await ctx.store.get('snapshots', id);
  if (!(saved?.sources?.products && saved.sources.metaAds) && !(await hit(ctx, 'free', 'all', LIMITS.freeGlobal))) {
    return again('The free tool has reached its limit for today. It resets at midnight UTC. A free trial still works right now.', 429);
  }
  let timer; let snap;
  const work = (async () => (await dep(ctx, 'collectSnapshot'))(ctx, domain, { customerId: 'free-tool', sources: ['products', 'metaAds'] }))();
  try {
    snap = await Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(Object.assign(new Error('lento'), { code: 'slow' })), FREE_WAIT_MS); timer.unref?.(); })]);
  } catch (e) {
    background(ctx, work, 'free-check');
    ctx.log('free_check.error', { error: errName(e) });
    if (e.code === 'slow') return again('That store is taking a while. Give it two minutes and check again; the result will be ready faster.', 504);
    if (e.code === 'budget' || e.code === 'balance') return again('The free tool has reached its limit for today. Please try again tomorrow.', 429);
    return again("We couldn't read that store just now. Please try again later.", 502);
  } finally { clearTimeout(timer); }
  const parts = [snap.sources?.products, snap.sources?.metaAds];
  if (parts.every((x) => !x || x.status === 'error')) {
    return parts.some((x) => ['budget', 'balance'].includes(x?.reason))
      ? again('The free tool has reached its limit for today. Please try again tomorrow.', 429)
      : again("We couldn't read that store just now. Please try again later.", 502);
  }
  await track(ctx, 'free_check', { channel: s.src || 'direct', data: { domain } });
  const t = signToken(ctx.config.appSecret, 'free', id, addDays(ctx.now(), 14).getTime());
  return redirect(`/free-check?${new URLSearchParams({ r: t, ...(s.src ? { src: s.src } : {}), ...(s.ref ? { ref: s.ref } : {}) })}`);
}

// ---------- confirmación y cuenta ----------
const byToken = async (r, purpose, token) => {
  const t = readToken(r.ctx.config.appSecret, purpose, token, r.ctx.now().getTime());
  const c = t && (await r.ctx.store.get('customers', t.id));
  if (!c?.email) return null; // las fichas borradas por privacidad quedan sin correo
  return t.issuedAt >= (c.linksValidFrom || 0) ? c : null; // anulado desde la página de cuenta
};
const tokenField = (t) => `<input type="hidden" name="t" value="${esc(t)}">`;

async function confirmPage(r) {
  const c = await byToken(r, 'confirm', r.q('t'));
  if (!c) return message(r, 'This confirmation link has expired', '<p>Links last 14 days. <a href="/#start">Sign up again</a> and we\'ll send a new one.</p>', 410);
  if (c.status !== 'pending') return redirect(manageUrl(r.ctx, c.id));
  return message(r, 'Confirm and get your first report', `<p>We'll watch these for ${esc(c.storeDomain)}:</p><ul>${c.rivals.map((x) => `<li>${esc(x.domain)}</li>`).join('')}</ul>
<form method="post" action="/confirm">${tokenField(r.q('t'))}<button class="btn" data-busy="Confirming…">Confirm my email</button></form><p class="fine">Reports go to ${esc(c.email)}. Every one has an unsubscribe link.</p>`);
}

async function confirm(r) {
  const { ctx } = r;
  const f = await readForm(r.request);
  const c = (await byToken(r, 'confirm', f.get('t'))) && (await confirmCustomer(ctx, f.get('t')));
  if (!c) return message(r, 'This confirmation link has expired', '<p><a href="/#start">Sign up again</a> and we\'ll send a new one.</p>', 410);
  // El primer informe sale en segundo plano; si el proceso muere, el ciclo diario lo encuentra en "trial".
  if (c.status === 'trial' && !c.reportsSent) background(ctx, firstReport(ctx), 'tick');
  return redirect(`${manageUrl(ctx, c.id)}&done=confirmed`);
}

/** Lanza el ciclo. Si otro proceso lo tiene ocupado, espera su turno unas pocas veces. */
async function firstReport(ctx) {
  const run = await dep(ctx, 'runTick');
  for (let i = 0; i < 4; i++) {
    if ((await run(ctx))?.status !== 'busy') return;
    await (ctx.deps?.sleep?.(30_000) ?? new Promise((ok) => { setTimeout(ok, 30_000).unref?.(); }));
  }
}

async function showManage(r, c, { status = 200, errors, rivals } = {}) {
  const { ctx } = r;
  const stored = await ctx.store.list('reports', { where: { customerId: c.id }, newestFirst: true, limit: 52 });
  const reports = stored.map((d) => ({ week: d.week, headline: d.headline || d.report?.headline || '', href: reportUrl(ctx, d.id) }))
    .sort((a, b) => String(b.week).localeCompare(String(a.week)));
  const sup = await ctx.store.get('suppressions', sha(normEmail(c.email)));
  const emailsOff = /unsub/i.test(sup?.reason || '') && !(c.confirmedAt && c.confirmedAt > sup.at);
  const token = new URL(manageUrl(ctx, c.id)).searchParams.get('t');
  return page(r, {
    title: 'Your account', noindex: true,
    body: pages.manage({ c, token, reports, emailsOff, checkoutHref: checkoutUrl(ctx, c.id), billing: billingOpen(ctx, c.plan), done: r.request.method === 'GET' ? r.q('done') : '', errors, rivals }),
  }, status);
}

async function managePage(r) {
  if (!r.url.searchParams.has('t')) return message(r, 'Open your account', `<p>There are no passwords here. Tell us your email and we'll send you a private link.</p>${linkForm()}`);
  const c = await byToken(r, 'manage', r.q('t'));
  return c ? showManage(r, c) : expiredLink(r);
}

async function manageLink(r) {
  const { ctx } = r;
  const f = await readForm(r.request);
  if (!ctx.config.appSecret) return failed(r, 503);
  if (!(await hit(ctx, 'link', visitorKey(ctx, r.request), LIMITS.linkPerVisitor)) || !(await hit(ctx, 'link', 'all', LIMITS.linkGlobal))) return failed(r, 429);
  const email = normEmail(f.get('email'));
  const idx = isEmail(email) ? await ctx.store.get('customer_emails', sha(email)) : null;
  const c = idx && (await ctx.store.get('customers', idx.customerId));
  // En segundo plano: ni el texto ni el tiempo de respuesta dicen si hay cuenta.
  if (c) background(ctx, c.status === 'pending' ? sendConfirm(ctx, c) : sendAccountLink(ctx, c), 'link');
  return message(r, 'Check your inbox', '<p>If that address has an account, a link is on its way. It can take a couple of minutes.</p>');
}

async function manageAction(r) {
  const { ctx } = r;
  const f = await readForm(r.request);
  const c = await byToken(r, 'manage', f.get('t'));
  if (!c) return expiredLink(r);
  const done = (what) => redirect(`${manageUrl(ctx, c.id)}&done=${what}`);
  const oops = async (form, status, extra) => showManage(r, await ctx.store.get('customers', c.id), { status, errors: { form, ...extra } });
  const action = f.get('action');
  try {
    if (action === 'rivals') {
      if (!(await hit(ctx, 'rivals', c.id, LIMITS.rivalEdits))) return await oops("You've changed your list many times today. Try again tomorrow.", 429);
      await updateRivals(ctx, c.id, f.getAll('rival'));
      return done('rivals');
    }
    if (action === 'code') {
      if (!(await hit(ctx, 'code', c.id, LIMITS.codeTries))) return await oops('Too many tries today. Try again tomorrow.', 429);
      await applyPartnerCode(ctx, c.id, f.get('code'));
      return done('code');
    }
    if (action === 'emails_on') { await clearOwnUnsubscribe(ctx, c.email); return done('emails'); }
    if (action === 'cancel') { await cancelCustomer(ctx, c.id, f.get('reason')); return done('cancelled'); }
    if (action === 'refund') {
      const cur = await ctx.store.get('customers', c.id); // la ficha pudo cambiar en otra pestaña
      if (await refundLastCharge(ctx, cur)) return done('refunded');
      return await oops('There is no charge from the last 7 days to refund on this account. You can still cancel below so nothing else is charged.', 409);
    }
    if (action === 'keep') { await keepPlan(ctx, c.id); return done('kept'); }
    if (action === 'revoke') { await revokeLinks(ctx, c.id); return done('links'); }
    if (action === 'portal') return redirect(await createPortal(ctx, c));
    throw new HttpError(400, 'unknown action');
  } catch (e) {
    if (e instanceof InputError) return showManage(r, c, { status: 422, errors: e.fields, rivals: action === 'rivals' ? f.getAll('rival').slice(0, 5) : undefined });
    if (e?.name !== 'StripeError') throw e;
    return oops(action === 'cancel'
      ? "We couldn't reach the payment processor, so your plan is NOT cancelled yet. Please press Cancel again in a minute."
      : action === 'refund' ? "We couldn't finish the refund. Please press the button again in a minute; you won't be refunded twice."
      : "We couldn't reach the payment processor, so nothing changed. Please try again in a minute.", 502);
  }
}

async function reportPage(r) {
  const { ctx } = r;
  let id;
  try { id = decodeURIComponent(r.path.slice(3)); } catch { return failed(r, 404); }
  if (verifyToken(ctx.config.appSecret, 'report', r.q('t'), ctx.now().getTime()) !== id) return expiredLink(r);
  const doc = await ctx.store.get('reports', id);
  if (!doc) return failed(r, 404);
  const report = doc.report || doc;
  const body = (await dep(ctx, 'renderReportPage'))(report, { brand: r.brand });
  return page(r, { title: `Report for the week of ${pages.niceDate(report.week)}`, noindex: true, body: `<section class="wrap page"><div class="paper">${body}</div></section>` });
}

// ---------- baja de correos ----------
const emailOf = (r, t) => { const e = verifyToken(r.ctx.config.appSecret, 'unsubscribe', t, r.ctx.now().getTime()); return e && isEmail(e) ? e : null; };

function unsubscribePage(r) {
  if (!emailOf(r, r.q('t'))) return message(r, "This unsubscribe link isn't complete", '<p>Open the unsubscribe link from one of our emails again, or reply to the email with the word "unsubscribe".</p>', 400);
  return message(r, 'Stop these emails?', `<p>Press the button and we won't send you any more reports or offers.</p><form method="post" action="/unsubscribe">${tokenField(r.q('t'))}<button class="btn" data-busy="Unsubscribing…">Unsubscribe</button></form>`);
}

async function unsubscribe(r) {
  const { ctx } = r;
  // Los programas de correo mandan "List-Unsubscribe=One-Click" (RFC 8058), a veces como multipart: vale el token de la dirección.
  const raw = await readBody(r.request, 16 * 1024);
  const f = new URLSearchParams(raw);
  const email = emailOf(r, r.q('t') || f.get('t'));
  if (!email) return message(r, "This unsubscribe link isn't complete", '<p>Open the unsubscribe link from one of our emails again.</p>', 400);
  await (await dep(ctx, 'suppress'))(ctx, email, 'unsubscribe');
  const idx = await ctx.store.get('customer_emails', sha(email));
  const c = idx && (await ctx.store.get('customers', idx.customerId));
  await track(ctx, 'unsubscribed', { customerId: c?.id, channel: c?.source?.channel });
  if (/One-Click/i.test(raw)) return text('Unsubscribed'); // a quien paga, ops le avisa de que el plan sigue cobrando
  // El enlace de baja no caduca y viaja en cada correo: no puede abrir la cuenta, así que lleva al formulario.
  const plan = c && LIVE.includes(c.status) && !c.cancelAtPeriodEnd
    ? `<p class="gap">Your paid plan is still running and still charges each month. <a href="/manage">Cancel it on your account page</a> if you want that to stop too.</p>` : '';
  return message(r, "You're unsubscribed", `<p>We won't send you more reports or offers. You'll only hear from us about payments or links you ask for.</p>${plan}`);
}

// ---------- pago ----------
async function checkoutPage(r) {
  const c = await byToken(r, 'checkout', r.q('t'));
  if (!c) return expiredLink(r);
  if (LIVE.includes(c.status)) return redirect(manageUrl(r.ctx, c.id));
  return page(r, { title: 'Start your plan', noindex: true, body: pages.checkout({ c, token: r.q('t'), open: billingOpen(r.ctx, c.plan) }) });
}

async function checkout(r) {
  const { ctx } = r;
  const f = await readForm(r.request);
  const c = await byToken(r, 'checkout', f.get('t'));
  if (!c) return expiredLink(r);
  if (!billingOpen(ctx, c.plan)) return page(r, { title: 'Start your plan', noindex: true, body: pages.checkout({ c, token: f.get('t'), open: false }) });
  try { return redirect(await createCheckout(ctx, c)); } catch (e) {
    if (e.code === 'already_subscribed') return redirect(manageUrl(ctx, c.id));
    if (e?.name !== 'StripeError') throw e;
    return message(r, "We couldn't open the payment page", `<p>The payment processor didn't answer. You haven't been charged. <a href="${esc(checkoutUrl(ctx, c.id))}">Try again</a> in a minute.</p>`, 502);
  }
}

async function billingSuccess(r) {
  const { ctx } = r;
  const c = await byToken(r, 'manage', r.q('t'));
  if (!c) return expiredLink(r);
  let now = c;
  try { now = (await syncCheckoutSession(ctx, r.q('session_id'), c.id)) || c; } catch (e) { ctx.log('success.sync', { error: errName(e) }); }
  const link = `<p><a class="btn" href="${esc(manageUrl(ctx, c.id))}">Go to my account</a></p>`;
  return now.status === 'active'
    ? message(r, 'Your plan is on', `<p>Your next report arrives on Monday at ${esc(c.email)}. You can change competitors or cancel at any time from your account page.</p>${link}`)
    : message(r, 'Your payment is being confirmed', `<p>Stripe hasn't confirmed the payment yet. That usually takes under a minute, and your account page will show the plan once it's done.</p>${link}`);
}

// ---------- máquinas ----------
async function stripeWebhook(r) {
  const out = await handleStripeWebhook(r.ctx, await readBody(r.request, 1024 * 1024), r.request.headers.get('stripe-signature'));
  return json(out.body, out.status);
}

const stripTags = (h) => String(h || '').replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li)>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').trim();
const addressOf = (from) => normEmail(/<([^<>]+)>\s*$/.exec(from || '')?.[1] || from);

/** Un solo webhook de Resend: correos recibidos, y rebotes o quejas de los enviados. */
async function inboundEmail(r) {
  const { ctx } = r;
  const { inboundSecret, resendKey } = ctx.config.email;
  if (!inboundSecret || !resendKey) return json({ error: 'inbound email not configured' }, 503);
  const raw = await readBody(r.request, 256 * 1024);
  if (!verifySvix(inboundSecret, r.request.headers, raw, ctx.now().getTime())) return json({ error: 'bad signature' }, 401);
  let event;
  try { event = JSON.parse(raw); } catch { return json({ error: 'bad json' }, 400); }
  const d = event?.data || {};

  if (event.type === 'email.complained' || (event.type === 'email.bounced' && d.bounce?.type === 'Permanent')) {
    const suppress = await dep(ctx, 'suppress');
    for (const to of [].concat(d.to || [])) await suppress(ctx, addressOf(to), event.type === 'email.complained' ? 'complaint' : 'bounce');
    return json({ ok: true });
  }
  if (event.type !== 'email.received') return json({ ok: true, ignored: true });
  if (!/^[\w-]{8,80}$/.test(d.email_id || '')) return json({ error: 'bad event' }, 400);

  // El webhook trae solo metadatos; el texto se pide a la API. Un fallo devuelve 5xx y Resend reintenta.
  const res = await ctx.fetch(`https://api.resend.com/emails/receiving/${d.email_id}`, { headers: { Authorization: `Bearer ${resendKey}` }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) { ctx.log('inbound.fetch', { status: res.status }); return json({ error: 'body not available' }, 502); }
  const m = await res.json();
  const from = addressOf(m.from || d.from);
  const h = Object.fromEntries(Object.entries(m.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  const automatic = (h['auto-submitted'] && h['auto-submitted'].toLowerCase() !== 'no') || /^(bulk|junk|list|auto_reply)$/i.test(h.precedence || '');
  const own = [ctx.config.email.from, ctx.config.email.replyTo].map(addressOf).includes(from);
  if (!isEmail(from) || automatic || own) return json({ ok: true, ignored: true }); // contestar a un contestador crearía un bucle
  const out = await (await dep(ctx, 'handleInbound'))(ctx, {
    messageId: m.message_id || d.message_id || d.email_id, from, subject: String(m.subject || '').slice(0, 300),
    text: (m.text || stripTags(m.html)).slice(0, 20000),
    headers: h,
  });
  return json({ ok: true, action: out?.action });
}

async function tick(r) {
  const { ctx } = r;
  if (!ctx.config.cronSecret) return json({ error: 'cron not configured' }, 503);
  // Se comparan resúmenes para que tampoco la longitud dé pistas.
  if (!safeEqual(sha(r.request.headers.get('authorization') || ''), sha(`Bearer ${ctx.config.cronSecret}`))) return json({ error: 'unauthorized' }, 401);
  const summary = await (await dep(ctx, 'runTick'))(ctx);
  try { await sweepLimits(ctx); } catch (e) { ctx.log('sweep.error', { error: errName(e) }); }
  return json({ ok: true, summary: summary ?? null });
}

async function health(r) {
  try { await r.ctx.store.get('settings', 'health'); } catch { return json({ ok: false, store: false }, 503); }
  return json({ ok: true, store: true });
}

// ---------- buscadores ----------
function robots(r) {
  return text(`User-agent: *\nDisallow: /api/\nDisallow: /manage\nDisallow: /r/\nDisallow: /confirm\nDisallow: /checkout\nDisallow: /unsubscribe\n\nSitemap: ${r.ctx.config.baseUrl}/sitemap.xml\n`);
}

async function nichePaths(ctx) {
  try { return (await (await dep(ctx, 'nichePages'))(ctx)).paths || []; } catch (e) { ctx.log('sitemap.niches', { error: errName(e) }); return []; }
}

async function sitemap(r) {
  const { baseUrl } = r.ctx.config;
  const urls = new Map();
  for (const path of ['/', '/free-check', '/privacy', '/terms', ...(await nichePaths(r.ctx))]) {
    urls.set(new URL(path, `${baseUrl}/`).href, /\d{4}-\d{2}-\d{2}$/.exec(path)?.[0]);
  }
  const body = [...urls].map(([loc, mod]) => `<url><loc>${esc(loc)}</loc>${mod ? `<lastmod>${mod}</lastmod>` : ''}</url>`).join('\n');
  return text(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`, 'application/xml');
}

function llms(r) {
  const b = r.ctx.config.baseUrl;
  return text(`# ${r.brand}

> Weekly competitor monitoring for US Shopify brands. One email every Monday with what changed at up to five competitors (prices, stock, new products, Meta and Google ads, review complaints) and what to do about it.

- Price: $${pages.PRICE.standard} per month, month to month. $${pages.PRICE.bundle} with a partner code.
- Trial: a first report plus the next Monday's report, free, no card.
- Limits: prices only for Shopify stores with a public product feed; at most 30 Meta ads per competitor per check; public data only; weekly, not real time.

## Pages

- [Home, sample report, pricing and FAQ](${b}/)
- [Free competitor check](${b}/free-check): products, price range and active Meta ads for one store, no email
- [Niche reports](${b}/reports)
- [Terms](${b}/terms)
- [Privacy](${b}/privacy)
`);
}

const cache = new Map();
async function asset(path) {
  if (!cache.has(path)) cache.set(path, await readFile(new URL(`../../public${path}`, import.meta.url)));
  return new Response(cache.get(path), { headers: { 'Content-Type': STATIC[path], 'Cache-Control': 'public, max-age=3600' } });
}
