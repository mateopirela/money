// Rutas públicas de captación. web/app.mjs llama aquí con lo que no es suyo; null = no es nuestra.
// app.mjs ya comprueba el origen de los POST y pone las cabeceras de seguridad.
import { addDays, normDomain, normEmail, isEmail, signToken, verifyToken, weekKey } from '../core/util.mjs';
import { hit, readForm, visitorKey } from '../web/http.mjs';
import { emailMatches } from './contacts.mjs';
import { alert, call } from './deps.mjs';
import { countVisit } from './metrics.mjs';
import { hideBrand, nicheList, nichePages } from './niches.mjs';
import { bundleCode, COMMISSION_PROPOSAL_PCT, createPartner } from './partners.mjs';
import * as view from './view.mjs';

const LIMITS = { partnerVisitor: 5, partnerAll: 50, fixVisitor: 5, fixAll: 50 };
const LINK_DAYS = 7;
const WEEK = /^\d{4}-\d{2}-\d{2}$/;

// Sin caché compartida: si no, el CDN se come las visitas y un nicho leído parecería muerto.
const html = (body, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, max-age=0' } });
const xml = (body) => new Response(body, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } });

export async function handleGrowthRequest(ctx, request, layout) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  const show = (o, status) => html(layout(o), status);
  const notice = (title, inner, status) => show({ title, noindex: true, body: view.notice(title, inner) }, status);
  const c = { ctx, request, url, show, notice, brand: ctx.config.brand, base: ctx.config.baseUrl };

  const post = { '/partners': partnersPost, '/reports/corrections': fixPost, '/reports/corrections/confirm': fixConfirm }[path];
  if (method === 'POST') return post ? post(c) : null;
  if (method !== 'GET') return null;
  if (path === '/ads-clients') return adsClients(c);
  if (path === '/partners') {
    await countVisit(ctx, request, { page: 'partners', channel: 'partner' });
    return show({ title: 'Partner links for agencies', description: 'Get a tracked link for the Shopify brands you work with.', canonical: '/partners', body: view.partnersPage({ pct: COMMISSION_PROPOSAL_PCT }) });
  }
  if (path === '/reports/corrections') return show({ title: 'Corrections and removals', canonical: path, body: view.correctionsPage({ contact: contactOf(ctx) }) });
  if (path === '/reports/corrections/confirm') return fixAsk(c);
  if (path === '/reports' || path.startsWith('/reports/')) return reports(c, path.split('/').slice(2));
  return null;
}
const contactOf = (ctx) => { const e = normEmail(/<([^<>]+)>\s*$/.exec(ctx.config.email.replyTo || '')?.[1] || ctx.config.email.replyTo); return isEmail(e) ? e : null; };

