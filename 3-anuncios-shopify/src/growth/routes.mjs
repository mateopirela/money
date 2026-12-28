import { securityHeaders, readToken, allow, clientIp, sameOrigin } from '../shop/security.mjs';
import { sendMail } from '../shop/mailer.mjs';
import { switches } from '../shop/settings.mjs';
import { db, isSuppressed } from '../core/db.mjs';
import { config } from '../core/config.mjs';
import { published, reportFor } from './reports.mjs';
import { nicheBy } from './niches.mjs';
import { register, confirmPartner, partnerByCode, partnerByToken } from './partners.mjs';
import { markOutcome, readInbound, inboxSeen } from './inbox.mjs';
import { setProspect } from './prospects.mjs';
import { bump } from './store.mjs';
import * as P from './pages.mjs';

const html = (body, status = 200, headers = {}) => ({ status, headers: { ...securityHeaders, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store', ...headers }, body });
const text = (body, status = 200, type = 'text/plain', headers = {}) => ({ status, headers: { ...securityHeaders, 'content-type': `${type}; charset=utf-8`, ...headers }, body });
const PUBLIC = { 'cache-control': 'public, max-age=3600' };
const BOT = /bot|crawl|spider|slurp|preview|monitor|curl|wget|python|headless/i;
const human = (req) => { const ua = req.headers['user-agent'] || ''; return ua && !BOT.test(ua); };

async function readBody(req, max = 20_000) {
  const ready = req.rawBody ?? req.body;
  if (ready !== undefined) return Buffer.isBuffer(ready) || typeof ready === 'string' ? String(ready) : new URLSearchParams(ready).toString();
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) return null; parts.push(c); }
  return Buffer.concat(parts).toString('utf8');
}
/** Lo que la tienda añade a su sitemap: solo informes publicados. */
export function growthSitemap() {
  const all = published(), last = all.map((x) => x.report.sampledAt).sort().at(-1);
  const u = config().publicUrl;
  return [...(all.length ? [{ loc: `${u}/ideas`, lastmod: last.slice(0, 10) }] : []), ...all.map((x) => ({ loc: `${u}/ideas/${x.niche.slug}`, lastmod: x.report.sampledAt.slice(0, 10) })), { loc: `${u}/partners` }];
}

export async function growthRoutes(req, url) {
  const path = url.pathname.replace(/(.)\/$/, '$1'), get = req.method === 'GET' || req.method === 'HEAD', post = req.method === 'POST';
  if (path === '/ideas/growth.css' && get) return text(P.CSS, 200, 'text/css', PUBLIC);
  if (path === '/ideas' && get) { if (human(req)) bump('ideas'); return html(P.ideasIndex(published()), 200, PUBLIC); }
  if (path === '/ideas/feed.xml' && get) return text(P.feed(published()), 200, 'application/rss+xml', PUBLIC);
  const idea = path.match(/^\/ideas\/([a-z-]{2,40})$/);
  if (idea && get) {
    const niche = nicheBy(idea[1]), report = niche && reportFor(niche.slug);
    if (!report) return html(P.plainPage('No report here', niche ? 'We do not have a recent sample that is large enough for this niche, so there is nothing to publish.' : 'That page does not exist.'), 404);
    if (human(req)) bump('ideas');
    return html(P.nichePage({ niche, report }, published()), 200, PUBLIC);
  }
  if (path === '/partners' && get) return html(P.partnersPage(), 200, PUBLIC);
  if (path === '/partners' && post) {
    if (!sameOrigin(req)) return html(P.plainPage('That did not work', 'Please open the partner page and send the form again.'), 403);
    const f = Object.fromEntries(new URLSearchParams(await readBody(req) ?? ''));
    if (f.company_fax) return html(P.partnerSent());
    if (!switches().mail.on) return html(P.partnersPage(), 503);
    if (!allow('partner_ip', clientIp(req), 5, 3600) || !allow('partner_all', 'all', 40, 86400)) return html(P.partnersPage({ error: 'busy', v: f }), 429);
    if (isSuppressed(f.email || '')) return html(P.partnerSent());
    try { await register({ ...f, terms: f.terms === 'yes' }, sendMail); } catch (e) {
      if (!e.code) throw e;
      return html(P.partnersPage({ error: e.code, v: f }), 400);
    }
    return html(P.partnerSent());
  }
  const me = path.match(/^\/partners\/me\/([\w.-]{10,200})$/);
  if (me && get) {
    const p = partnerByToken(me[1]);
    return p ? html(P.partnerDashboard(confirmPartner(p)), 200, { 'x-robots-tag': 'noindex' }) : html(P.plainPage('Link not valid', 'Check that you copied the whole address from our email.'), 404);
  }
  const ref = path.match(/^\/r\/([a-z0-9]{1,20})$/);
  if (ref && get) {
    const p = partnerByCode(ref[1]);
    if (p && human(req)) bump('ref');
    return { status: 302, headers: { ...securityHeaders, location: p ? `/?ref=${p.code}` : '/', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' }, body: '' };
  }
  const unsub = path.match(/^\/u\/([\w.-]{10,200})$/);
  if (unsub && (get || post)) {
    const t = readToken('unsub', unsub[1]), p = t && db().prepare('SELECT * FROM prospects WHERE id=?').get(t.id);
    if (!p) return html(P.plainPage('Link not valid', 'Reply “stop” to our email instead and we will remove you.'), 404);
    // GET no da de baja: los antivirus abren los enlaces. El botón de Gmail manda POST y no trae Origin.
    if (get) return html(p.stage === 'suppressed' ? P.unsubDone(p.store_domain) : P.unsubPage(p.store_domain, unsub[1]));
    markOutcome(p.id, 'optout');
    setProspect(p.id, { stage: 'suppressed' });
    return html(P.unsubDone(p.store_domain));
  }
  if (path === '/growth/inbound' && post) {
    const body = await readBody(req), m = body && readInbound(req.headers['x-growth-timestamp'], req.headers['x-growth-signature'], body);
    if (!m) return text('bad signature', 401);
    if (m.type === 'heartbeat') { inboxSeen(); return text('ok'); }
    if (!['reply', 'optout', 'bounce', 'complaint'].includes(m.type)) return text('unknown type', 400);
    return markOutcome(String(m.ref || ''), m.type) ? text('ok') : text('no such contact', 404);
  }
  return null;
}
