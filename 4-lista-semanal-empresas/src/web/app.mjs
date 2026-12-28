// Rutas del sitio con la interfaz estándar Request → Response.
import { createHash } from 'node:crypto';
import { isIPv6 } from 'node:net';
import { newId, niches, sha } from '../core/util.mjs';
import { subscribe, confirm, unsubscribe, removeCompany, confirmRemoval, peekConfirm, peekUnsubscribe, peekRemoval } from '../growth/index.mjs';
import { allow, cleanSource, commerce, count, currentIssue, findNiche, pipeline, siteUrl, DAY } from '../growth/shared.mjs';
import { stopped } from '../growth/measure.mjs';
import { CSS } from '../growth/style.mjs';
import * as page from '../growth/pages.mjs';

// Solo la portada lleva un script, el de su escena, servido desde aquí.
const csp = (script) => [
  "default-src 'none'", ...(script ? ["script-src 'self'"] : []), `style-src 'sha256-${createHash('sha256').update(CSS).digest('base64')}'`, "font-src 'self'", "img-src 'self'",
  // Stripe está porque algunos navegadores aplican form-action también a la redirección que sigue al POST.
  "form-action 'self' https://checkout.stripe.com https://billing.stripe.com", "base-uri 'none'", "frame-ancestors 'none'",
].join('; ');
const HEADERS = {
  'content-security-policy': csp(false), 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'cross-origin-opener-policy': 'same-origin',
  'strict-transport-security': 'max-age=63072000', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};
// En las páginas con enlace firmado el secreto va en la dirección: ni caché, ni buscadores, ni referencia a terceros.
const PRIVATE = { 'cache-control': 'private, no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' };
const PUBLIC = { 'cache-control': 'no-cache', 'referrer-policy': 'strict-origin-when-cross-origin' };

const respond = (body, { status = 200, type = 'text/html; charset=utf-8', open = false, headers = {} } = {}) =>
  new Response(body, { status, headers: { ...HEADERS, ...(open ? PUBLIC : PRIVATE), 'content-type': type, ...headers } });
const go = (url) => new Response(null, { status: 303, headers: { ...HEADERS, ...PRIVATE, location: url } });

class HttpError extends Error { constructor(status, title, line) { super(title); Object.assign(this, { status, title, line }); } }

