import http from 'node:http';
import { createReadStream, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, extname, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { config, PLANS } from '../core/config.mjs';
import { db, now, logEvent, kvGet, kvSet } from '../core/db.mjs';
import { normalizeStoreUrl, storeDomain, safeFetch } from '../core/net.mjs';
import { appSecret, isProd, siteName, switches, mailDryRun, proxyHops } from './settings.mjs';
import { allow, clientIp, sameOrigin, securityHeaders, readToken, orderUrl } from './security.mjs';
import { readBody, readForm, readMultipart } from './http.mjs';
import * as V from './views.mjs';
import * as O from './orders.mjs';
import { createCheckout, verifyWebhook, stripe } from './stripe.mjs';
import { handleEvent, reconcileOrder } from './webhook.mjs';
import { zipStream } from './zip.mjs';
import { refundUnderWay } from './handlers.mjs';
import { runOne, sweep, alertOnce } from './worker.mjs';

const html = (body, status = 200, headers = {}) => ({ status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers }, body });
const redirect = (location) => ({ status: 303, headers: { location, 'cache-control': 'no-store' }, body: '' });
const text = (body, type = 'text/plain; charset=utf-8', status = 200) => ({ status, headers: { 'content-type': type }, body });
const notFound = () => html(V.messagePage('Page not found', 'That address does not exist, or the link is incomplete.', { cta: ['Go to the home page', '/'] }), 404);
const MIME = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/** Sirve un archivo solo si, ya resueltos los enlaces, está dentro de `root`. */
function file(root, rel, headers = {}) {
  let path;
  try { path = realpathSync(join(root, rel)); if (!path.startsWith(realpathSync(root) + sep) || !statSync(path).isFile()) return null; } catch { return null; }
  const type = MIME[extname(path).toLowerCase()];
  return type ? { status: 200, headers: { 'content-type': type, 'content-length': statSync(path).size, ...headers }, body: createReadStream(path) } : null;
}

/** `?ref=`: código de socio (8 caracteres) o la página de ideas que trajo la visita. */
const refCode = (v) => (/^([a-z0-9]{8}|ideas-[a-z-]{1,40})$/.test(v || '') ? v : '');
const source = (ref) => (!ref ? null : ref.startsWith('ideas-') ? ref : `ref:${ref}`);

