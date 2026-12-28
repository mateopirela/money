// Encontrar a quién escribir en una tienda concreta. Nunca se adivina una dirección: o la da treg
// para una persona con cargo actual en ese dominio, o está publicada en la web de la propia marca.
// En los dos casos solo sirve si el verificador dice `valid`.
import { isEmail, normDomain, normEmail, weekKey } from '../core/util.mjs';
import { call, errName } from './deps.mjs';

const TITLES = ['Founder', 'CEO', 'Head of Ecommerce', 'Chief Marketing Officer'];
const ROLE = /^(hello|hi|info|contact|team|marketing|partnerships|partners|wholesale)$/;
const PAGES = ['/pages/contact-us', '/pages/contact', '/'];
const PAGE_MAX = 600_000;
/** Precio medido: buscar 2 personas $0.0037; hallar correo ~$0.001; verificar ~$0.0008. */
const COST = { search: 0.005, find: 0.005, verify: 0.003 };

export const emailMatches = (email, domain) => {
  const host = normEmail(email).split('@')[1] || '';
  return host === domain || host.endsWith(`.${domain}`);
};
const output = (r) => r?.data?.output ?? r?.data ?? {};

/** { email, name, title, via: 'directory'|'website', costUsd } o { email: null, costUsd, retry }. */
export async function findContact(ctx, domain) {
  let costUsd = 0;
  let retry = false;
  const ask = async (id, body, step, maxCostUsd) => {
    try {
      const r = await call(ctx, 'tregCall', id, body, { customerId: 'outreach', idempotencyKey: `p5-outreach-${domain}-${weekKey(ctx.now())}-${step}`, maxCostUsd });
      costUsd += r.costUsd || 0;
      return output(r);
    } catch (e) {
      costUsd += e?.costUsd || 0;
      // 'empty' es un no; lo demás es un fallo que otro día puede salir bien.
      if (e?.code !== 'empty') { retry = true; ctx.log('outreach_lookup_error', { step, error: errName(e) }); }
      return {};
    }
  };
  const verified = async (email, step) => isEmail(email) && emailMatches(email, domain)
    && (await ask('treg.people.email.verify', { email: normEmail(email) }, step, COST.verify)).status === 'valid';

  const found = await ask('treg.people.search', { company_domain: domain, title: TITLES, country: 'US', limit: 2 }, 'search', COST.search);
  const person = (Array.isArray(found.people) ? found.people : []).find((p) => normDomain(p.company_domain) === domain
    && (!p.title_match || p.title_match === 'current') && /^[\p{L}'’.-]+( [\p{L}'’.-]+)+$/u.test(String(p.name || '').trim()));
  if (person) {
    const name = String(person.name).trim().slice(0, 80);
    const { email } = await ask('treg.people.email.find', { domain, full_name: name }, 'find', COST.find);
    if (await verified(email, 'verify')) return { email: normEmail(email), name, title: String(person.title || '').slice(0, 80), via: 'directory', costUsd };
  }
  const role = await publishedRoleAddress(ctx, domain);
  if (role && await verified(role, 'verify-role')) return { email: role, name: null, title: null, via: 'website', costUsd };
  return { email: null, costUsd, retry };
}

/** Dirección genérica que la marca publica en su web. Si la página rechaza correo no pedido, se respeta. */
export async function publishedRoleAddress(ctx, domain) {
  for (const path of PAGES) {
    let html;
    try {
      const res = await ctx.fetch(`https://${domain}${path}`, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(12_000) });
      if (!res.ok || !/text\/html/.test(res.headers.get('content-type') || '')) continue;
      html = (await res.text()).slice(0, PAGE_MAX);
    } catch { continue; }
    if (/unsolicited|no solicit|do not (sell|give|transfer) .{0,40}address/i.test(html)) return null;
    for (const m of html.matchAll(/[a-z0-9._-]{2,40}@[a-z0-9.-]+\.[a-z]{2,}/gi)) {
      const email = normEmail(m[0]);
      if (ROLE.test(email.split('@')[0]) && emailMatches(email, domain) && isEmail(email)) return email;
    }
  }
  return null;
}