// ---------- informes ----------
async function reports(c, [slug, week, extra]) {
  const { ctx, request, show, base, brand } = c;
  if (extra) return null;
  if (!slug) {
    const data = await nichePages(ctx);
    await countVisit(ctx, request, { page: 'reports', channel: 'niche' });
    return show({ title: 'Weekly Shopify niche reports', description: 'Prices, stock, launches and long-running ads at US Shopify brands, read from public pages every week.', canonical: '/reports', noindex: !data.niches.length, body: view.indexPage(data, nicheList(ctx)) });
  }
  if (slug === 'feed.xml' && !week) {
    const { niches } = await nichePages(ctx);
    const items = [];
    for (const n of niches) items.push(...feedItems(base, await nichePages(ctx, { slug: n.slug })));
    return xml(view.rss({ title: `${brand}: niche reports`, link: `${base}/reports`, self: `${base}/reports/feed.xml`, items: items.sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 30) }));
  }
  if (!nicheList(ctx).some((n) => n.slug === slug)) return null;
  if (week === 'feed.xml') {
    const data = await nichePages(ctx, { slug });
    return data && xml(view.rss({ title: `${brand}: ${data.niche.name}`, link: `${base}/reports/${slug}`, self: `${base}/reports/${slug}/feed.xml`, items: feedItems(base, data).slice(0, 30) }));
  }
  if (week && !WEEK.test(week)) return null;
  const data = await nichePages(ctx, { slug, week });
  if (!data) return null;
  await countVisit(ctx, request, { page: week ? 'report' : 'niche', channel: 'niche', ref: slug });
  const { niche } = data;
  if (!week) {
    return show({ title: `${niche.name}: weekly prices, launches and ads`, description: view.summaryLine(niche, data.reports[0]), canonical: `/reports/${slug}`, body: view.nichePage(data) });
  }
  const canonical = `/reports/${slug}/${week}`;
  return show({
    title: `${view.headline(niche, data.report.agg)}, ${view.longDate(week)}`, description: view.summaryLine(niche, data.report), canonical,
    jsonLd: view.articleLd({ niche, report: data.report, url: `${base}${canonical}`, brand, baseUrl: base }), body: view.reportPage({ ...data, brand }),
  });
}
const feedItems = (base, { niche, reports: list }) => list.map((r) => ({ title: `${niche.name}: ${view.headline(niche, r.agg)}`, link: `${base}/reports/${niche.slug}/${r.week}`, at: r.publishedAt, text: view.summaryLine(niche, r) }));

// ---------- correcciones y retiradas ----------
// Solo quien lee el correo de la marca puede retirarla. Nadie de nuestro lado interviene.
async function fixPost({ ctx, request, show, notice, base, brand }) {
  const f = await readForm(request);
  const sent = () => notice('Check your inbox', "<p>If we list that brand and the address belongs to it, a link is on its way. It works for a week.</p>");
  if (f.get('company_fax')) return sent();
  const v = { domain: f.get('domain') || '', email: normEmail(f.get('email')), what: f.get('what') === 'remove' ? 'remove' : 'correct' };
  const domain = normDomain(v.domain);
  const errors = {};
  if (!domain) errors.domain = 'Enter the brand\'s website, like yourbrand.com.';
  if (!isEmail(v.email)) errors.email = 'Enter a valid email address.';
  else if (domain && !emailMatches(v.email, domain)) errors.email = `Use an address that ends in @${domain}.`;
  if (Object.keys(errors).length) return show({ title: 'Corrections and removals', noindex: true, body: view.correctionsPage({ errors, v, contact: contactOf(ctx) }) }, 422);
  if (!ctx.config.appSecret) return notice('Not open yet', '<p>We can\'t take this form right now. Please try again later.</p>', 503);
  if (!(await hit(ctx, 'fix', visitorKey(ctx, request), LIMITS.fixVisitor)) || !(await hit(ctx, 'fix', 'all', LIMITS.fixAll))) return notice("That's the limit for today", '<p>Please try again tomorrow.</p>', 429);

  const niches = nicheList(ctx).filter((n) => n.brands.concat(n.peers || []).some((b) => b.domain === domain));
  if (!niches.length) return sent();
  let week = null;
  if (v.what === 'correct') {
    const latest = (await Promise.all(niches.map((n) => nichePages(ctx, { slug: n.slug })))).filter(Boolean).map((d) => d.reports[0].week).sort().at(-1);
    if (!latest) return sent();
    week = latest;
  }
  const token = signToken(ctx.config.appSecret, 'niche-hide', `${domain}|${week || ''}`, addDays(ctx.now(), LINK_DAYS).getTime());
  const link = `${base}/reports/corrections/confirm?t=${encodeURIComponent(token)}`;
  const what = week ? `out of our report for the week of ${view.longDate(week)}` : 'out of all our public reports';
  const r = await call(ctx, 'sendEmail', {
    key: `niche-hide:${domain}:${week || 'all'}:${weekKey(ctx.now())}:${v.email}`, to: v.email, kind: 'transactional', subject: `Confirm the change for ${domain}`,
    text: `Someone, hopefully you, asked us to take ${domain} ${what}.\n\nConfirm it here: ${link}\n\nIf this wasn't you, ignore this message and nothing will change.\n\n${brand}\n`,
    html: `<p>Someone, hopefully you, asked us to take ${domain} ${what}.</p><p><a href="${link}">Confirm the change</a></p><p>If this wasn't you, ignore this message and nothing will change.</p><p>${brand.replace(/[<>&]/g, '')}</p>`,
  });
  if (r.status === 'failed' || r.status === 'dry_run') {
    // Sin correo no se puede comprobar quién lo pide: que alguien lo vea, sin guardar la dirección.
    await alert(ctx, { id: `niche-fix:${domain}`, kind: 'growth', needsOwner: true, message: `${domain} asked for a ${v.what === 'remove' ? 'removal from' : 'correction in'} the niche reports, but the confirmation email could not be sent.` });
    return notice("We couldn't send the link", '<p>Your request is noted. Please try again later.</p>', 503);
  }
  return sent();
}
const readFix = (ctx, t) => {
  const id = verifyToken(ctx.config.appSecret, 'niche-hide', t, ctx.now().getTime());
  if (!id) return null;
  const [domain, week] = id.split('|');
  return { domain, week: week || null };
};
const expired = (notice) => notice('This link has expired', '<p><a href="/reports/corrections">Ask for a new one</a>.</p>', 410);
/** GET solo pregunta: los filtros de correo abren los enlaces. */
function fixAsk({ ctx, url, show, notice }) {
  const token = url.searchParams.get('t') || '';
  const fix = readFix(ctx, token);
  return fix ? show({ title: 'Confirm the change', noindex: true, body: view.confirmHide({ ...fix, token }) }) : expired(notice);
}
async function fixConfirm({ ctx, request, notice }) {
  const fix = readFix(ctx, (await readForm(request)).get('t'));
  if (!fix) return expired(notice);
  await hideBrand(ctx, fix.domain, fix.week);
  ctx.log('niche_brand_hidden', { domain: fix.domain, week: fix.week });
  await alert(ctx, { id: `niche-hidden:${fix.domain}`, kind: 'growth', message: `${fix.domain} confirmed ${fix.week ? `a correction for ${fix.week}` : 'its removal from the niche reports'}. Already applied.` });
  return notice('Done', '<p>The brand is out and the totals are recalculated. Search engines can take longer to notice.</p>');
}

