import { safeFetch } from '../core/net.mjs';

// Buzones de empresa. Sin nombres propios: una dirección personal es dato de una persona aunque esté publicada.
const ROLES = ['marketing', 'partnerships', 'partners', 'partner', 'press', 'media', 'growth', 'ecommerce', 'hello', 'hi', 'contact', 'info', 'team', 'office', 'sales', 'support', 'help', 'care', 'service', 'customerservice', 'customercare'];
const NO_SOLICIT = /\bno (unsolicited|solicit\w*|sales (calls|emails|pitches)|marketing emails|vendors?)\b|\b(do not|don['’]t|please refrain from|not) (solicit\w*|accept\w* (any )?(unsolicited|solicit\w*)|(send|sending) (us )?(any )?(unsolicited|marketing|sales|promotional))|\bunsolicited (e-?mails?|offers|pitches|proposals|messages) (will|are)\b|\bwill not (give|sell|share|transfer|disclose)[^.]{0,60}\be-?mail address(es)? (published|maintained|listed|on this)/i;

/** robots.txt: grupo de nuestro agente o `*`; gana la regla más larga, como en RFC 9309. */
export function robotsAllows(txt, path, agent = 'staticadsresearch') {
  const groups = []; let cur = null, lastWasAgent = false;
  for (const raw of String(txt).split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (!m) continue;
    const k = m[1].toLowerCase();
    if (k === 'user-agent') { if (!lastWasAgent) groups.push(cur = { agents: [], rules: [] }); cur.agents.push(m[2].toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (cur && (k === 'allow' || k === 'disallow') && m[2]) cur.rules.push({ allow: k === 'allow', path: m[2] });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.includes(a)));
  const rules = (mine.length ? mine : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  let best = { allow: true, len: -1 };
  for (const r of rules) {
    const re = new RegExp(`^${r.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$')}`);
    if (re.test(path) && (r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { allow: r.allow, len: r.path.length };
  }
  return best.allow;
}
export const plain = (html) => html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&#64;|&commat;/g, '@').replace(/&amp;/g, '&').replace(/&nbsp;|&#160;/g, ' ').replace(/&#39;|&rsquo;/g, '’').replace(/\s+/g, ' ');

/** Emails de rol visibles, del propio dominio. Lo ofuscado (Cloudflare, "at") se respeta: no quieren que se recoja. */
export function roleEmails(html, domain) {
  const mailto = [...html.matchAll(/mailto:([^"'?>\s]+)/gi)].map((m) => { try { return decodeURIComponent(m[1]); } catch { return ''; } });
  const all = [...mailto, ...(plain(html).match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) || [])].map((e) => e.toLowerCase().replace(/\.$/, ''));
  return [...new Set(all)].filter((e) => e.split('@')[1] === domain && ROLES.includes(e.split('@')[0].replace(/[-_.]/g, '')))
    .sort((a, b) => ROLES.indexOf(a.split('@')[0]) - ROLES.indexOf(b.split('@')[0]));
}
export const isRole = (email) => ROLES.includes(String(email).split('@')[0].replace(/[-_.]/g, ''));

/** Tienda Shopify que vende en EE. UU.? Solo mira lo que Shopify publica en la portada. */
export function readStorefront(html) {
  const shopify = /cdn\.shopify\.com|Shopify\.shop\s*=/.test(html);
  const currency = html.match(/Shopify\.currency\s*=\s*\{\s*"active"\s*:\s*"([A-Z]{3})"/)?.[1] || null;
  const country = html.match(/Shopify\.country\s*=\s*"([A-Z]{2})"/)?.[1] || null;
  const shop = html.match(/Shopify\.shop\s*=\s*["']([\w-]+\.myshopify\.com)/)?.[1]?.toLowerCase() || null;
  return { shopify, currency, country, shop, us: currency === 'USD' && (!country || country === 'US') };
}

const PAGES = ['/pages/contact', '/pages/contact-us', '/policies/contact-information', '/pages/about', '/pages/about-us', '/pages/faq'];
/** → { storefront, email, source } o { reject }. Una página a la vez y solo las que robots.txt permite. */
export async function inspectStore(domain, { get = safeFetch } = {}) {
  const base = `https://${domain}`;
  const robots = await get(`${base}/robots.txt`, { maxBytes: 500_000 });
  if (robots.status >= 500) return { reject: 'robots_unavailable' };
  const rules = robots.ok ? robots.text() : '';
  if (!robotsAllows(rules, '/')) return { reject: 'robots_disallow' };
  const home = await get(base);
  if (!home.ok) return { reject: `home_http_${home.status}` };
  const storefront = readStorefront(home.text());
  if (!storefront.shopify) return { reject: 'not_shopify', storefront };
  if (!storefront.us) return { reject: 'not_us_facing', storefront };
  let found = null;
  const look = (html, url) => {
    if (NO_SOLICIT.test(plain(html))) return true;
    const e = roleEmails(html, domain)[0];
    if (e && (!found || ROLES.indexOf(e.split('@')[0]) < ROLES.indexOf(found.email.split('@')[0]))) found = { email: e, source: url };
    return false;
  };
  if (look(home.text(), base)) return { reject: 'no_solicitation_notice', storefront };
  for (const p of PAGES) {
    if (!robotsAllows(rules, p)) continue;
    let r; try { r = await get(base + p); } catch { continue; }
    if (r.ok && look(r.text(), base + p)) return { reject: 'no_solicitation_notice', storefront };
  }
  return found ? { storefront, ...found } : { reject: 'no_published_role_email', storefront };
}