export const probe = { fetch: safeFetch };
/** Filtro gratis antes de cobrar o gastar. Solo rechaza lo seguro; ante la duda deja pasar. */
export async function precheck(storeUrl, productUrl) {
  let u;
  try { u = normalizeStoreUrl(storeUrl); } catch { return 'That does not look like a store address. Use something like yourstore.com.'; }
  if (productUrl) {
    try {
      const p = normalizeStoreUrl(productUrl);
      if (storeDomain(p.href) !== storeDomain(u.href) || !/\/products\//.test(p.pathname)) return `The product link should be on ${storeDomain(u.href)} and contain /products/.`;
    } catch { return 'That product link is not a valid address.'; }
  }
  try {
    const r = await probe.fetch(`${u.origin}/products.json?limit=1`, { timeoutMs: 7000, maxBytes: 3_000_000 });
    if (r.status === 404) {
      const h = await probe.fetch(`${u.origin}/`, { timeoutMs: 7000, maxBytes: 5_000_000 });
      if (h.ok && !/shopify/i.test(h.text())) return 'That site does not run on Shopify. We only work with Shopify stores for now.';
    }
  } catch (e) {
    if (e.code === 'blocked_host' || /ENOTFOUND|EAI_NONAME/.test(e.code || e.cause?.code || '')) return 'We could not find that site. Check the address.';
  }
  return null;
}

async function postFree(req) {
  const f = await readForm(req);
  const v = { store: (f.get('store') || '').trim(), email: (f.get('email') || '').trim(), product: (f.get('product') || '').trim() };
  const ref = refCode(f.get('ref')); const again = (error, status = 422) => html(V.freePage({ error, v, ref }), status);
  if (!switches().samples.on) return html(V.freePage(), 503);
  if (f.get('company_fax')) return html(V.checkInbox());
  if (!allow('free-ip', clientIp(req), 6, 3600)) return again('Too many requests from your network. Please try again in an hour.', 429);
  const email = O.normEmail(v.email);
  if (!email) return again('Check the email address.');
  const bad = await precheck(v.store, v.product);
  if (bad) return again(bad);
  const r = allow('free-mail', email, 3, 86400) ? O.requestSample({ email, storeUrl: v.store, productUrl: v.product ? normalizeStoreUrl(v.product).href : null, source: source(ref) }) : { result: 'limited' };
  logEvent('sample_form', r.orderId || null, { result: r.result });
  return html(V.checkInbox());
}

function confirm(req, token) {
  const t = readToken('confirm', token); const o = t && O.getOrder(t.id);
  if (!o) return html(V.messagePage('This link is not valid', 'It may be incomplete, or the request may have been deleted. Ask for a new one.', { cta: ['Get 2 free ads', '/free'] }), 404);
  if (o.status !== 'pending_confirm') return redirect(orderUrl(o.id));
  if (t.expired) return html(V.messagePage('This link has expired', 'Links work for 48 hours. Ask for a new one.', { cta: ['Get 2 free ads', '/free'] }), 410);
  if (req.method !== 'POST') return html(V.confirmPage(token, o)); // los lectores de correo abren enlaces: el GET no hace nada
  const r = O.confirmSample(o.id);
  if (r === 'taken') return html(V.messagePage('This store already had its free set', 'We make one free set per store. You can order a full pack at any time.', { cta: ['See pricing', '/#pricing'] }), 409);
  if (r === 'full') return html(V.messagePage('We are full this week', 'We limit how many free sets we make. Open the link in your email again in a few days, or ask for a new one.'), 503);
  return redirect(orderUrl(o.id));
}

async function postOrder(req) {
  if (!switches().payments.on) return html(V.orderPage(), 503);
  const f = await readForm(req);
  const v = Object.fromEntries(['store', 'email', 'product', 'competitors'].map((k) => [k, (f.get(k) || '').trim()]));
  const plan = PLANS[f.get('plan')]?.mode ? f.get('plan') : null; const ref = refCode(f.get('ref'));
  const again = (error, status = 422) => html(V.orderPage({ plan: plan || 'pack10', error, v, ref }), status);
  if (f.get('company_fax')) return again('Please try again.');
  if (!allow('order-ip', clientIp(req), 12, 3600)) return again('Too many attempts. Please try again in an hour.', 429);
  if (!plan) return again('Choose a plan.');
  const email = O.normEmail(v.email); if (!email) return again('Check the email address.');
  if (f.get('agree') !== 'yes') return again('Please accept the terms to continue.');
  const competitors = v.competitors.split(/[,\n]/).map((s) => s.trim().slice(0, 80)).filter(Boolean).slice(0, 3);
  const bad = await precheck(v.store, v.product); if (bad) return again(bad);
  const { order } = O.createPaidOrder({ email, plan, storeUrl: v.store, productUrl: v.product ? normalizeStoreUrl(v.product).href : null, competitors, source: source(ref) });
  try {
    const s = await createCheckout(order, email);
    O.patchNotes(order.id, { sessionId: s.id });
    return redirect(s.url);
  } catch (e) {
    O.setStatus(order.id, 'failed', ['pending_confirm'], 'checkout_expired');
    logEvent('alert', 'checkout_failed', { code: e.code || e.name });
    return again('We could not open the payment page. Nothing was charged. Please try again in a few minutes.', 502);
  }
}

async function webhook(req) {
  const raw = await readBody(req, 1_000_000);
  let event;
  try { event = verifyWebhook(raw, req.headers['stripe-signature']); } catch (e) {
    logEvent('webhook_rejected', null, { reason: e.message.slice(0, 80) });
    return text('invalid signature', undefined, 400);
  }
  return text(handleEvent(event));
}

const readBrief = (id) => { const p = join(config().dataDir, 'orders', id, 'brief.json'); try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const cell = (s) => { const v = String(s ?? ''); return `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`; };

function zip(o) {
  const { ads } = o.result; const brief = readBrief(o.id); const entries = [];
  const copy = ads.map((a) => [`${a.id}: ${a.headline}`, '', 'Primary text:', a.primaryText, '', 'Headline:', a.metaHeadline, '', `Why: ${V.whyText(a)}`].join('\n')).join('\n\n----------------\n\n');
  const rows = [['ad', 'claim', 'exact source text', 'source', 'link'], ...ads.flatMap((a) => V.evidenceRows(a, brief).map((r) => [a.id, r.claim, r.quote, r.source, r.url || '']))];
  entries.push({ name: 'copy.txt', data: `${copy}\n` }, { name: 'evidence.csv', data: `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n` });
  for (const a of ads) for (const f of a.files) entries.push({ name: `${a.id}-${f.format}.png`.replace(/[^\w.-]/g, '_'), path: join(config().dataDir, f.path) });
  return { status: 200, headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="ads-${storeDomain(o.store_url).replace(/[^\w.-]/g, '_')}.zip"`, 'cache-control': 'private, no-store' }, body: Readable.from(zipStream(entries)) };
}

/** Reseñas pegadas: una por línea y con sus estrellas delante; sin estrellas no se puede citar ninguna. */
export function pastedCsv(text) {
  const rows = String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const parsed = rows.map((l) => /^([1-5])\s*(?:\/\s*5|stars?|★|⭐)?\s*[|\t]\s*(\S.*)$/iu.exec(l));
  const wrong = parsed.findIndex((m) => !m);
  if (wrong >= 0) return { error: `Review ${wrong + 1} does not start with its stars. Put one review on each line, with the stars, a bar and then the text, like this: 5 | She takes these like a treat.` };
  return { csv: parsed.length ? `rating,text\n${parsed.map((m) => `${m[1]},"${m[2].replace(/"/g, '""')}"`).join('\n')}\n` : '' };
}

const FLASH = { go: 'Got it. We are making the ads we can support now, and we refund the rest.', product: 'Saved. We will use that product next month.', canceled: 'Canceled. You keep the month you paid for, and you will not be charged again.', reviews: 'Thanks. We are working on your ads again.', revision: 'Got it. We are making your replacements now, and this page will show them.' };

async function orderRoutes(req, url, [token, action, ...rest]) {
  const t = readToken('order', token); let o = t && O.getOrder(t.id);
  if (!o) return notFound();
  if (o.revision_of) return redirect(orderUrl(o.revision_of));
  const base = `/o/${token}`; const post = req.method === 'POST';
  const show = async (extra = {}, status = 200) => {
    if (o.status === 'pending_confirm' && o.notes.sessionId && allow('reconcile', o.id, 6, 60)) { await reconcileOrder(o.id).catch(() => {}); o = O.getOrder(o.id); }
    const rev = db().prepare('SELECT status FROM orders WHERE external_ref=?').get(`rev:${o.id}`);
    const revision = rev && ({ queued: 1, running: 1 }[rev.status] ? 'We are replacing the ads you marked. This usually takes a few minutes; reload the page to see them.' : 'Your free revision for this order has been used.');
    return html(V.orderStatusPage(o, { token, brief: o.result && readBrief(o.id), flash: FLASH[url.searchParams.get('ok')], revision, refunding: refundUnderWay(o.id), ...extra }), status);
  };
  if (!action) return post ? notFound() : show();
  const open = o.status === 'delivered' && !o.notes.filesPurged && !o.notes.disputed && o.result.ads.length;
  if (!post) {
    if (!open) return notFound();
    if (action === 'ads.zip') return zip(o);
    if (action === 'f') {
      const f = o.result.ads.find((a) => a.id === rest[0])?.files.find((x) => `${x.format}.png` === rest[1]);
      return (f && file(join(config().dataDir, 'orders'), f.path.split(sep).slice(1).join(sep), { 'cache-control': 'private, max-age=3600', ...(url.searchParams.has('dl') ? { 'content-disposition': `attachment; filename="${rest[0].replace(/[^\w-]/g, '_')}-${f.format}.png"` } : {}) })) || notFound();
    }
    return notFound();
  }
  if (!allow('order-post', o.id, 20, 3600)) return show({ error: 'Too many attempts. Please try again in an hour.' }, 429);
  if (action === 'reviews' && o.status === 'needs_input') {
    const f = await readMultipart(req, 2_600_000);
    const upload = (f.file || '').replace(/^\uFEFF/, '');
    const again = (error) => show({ error, paste: f.paste }, 422);
    if (f.real !== 'yes') return again('Please confirm that the reviews are real.');
    const { csv, error } = upload.trim() ? { csv: upload } : pastedCsv(f.paste);
    if (error) return again(error);
    if (upload.trim() && !/rating|score|stars?\b/i.test(upload.trim().split(/\r?\n/)[0])) return again('That file has no column with the star rating, and we only quote reviews of four stars or more. Export it again with the rating, or add a column named "rating".');
    if (csv.includes('\0') || csv.split('\n').filter((l) => l.trim()).length < 6) return again('We need at least five reviews. Upload a CSV with a header row, or paste one review per line, like this: 5 | She takes these like a treat.');
    const n = (o.notes.csvCount || 0) + 1;
    const file = join(O.orderDir(o.id), 'reviews.csv');
    writeFileSync(file, csv); writeFileSync(`${file}.json`, JSON.stringify({ productUrl: o.notes.askProduct || o.product_url || null }));
    rmSync(join(O.orderDir(o.id), 'brief.json'), { force: true }); // se investiga otra vez, ahora con estas reseñas
    O.patchNotes(o.id, { csvCount: n });
    if (O.setStatus(o.id, 'queued', ['needs_input'], null)) O.enqueueProduce(o.id, `csv${n}`);
    logEvent('reviews_uploaded', o.id, { n });
    return redirect(`${base}?ok=reviews`);
  }
  if (action === 'go') return O.goAhead(o) ? redirect(`${base}?ok=go`) : show({ error: 'This order is not waiting for reviews.' }, 409);
  const f = await readForm(req);
  if (action === 'revise') {
    const ids = [...new Set(f.getAll('ad'))].filter((id) => o.result?.ads.some((a) => a.id === id)); const reason = f.get('reason'); const product = (f.get('product') || '').trim();
    if (!O.canRevise(o)) return show({ error: 'The free revision for this order was already used or has expired.' }, 409);
    if (!ids.length || !Object.hasOwn(O.REVISION_REASONS, reason || '')) return show({ error: 'Mark at least one ad and choose what is wrong.' }, 422);
    if (reason === 'product' && !product) return show({ error: 'Add the link of the correct product so we use the right one.' }, 422);
    const bad = product && await precheck(o.store_url, product); if (bad) return show({ error: bad }, 422);
    O.requestRevision(o, { adIds: ids, reason, productUrl: reason === 'product' ? normalizeStoreUrl(product).href : null });
    return redirect(`${base}?ok=revision`);
  }
  const { subId } = o.notes; if (!subId) return notFound();
  if (action === 'product') {
    const product = (f.get('product') || '').trim(); const bad = product && await precheck(o.store_url, product);
    if (bad) return show({ error: bad }, 422);
    kvSet(`sub_product:${subId}`, product ? normalizeStoreUrl(product).href : ''); return redirect(`${base}?ok=product`);
  }
  try {
    if (action === 'cancel') {
      await stripe('POST', `/v1/subscriptions/${subId}`, { cancel_at_period_end: true });
      kvSet(`sub:${subId}`, { rootId: o.id, status: 'active', ...kvGet(`sub:${subId}`), cancelAtPeriodEnd: true });
      logEvent('cancel_requested', o.id); return redirect(`${base}?ok=canceled`);
    }
    if (action === 'portal') {
      const customer = O.stripeCustomerOf(o) || (await stripe('GET', `/v1/subscriptions/${subId}`)).customer;
      return redirect((await stripe('POST', '/v1/billing_portal/sessions', { customer, return_url: orderUrl(o.id), ...(process.env.STRIPE_PORTAL_CONFIG ? { configuration: process.env.STRIPE_PORTAL_CONFIG } : {}) })).url);
    }
  } catch (e) {
    logEvent('alert', 'billing_action_failed', { action, code: e.code });
    return show({ error: action === 'cancel' ? 'We could not reach Stripe, so the plan is NOT canceled yet. Please press the button again in a minute.' : 'We could not open the billing page. Please try again in a few minutes.' }, 502);
  }
  return notFound();
}

const countView = (path) => db().prepare("INSERT INTO kv VALUES(?,'1',?) ON CONFLICT(key) DO UPDATE SET value=CAST(value AS INTEGER)+1").run(`pv:${now().slice(0, 10)}:${path}`, now());
let growthRoutes; let growthMap;
async function growth(req, url) {
  if (growthRoutes === undefined) {
    try { ({ growthRoutes, growthSitemap: growthMap } = await import('../growth/routes.mjs')); } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; growthRoutes = null; }
  }
  return growthRoutes ? growthRoutes(req, url) : null;
}

export async function route(req, url) {
  const p = url.pathname; const get = req.method === 'GET' || req.method === 'HEAD'; const post = req.method === 'POST';
  if (!get && !post) return text('method not allowed', undefined, 405);
  if (p === '/stripe/webhook') return post ? webhook(req) : notFound();
  if (p === '/healthz') { db().prepare('SELECT 1').get(); return text('ok'); }
  if (get && p.startsWith('/assets/')) return file(V.PUBLIC, p.slice(8), { 'cache-control': 'public, max-age=86400' }) || notFound();
  if (get && p.startsWith('/examples/')) return file(join(V.PUBLIC, 'examples'), p.slice(10), { 'cache-control': 'public, max-age=86400' }) || notFound();
  // captación primero: la baja con un clic llega sin Origin y ellos validan lo suyo
  const g = await growth(req, url); if (g) return g;
  if (post && !sameOrigin(req)) return html(V.messagePage('Please send the form from our site', 'Your browser did not say where this form came from, so we did not process it.', { cta: ['Go to the home page', '/'] }), 403);
  const ref = refCode(url.searchParams.get('ref'));
  if (get && V.legal[p]) return html(V.legal[p]());
  if (p === '/' && get) { countView('/'); return html(V.landing({ ref })); }
  if (p === '/free') { if (post) return postFree(req); countView('/free'); return html(V.freePage({ ref })); }
  if (p === '/order') { if (post) return postOrder(req); countView('/order'); const plan = url.searchParams.get('plan'); return html(V.orderPage({ plan: PLANS[plan]?.mode ? plan : 'pack10', ref })); }
  if (p === '/robots.txt' && get) return text(`User-agent: *\nDisallow: /o/\nDisallow: /confirm/\nSitemap: ${config().publicUrl}/sitemap.xml\n`);
  if (p === '/sitemap.xml' && get) return text(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...['/', '/free', '/order', ...Object.keys(V.legal)].map((x) => ({ loc: config().publicUrl + x })), ...(growthMap?.() || [])].map((x) => `<url><loc>${x.loc}</loc>${x.lastmod ? `<lastmod>${x.lastmod}</lastmod>` : ''}</url>`).join('')}</urlset>`, 'application/xml');
  const m = /^\/(o|confirm)\/([\w.-]+)(?:\/(.+))?$/.exec(p);
  if (m?.[1] === 'confirm' && !m[3]) return confirm(req, m[2]);
  if (m?.[1] === 'o') return orderRoutes(req, url, [m[2], ...(m[3] ? m[3].split('/') : [])]);
  return notFound();
}

export function createServer({ log = () => {} } = {}) {
  appSecret(); // sin secreto válido no se arranca
  const server = http.createServer(async (req, res) => {
    const t0 = Date.now(); let out; let path = '?';
    try {
      const url = new URL(req.url, 'http://local');
      path = url.pathname.replace(/^\/(o|confirm)\/[^/]+/, '/$1/:token').replace(/^\/(u|partners\/me)\/.+/, '/$1/:token').slice(0, 80);
      if (req.headers['x-forwarded-for'] && !proxyHops()) alertOnce('proxy_hops_unset');
      out = await route(req, url);
    } catch (e) {
      if (e.status) out = html(V.messagePage(e.status === 413 ? 'That is too large' : 'We could not read that form', 'Go back and try again.'), e.status);
      else {
        console.error(`error ${path} ${e.name} ${e.code || ''} ${(e.stack || '').split('\n')[1]?.trim() || ''}`);
        logEvent('alert', 'http_error', { path, code: e.code || e.name });
        out = html(V.messagePage('Something went wrong', 'It is our fault, not yours. Please try again in a minute.'), 500);
      }
    }
    const headers = { ...securityHeaders, ...(isProd() ? { 'strict-transport-security': 'max-age=31536000' } : {}), ...(path.startsWith('/o/') || path.startsWith('/confirm/') ? { 'x-robots-tag': 'noindex' } : {}), ...out.headers };
    if (!req.complete && req.method === 'POST') headers.connection = 'close';
    res.writeHead(out.status, headers);
    if (req.method === 'HEAD') { out.body?.destroy?.(); res.end(); } else if (out.body?.pipe) await pipeline(out.body, res).catch(() => res.destroy()); else res.end(out.body);
    log(`${req.method} ${path} ${out.status} ${Date.now() - t0}ms`);
  });
  server.requestTimeout = 60_000; server.headersTimeout = 15_000;
  return server;
}

/** Bucle del trabajador: de uno en uno. Lo diario va aparte para no hacer esperar a un pedido. */
export function startLoops({ idleMs = 2000 } = {}) {
  let stop = false; let daily = false; let last = 0;
  const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const work = (async () => {
    while (!stop) {
      let ran = false;
      try {
        if (Date.now() - last > 60_000) { last = Date.now(); sweep(); }
        ran = await runOne();
      } catch (e) { console.error(`worker ${e.code || e.name}`); await pause(5000); }
      if (!ran && !stop) await pause(idleMs);
    }
  })();
  const tick = async () => {
    if (daily || stop) return;
    daily = true;
    try { const { dailyTick } = await import('../ops.mjs'); await dailyTick(); } catch (e) { console.error(`daily ${e.code || e.name}`); } finally { daily = false; }
  };
  const first = setTimeout(tick, 15_000); const timer = setInterval(tick, 3600_000);
  return async () => { stop = true; clearTimeout(first); clearInterval(timer); await Promise.race([work, pause(8000)]); };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const c = config();
  let server;
  try { server = createServer({ log: (l) => console.log(l) }); } catch (e) { console.error(e.message); process.exit(1); }
  if (isProd() && (!c.publicUrl.startsWith('https://') || mailDryRun())) { console.error('In production PUBLIC_URL must be https and MAIL_DRY_RUN must be off'); process.exit(1); }
  await (await import('../creative/render.mjs')).checkStudio(); // antes de abrir: decide si se puede vender
  server.listen(c.port, () => {
    console.log(`${siteName()} on ${c.publicUrl} (port ${c.port})`);
    for (const [k, s] of Object.entries(switches())) console.log(`  ${k}: ${s.on ? 'ON' : 'OFF'}${s.reason ? ` (${s.reason})` : ''}`);
    if (mailDryRun()) console.log(`  MAIL_DRY_RUN: no email is sent, messages are written to ${join(c.dataDir, 'outbox')}`);
  });
  const stop = startLoops();
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, async () => { server.close(); await stop(); process.exit(0); });
}