// ---------- clientes del producto 3 y socios ----------
async function adsClients({ ctx, request, url, show }) {
  const tried = (url.searchParams.get('code') || '').trim().slice(0, 60);
  const code = bundleCode(ctx, tried);
  await countVisit(ctx, request, { page: 'ads-clients', channel: 'ads-client', ref: code || '' });
  return show({ title: 'Competitor reports for image ad clients', description: 'A Monday email with what changed at up to five Shopify competitors.', canonical: '/ads-clients', noindex: true, body: view.adsClientsPage({ code, tried }) });
}
async function partnersPost({ ctx, request, show, notice }) {
  const f = await readForm(request);
  const inbox = () => notice('Check your inbox', '<p>That address already has a link, so we\'ve emailed it there.</p>');
  if (f.get('company_fax')) return inbox();
  if (!(await hit(ctx, 'partner', visitorKey(ctx, request), LIMITS.partnerVisitor)) || !(await hit(ctx, 'partner', 'all', LIMITS.partnerAll))) return notice("That's the limit for today", '<p>Please try again tomorrow.</p>', 429);
  const v = { email: (f.get('email') || '').slice(0, 254), site: (f.get('site') || '').slice(0, 254) };
  const r = await createPartner(ctx, v);
  if (r.errors) return show({ title: 'Partner links for agencies', noindex: true, body: view.partnersPage({ v, errors: r.errors, pct: COMMISSION_PROPOSAL_PCT }) }, 422);
  if (r.existing) return inbox();
  return show({ title: 'Your partner link', noindex: true, body: view.partnerDone(r) });
}