async function readBody(req, max) {
  if (Number(req.headers.get('content-length')) > max) throw new HttpError(413, 'That was too much data', 'Go back and send a shorter form.');
  const chunks = []; let size = 0;
  if (req.body) for await (const c of req.body) {
    size += c.byteLength;
    if (size > max) throw new HttpError(413, 'That was too much data', 'Go back and send a shorter form.');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
async function form(req) {
  const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/x-www-form-urlencoded') throw new HttpError(415, 'We could not read that form', 'Go back, reload the page and try again.');
  return new URLSearchParams((await readBody(req, 16 * 1024)).toString('utf8'));
}

// Sec-Fetch-Site manda: en las páginas con no-referrer el navegador envía «Origin: null» aunque sea la misma web.
function sameOrigin(req, url, ctx) {
  const site = req.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = req.headers.get('origin');
  return origin === url.origin || (Boolean(ctx.env.SITE_URL) && origin === new URL(ctx.env.SITE_URL).origin);
}

const net64 = (ip) => {
  const [head, tail] = ip.toLowerCase().split('%')[0].split('::').map((p) => (p ? p.split(':') : []));
  const all = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  return all.slice(0, 4).map((x) => parseInt(x, 16).toString(16)).join(':');
};
// Para limitar abusos hace falta distinguir visitantes, no conocerlos: huella con clave que cambia cada día y se borra a los dos.
const visitor = (req, ctx) => {
  const raw = req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim() ?? '';
  // En IPv6 una sola conexión dispone de todo un /64: cuenta como un visitante.
  const ip = isIPv6(raw) && !raw.includes('.') ? net64(raw) : raw;
  return sha(`${ctx.env.LSE_SECRET}|${ctx.now().toISOString().slice(0, 10)}|${ip}`).slice(0, 24);
};

const BOT = /bot|crawl|spider|slurp|preview|monitor|curl|wget|python|headless|lighthouse|facebookexternalhit|scan/i;
async function view(req, ctx, nicheId, source) {
  if (req.method !== 'GET' || BOT.test(req.headers.get('user-agent') ?? 'bot') || /prefetch/.test(req.headers.get('sec-purpose') ?? '')) return;
  try { await count(ctx, 'view', nicheId, source); } catch { ctx.log('view not counted'); }
}

const message = (ctx, m, opts) => respond(page.messagePage(ctx, m), opts);
const badLink = (ctx, line) => message(ctx, { title: "This link doesn't work", lines: [line] }, { status: 404 });
const LIST_LINK = 'It may be incomplete, or the subscription has ended. Open the link in your most recent weekly email.';

const NOT_SENT = 'We could not send the email just now, so nothing has changed. Please try again later.';
const BUSY = 'We are getting more requests than usual. Please try again in an hour.';

async function access(ctx, token, week) {
  const a = token && await (await commerce(ctx)).issueForToken(ctx, token, week || null);
  return a ? { ...a, niche: findNiche(a.sub.niche) } : null;
}
const refundable = (ctx, sub) => !sub.refundedAt && !sub.refundRequestedAt && ctx.now() - new Date(sub.startedAt) <= 14 * DAY;

const GET = {
  async '/'(req, url, ctx) {
    const source = cleanSource(url.searchParams.get('utm_source'));
    const cards = await Promise.all(niches().map(async (niche) => ({ niche, companies: (await currentIssue(ctx, niche.id))?.items.length ?? null })));
    return respond(page.homePage(ctx, { cards, source }), { open: true, headers: { 'content-security-policy': csp(true) } });
  },
  async '/confirm'(req, url, ctx) {
    const t = url.searchParams.get('token'), r = await peekConfirm(ctx, t);
    if (!r.ok) return badLink(ctx, 'Confirmation links last 7 days and only the newest one counts. Sign up again to get a new one.');
    return message(ctx, { title: 'Confirm your email', lines: [`Press the button and we'll send your free ${findNiche(r.niche).name} sample, then one email a week.`], form: page.actionForm('/confirm', t, 'Confirm and send my sample') });
  },
  async '/unsubscribe'(req, url, ctx) {
    const t = url.searchParams.get('token');
    if (!peekUnsubscribe(ctx, t).ok) return badLink(ctx, 'It may have been cut off by your email app. Use the unsubscribe link in the latest email you have from us.');
    return message(ctx, { title: 'Stop the free emails?', lines: ['Press the button and we won\'t send you any more of them. A paid subscription is separate and is not affected.'], form: page.actionForm('/unsubscribe', t, 'Unsubscribe') });
  },
  async '/list'(req, url, ctx) {
    const token = url.searchParams.get('t'), a = await access(ctx, token, url.searchParams.get('week'));
    if (!a) return badLink(ctx, LIST_LINK);
    if (a.sub.status === 'past_due') return message(ctx, { title: 'Your last payment failed', lines: ['Update your card and the list opens again.'], link: { href: `/account?t=${encodeURIComponent(token)}`, label: 'Go to billing' } }, { status: 402 });
    if (!a.issue && url.searchParams.get('week')) return badLink(ctx, 'That issue is not part of your subscription.');
    return respond(page.listPage(ctx, { niche: a.niche, sub: a.sub, issue: a.issue, weeks: a.issues.map((i) => i.week), token }));
  },
  async '/list.csv'(req, url, ctx) {
    const a = await access(ctx, url.searchParams.get('t'), url.searchParams.get('week'));
    if (!a?.issue) return badLink(ctx, LIST_LINK);
    return respond((await commerce(ctx)).toCsv(a.issue), { type: 'text/csv; charset=utf-8', headers: { 'content-disposition': `attachment; filename="${a.niche.id}-${a.issue.week}.csv"` } });
  },
  async '/account'(req, url, ctx) {
    const token = url.searchParams.get('t'), a = await access(ctx, token);
    return a ? respond(page.accountPage(ctx, { niche: a.niche, sub: a.sub, token, refundable: refundable(ctx, a.sub) })) : badLink(ctx, LIST_LINK);
  },
  async '/terms'(req, url, ctx) { return respond(page.termsPage(ctx, { niches: niches() }), { open: true }); },
  async '/privacy'(req, url, ctx) { return respond(page.privacyPage(ctx), { open: true }); },
  async '/remove'(req, url, ctx) {
    const t = url.searchParams.get('token');
    if (!t) return respond(page.removePage(ctx), { open: true });
    const r = peekRemoval(ctx, t);
    if (!r.ok) return badLink(ctx, 'Removal links last 7 days. Ask for a new one on the removal page.');
    return message(ctx, { title: `Remove ${r.domain}?`, lines: ['We take it out of the current lists and leave it out of new ones.'], form: page.actionForm('/remove', t, 'Remove this company') });
  },
  async '/sitemap.xml'(req, url, ctx) {
    const base = siteUrl(ctx), urls = [[`${base}/`], [`${base}/terms`], [`${base}/privacy`], [`${base}/remove`]];
    for (const n of niches()) { const i = await currentIssue(ctx, n.id); if (i && !await stopped(ctx, n.id)) urls.push([`${base}/n/${n.id}`, i.publishedAt]); }
    return respond(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map(([loc, mod]) => `<url><loc>${loc}</loc>${mod ? `<lastmod>${mod.slice(0, 10)}</lastmod>` : ''}</url>`).join('')}</urlset>`, { open: true, type: 'application/xml; charset=utf-8' });
  },
  async '/robots.txt'(req, url, ctx) {
    // Las páginas con enlace firmado no se bloquean aquí: el buscador tiene que poder leer su «noindex».
    return respond(`User-agent: *\nAllow: /\nSitemap: ${siteUrl(ctx)}/sitemap.xml\n`, { open: true, type: 'text/plain; charset=utf-8' });
  },
  async '/healthz'(req, url, ctx) {
    await ctx.store.get('flags', 'health');
    return respond('ok\n', { type: 'text/plain; charset=utf-8' });
  },
};

const NOTICE = {
  success: { title: 'Payment received.', text: 'Your private link is on its way to the email you used at checkout.' },
  cancel: { title: 'Checkout closed.', text: 'You were not charged.' },
};
async function nichePage(req, url, ctx, id) {
  const niche = findNiche(id);
  if (!niche) return null;
  const source = cleanSource(url.searchParams.get('utm_source')), back = url.searchParams.get('checkout');
  const [issue, vol, sale, past] = await Promise.all([
    currentIssue(ctx, id), (await pipeline(ctx)).volume(ctx, id), (await commerce(ctx)).sellable(ctx, id), ctx.store.list('issues', { prefix: `${id}:` }),
  ]);
  const html = page.nichePage(ctx, { niche, issue, avg: vol?.avg ?? 0, weeks: Number(vol?.weeks ?? 0), sale, source, notice: Object.hasOwn(NOTICE, back ?? '') ? NOTICE[back] : null, history: past.slice(-4).map((r) => ({ week: r.data.week, n: r.data.items.length })) });
  if (!back) await view(req, ctx, id, source);
  return respond(html, { open: true });
}

const POST = {
  async '/subscribe'(f, url, ctx) {
    const r = await subscribe(ctx, { email: f.get('email'), niche: f.get('niche'), source: f.get('source') });
    if (r.ok) return message(ctx, { title: 'Check your inbox', lines: ["If that address can get our emails, there's a message there now. Open it and follow the link to finish.", 'Nothing there after a few minutes? Look in spam.'] });
    const [status, line] = { email: [400, "That email address doesn't look right. Go back and check it."], niche: [400, 'Go back and pick one of the lists.'], busy: [429, BUSY] }[r.error] ?? [503, NOT_SENT];
    return message(ctx, { title: "That didn't go through", lines: [line], link: { href: '/#free', label: 'Go back and try again' } }, { status });
  },
  async '/confirm'(f, url, ctx) {
    const r = await confirm(ctx, f.get('token'));
    if (!r.ok) return badLink(ctx, 'Confirmation links last 7 days and only the newest one counts. Sign up again to get a new one.');
    const issue = await currentIssue(ctx, r.niche);
    return message(ctx, { title: "You're in", lines: [issue ? 'Your free sample goes out in the next daily send.' : "There's no issue for this list yet. Your sample goes out as soon as the first one is published."], link: { href: `/n/${r.niche}`, label: 'Back to the list page' } });
  },
  async '/unsubscribe'(f, url, ctx) {
    const r = await unsubscribe(ctx, f.get('token') ?? url.searchParams.get('token'));
    return r.ok ? message(ctx, { title: "You're unsubscribed", lines: ["We won't send you the free email again."] }) : badLink(ctx, 'It may have been cut off by your email app. Use the unsubscribe link in the latest email you have from us.');
  },
  async '/checkout'(f, url, ctx) {
    const n = findNiche(f.get('niche')), source = cleanSource(f.get('source'));
    if (!n) throw new HttpError(400, 'Which list?', 'Go back and pick one of the lists.');
    const c = await commerce(ctx), back = { href: `/n/${n.id}#price`, label: 'Back to the list page' };
    const r = await c.startCheckout(ctx, { niche: n.id, termsAccepted: f.get('terms') === 'yes', source });
    if (r.url) {
      try { await count(ctx, 'checkout', n.id, source); } catch { ctx.log('checkout not counted'); }
      return go(r.url);
    }
    if (r.error === 'terms') return message(ctx, { title: 'Please accept the terms first', lines: ['Tick the box next to the terms to continue. You have not been charged.'], link: back }, { status: 400 });
    // `stripe` puede ser un fallo puntual con todo configurado: entonces la razón de sellable() no lo explica.
    const sale = await c.sellable(ctx, n.id);
    const line = sale.ok ? 'Our payment provider did not answer. Try again in a few minutes.' : page.blockedReason(n, sale);
    return message(ctx, { title: "You can't subscribe right now", lines: [line, 'You have not been charged.'], link: back }, { status: sale.ok ? 503 : 409 });
  },
  async '/account/portal'(f, url, ctx) {
    const a = await access(ctx, f.get('t'));
    if (!a) return badLink(ctx, LIST_LINK);
    const to = await (await commerce(ctx)).portalUrl(ctx, a.sub);
    return to ? go(to) : message(ctx, { title: "Billing didn't open", lines: ['Stripe did not answer. Try again in a few minutes.'], link: { href: `/account?t=${encodeURIComponent(f.get('t'))}`, label: 'Back to your account' } }, { status: 503 });
  },
  async '/account/refund'(f, url, ctx) {
    const a = await access(ctx, f.get('t'));
    if (!a) return badLink(ctx, LIST_LINK);
    const r = await (await commerce(ctx)).refundFirstPayment(ctx, a.sub);
    if (r.ok) return message(ctx, { title: 'Your refund is on its way', lines: ["We returned your first payment and canceled the subscription. You won't be charged again. Your bank may take 5 to 10 days to show it."] });
    if (r.reason === 'pending') return message(ctx, { title: 'We have your refund request', lines: ['Stripe did not finish it right away. We keep retrying on our own, so you do not need to ask again.'] }, { status: 202 });
    const line = { expired: 'The 14 days after your first payment are over. You can still cancel at any time.', used: 'The refund was already used once with this email address. You can still cancel at any time.' }[r.reason] ?? 'We could not find that payment.';
    return message(ctx, { title: "This payment can't be refunded", lines: [line], link: { href: `/account?t=${encodeURIComponent(f.get('t'))}`, label: 'Back to your account' } }, { status: 409 });
  },
  async '/remove'(f, url, ctx) {
    if (f.get('token')) {
      const r = await confirmRemoval(ctx, f.get('token'));
      return r.ok ? message(ctx, { title: r.matched ? `${r.domain} is off our lists` : `${r.domain} is blocked`, lines: [
        r.matched ? 'It no longer shows on current lists and new ones leave it out. Copies that customers already downloaded are out of our reach.' : 'No listing on our lists has that website saved. The domain is now blocked.',
        ...(r.review ? ["Some listings don't show a website. Within about a week we check whether any of them is yours, and take it off if so. You don't need to do anything else."] : []),
      ] }) : badLink(ctx, 'Removal links last 7 days. Ask for a new one on the removal page.');
    }
    const email = f.get('email') ?? '', site = f.get('site') ?? '';
    const r = await removeCompany(ctx, { email, site });
    if (r.ok) return message(ctx, { title: 'Check your inbox', lines: ['We sent a link to that address. Follow it to confirm the removal.'] });
    const [status, error] = {
      email: [400, "That email address doesn't look right."], site: [400, 'Enter the website as example.com.'],
      'free-mail': [400, 'Use an email at the company\'s own domain, not a free mail service.'], mismatch: [400, 'The email has to be at the same domain as the website.'],
      busy: [429, `${BUSY}${page.ogContact(ctx.env) ? ` Or write to ${page.ogContact(ctx.env)} and we'll handle it by email.` : ''}`],
    }[r.error] ?? [503, NOT_SENT];
    return respond(page.removePage(ctx, { error, email: email.slice(0, 254), site: site.slice(0, 253) }), { status });
  },
};

async function route(req, ctx) {
  const url = new URL(req.url), path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : '/';
  const isNiche = path.startsWith('/n/'), canGet = isNiche || Object.hasOwn(GET, path), canPost = path === '/stripe/webhook' || Object.hasOwn(POST, path);
  const notFound = () => message(ctx, { title: 'Page not found', lines: ['The address may be old or mistyped.'], link: { href: '/', label: 'See all lists' } }, { status: 404 });
  if (!canGet && !canPost) return notFound();
  if (canGet && (req.method === 'GET' || req.method === 'HEAD')) return isNiche ? (await nichePage(req, url, ctx, path.slice(3))) ?? notFound() : GET[path](req, url, ctx);
  if (!canPost || req.method !== 'POST') {
    return message(ctx, { title: "That doesn't work here", lines: ['Go back and use the button on the page.'] }, { status: 405, headers: { allow: [canGet && 'GET, HEAD', canPost && 'POST'].filter(Boolean).join(', ') } });
  }
  if (path === '/stripe/webhook') {
    const r = await (await commerce(ctx)).handleStripeWebhook(ctx, await readBody(req, 1024 * 1024), req.headers.get('stripe-signature'));
    return respond(r.body, { status: r.status, type: 'text/plain; charset=utf-8' });
  }
  // La baja de un clic la manda el servidor de correo, sin origen; la autoriza el enlace firmado.
  if (path !== '/unsubscribe' && !sameOrigin(req, url, ctx)) throw new HttpError(403, 'That request came from somewhere else', 'Open the page on our site and try again.');
  const f = path === '/unsubscribe' && !/urlencoded/i.test(req.headers.get('content-type') ?? '') ? new URLSearchParams() : await form(req);
  if (['/subscribe', '/checkout', '/remove'].includes(path) && !await allow(ctx, `ip:${visitor(req, ctx)}`, 10, 36e5, newId())) throw new HttpError(429, 'Too many tries', BUSY);
  return POST[path](f, url, ctx);
}

export async function handle(request, ctx) {
  // Sin SITE_URL (desarrollo) valen los enlaces de la propia petición; en Vercel tiene que estar puesta.
  if (!ctx.env.SITE_URL && !ctx.env.VERCEL) ctx = { ...ctx, env: { ...ctx.env, SITE_URL: new URL(request.url).origin } };
  let res;
  try { res = await route(request, ctx); } catch (e) {
    if (e instanceof HttpError) res = message(ctx, { title: e.title, lines: [e.line] }, { status: e.status });
    else {
      ctx.log(`web ${request.method} ${new URL(request.url).pathname}: ${e.message}`);
      res = respond('Something went wrong on our side. Please try again in a few minutes.\n', { status: 500, type: 'text/plain; charset=utf-8' });
    }
  }
  return request.method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
}
