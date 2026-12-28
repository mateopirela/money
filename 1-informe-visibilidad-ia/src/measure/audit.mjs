// Revisa la web del negocio y las fuentes que citan los motores. Cada hallazgo lleva su prueba; lo que no se pudo
// leer se dice en `facts.notes`, nunca se convierte en un fallo del cliente.
import { all } from '../db.mjs';
import { safeFetch } from './safefetch.mjs';
import { parsePage, parseRobots, robotsAllows } from './site.mjs';
import { aliasesOf, classifyMention, domainOf } from './match.mjs';

const clip = (s, n = 160) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const digits = (s) => String(s || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
const NOT_SERVICE = new Set(['dental', 'services', 'service', 'company', 'companies', 'and', 'the', 'of', 'local', 'repair', 'repairs', 'in', 'for', 'care']);
const LOCAL_TYPE = /(LocalBusiness|Dentist|MedicalBusiness|MedicalClinic|Physician|Organization|Store|Plumber|Electrician|RoofingContractor|HVACBusiness|LegalService|Attorney|HomeAndConstructionBusiness|ProfessionalService|AutoRepair|VeterinaryCare|DaySpa|HealthAndBeautyBusiness|HealthClub|Restaurant|FinancialService|RealEstateAgent|MovingCompany|Locksmith|GeneralContractor|HousePainter)$/;
export const typesOf = (n) => [n?.['@type']].flat().filter((t) => typeof t === 'string').map((t) => t.replace(/^https?:\/\/schema\.org\//, ''));

// Directorios donde un negocio local puede tener ficha propia.
export const DIRECTORIES = {
  'yelp.com': 'Yelp', 'zocdoc.com': 'Zocdoc', 'healthgrades.com': 'Healthgrades', 'webmd.com': 'WebMD Care', 'vitals.com': 'Vitals', 'ratemds.com': 'RateMDs',
  'opencare.com': 'Opencare', 'realself.com': 'RealSelf', 'bbb.org': 'Better Business Bureau', 'angi.com': 'Angi', 'homeadvisor.com': 'HomeAdvisor', 'thumbtack.com': 'Thumbtack',
  'houzz.com': 'Houzz', 'yellowpages.com': 'Yellow Pages', 'mapquest.com': 'MapQuest', 'foursquare.com': 'Foursquare', 'nextdoor.com': 'Nextdoor', 'birdeye.com': 'Birdeye',
  'trustpilot.com': 'Trustpilot', 'expertise.com': 'Expertise', 'threebestrated.com': 'ThreeBestRated', 'usnews.com': 'U.S. News', 'aaid-implant.org': 'AAID', 'perio.org': 'AAP',
  'avvo.com': 'Avvo', 'justia.com': 'Justia', 'findlaw.com': 'FindLaw', 'facebook.com': 'Facebook', 'dentalimplant.now': 'dentalimplant.now', 'tripadvisor.com': 'Tripadvisor',
};
// Las webs son ajenas y las lee el mismo proceso que atiende la web: el texto se acota antes de buscar en él.
const MAX_PAGE = 200_000, MAX_CITED = 50_000;
/** Principio y final, que es donde van la dirección y el teléfono. */
const bounded = (t, max) => (t.length <= max ? t : `${t.slice(0, max * 0.75)}\n${t.slice(-max * 0.25)}`);
const LISTICLE = /\b(?:\d+\s+best|best\s+\d*|top\s+(?:\d+|rated|\w+\s+(?:dentists|companies|clinics))|ranked|reviews? of|guide)\b/i;

export const serviceTerms = (vertical) => String(vertical || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !NOT_SERVICE.has(w)).map((w) => w.replace(/(ing|ers|er|s)$/, ''));

/** Fuentes ajenas que los motores citaron, de más a menos respuestas. */
export function citedSources(ctx, business, { studyId } = {}) {
  const probes = studyId
    ? all(ctx.db, "SELECT answer, sources_json FROM probes WHERE study_id=? AND status='ok'", studyId)
    : all(ctx.db, `SELECT p.answer, p.sources_json FROM probes p JOIN studies s ON s.id=p.study_id WHERE p.status='ok' AND lower(s.city)=lower(?) AND lower(s.state)=lower(?)
        AND lower(s.vertical)=lower(?) ORDER BY p.id DESC LIMIT 400`, business.city || '', business.state || '', business.vertical || '');
  const owners = new Set(all(ctx.db, 'SELECT domain, website FROM businesses WHERE lower(state)=lower(?)', business.state || '').map((b) => b.domain || domainOf(b.website || '')).filter(Boolean));
  const own = business.domain || domainOf(business.website || '');
  const by = new Map();
  for (const p of probes) {
    let list = [];
    try { list = JSON.parse(p.sources_json || '[]'); } catch { /* fila antigua */ }
    if (!Array.isArray(list)) continue;
    const seen = new Set();
    for (const s of list) {
      const host = domainOf(s?.url || '');
      if (!host || seen.has(host) || host === own || owners.has(host)) continue;
      seen.add(host);
      const dir = Object.keys(DIRECTORIES).find((d) => host === d || host.endsWith(`.${d}`));
      if (!dir && !LISTICLE.test(s.label || '')) continue;
      const key = dir || host;
      const e = by.get(key) || { domain: key, name: dir ? DIRECTORIES[dir] : host, directory: !!dir, label: clip(s.label, 120), url: s.url.split('#')[0], answers: 0, of: probes.length };
      e.answers++;
      by.set(key, e);
    }
  }
  return [...by.values()].sort((a, b) => b.answers - a.answers || Number(b.directory) - Number(a.directory));
}

// treg puede servir la extracción con proveedores distintos: se busca el texto donde venga.
function extractedText(data) {
  const o = data?.output ?? data;
  if (typeof o === 'string') return o;
  const seen = [];
  const walk = (n, d) => {
    if (d > 4 || !n || typeof n !== 'object') return;
    for (const [k, v] of Object.entries(n)) {
      if (typeof v === 'string' && /^(markdown|text|content|body|raw_content|html)$/i.test(k)) seen.push(k === 'html' ? parsePage(v, 'https://x.invalid/').text : v);
      else if (v && typeof v === 'object' && k !== 'raw') walk(v, d + 1);
    }
  };
  walk(o, 0);
  return seen.sort((a, b) => b.length - a.length)[0] || '';
}

const TOPICS = {
  financing: /financ|payment plan|monthly payment/i, insurance: /insurance/i, consultation: /consultation/i, emergency: /emergenc|same[- ]day/i,
  sedation: /sedation/i, experience: /years of experience|since (?:19|20)\d\d|board[- ]certified/i, warranty: /warrant|guarantee/i,
};
/** Frases completas que la propia web dice; es lo único que los arreglos pueden repetir. */
function statementsFrom(text) {
  const out = {};
  for (const s of text.slice(0, 200_000).split(/(?<=[.!?])\s+|\s*\n\s*/)) {
    if (s.length < 40 || s.length > 260 || !/^[A-Z]/.test(s) || !/[.!]$/.test(s) || /[|{}<>]|https?:|cookie|©|\d{3}\D{0,3}\d{4}|[$€£%]/i.test(s)) continue;
    const w = s.split(' ');
    if (w.length < 7 || w.filter((x) => /^[A-Z]/.test(x)).length / w.length > 0.4) continue;
    for (const [k, rx] of Object.entries(TOPICS)) if (!out[k] && rx.test(s)) out[k] = s;
  }
  return out;
}

export async function auditSite(ctx, business, { customer = 'house', studyId, useExtract = true } = {}) {
  const findings = [];
  const notes = [];
  const add = (id, severity, title, evidence, fix) => findings.push({ id, severity, title, evidence: clip(evidence, 600), fix });
  let listing = {};
  try { listing = JSON.parse(business.raw_json || '{}') || {}; } catch { /* sin ficha original */ }
  const facts = {
    name: business.name, website: business.website || null, phone: business.phone || null, address: business.address || null, city: business.city, state: business.state,
    vertical: business.vertical, rating: business.rating ?? null, reviews: business.reviews ?? null, category: listing.category || null, hours: listing.hours || null,
    pages: [], services: [], statements: {}, checked: {}, notes, cited: [],
  };
  const website = business.website || (business.domain ? `https://${business.domain}/` : null);

  const pages = [];
  const read = async (url) => {
    const r = await safeFetch(ctx, url);
    if (r.status >= 400) throw Object.assign(new Error(`HTTP ${r.status}`), { code: `http_${r.status}` });
    const p = parsePage(r.text, r.url);
    p.microLocal = /itemtype\s*=\s*["']?https?:\/\/schema\.org\/(?!WebPage|WebSite|ImageObject|Organization|Person|PostalAddress)/i.test(r.text);
    p.text = bounded(p.text, MAX_PAGE);
    p.blocks = bounded(p.blocks, MAX_PAGE);
    p.xRobots = (r.headers?.get?.('x-robots-tag') || '').toLowerCase();
    pages.push(p);
    return p;
  };

  if (!website) add('no_website', 'high', 'Your Google listing has no website link', 'We found no website address on the listing we used.', 'Add your website to your Google Business Profile, so AI tools and customers can confirm who you are and what you do.');
  let home = null;
  if (website) {
    try { home = await read(website); } catch (err) {
      facts.checked.site = false;
      notes.push(`We could not read ${domainOf(website) || 'the website'} (${err.code || err.name || 'error'}), so checks of its pages are missing from this report.`);
    }
  }

  if (home) {
    facts.checked.site = true;
    const origin = new URL(home.url).origin;
    const terms = serviceTerms(business.vertical);
    const hasTerms = (s) => terms.length > 0 && terms.every((t) => s.toLowerCase().includes(t));
    const mine = [...new Map(home.links.filter((l) => domainOf(l.url) === domainOf(home.url) && /^https?:/.test(l.url)).map((l) => [l.url.split('#')[0], l])).values()];
    const inPath = (l) => { try { return decodeURIComponent(new URL(l.url).pathname).replace(/[-_/]+/g, ' '); } catch { return ''; } };
    const service = mine.filter((l) => (hasTerms(l.text) || hasTerms(inPath(l))) && new URL(l.url).pathname !== '/');
    const faq = mine.filter((l) => /\bfaqs?\b|frequently asked/i.test(`${l.text} ${inPath(l)}`));
    const contact = mine.filter((l) => /\bcontact|location|directions\b/i.test(`${l.text} ${inPath(l)}`));

    const robots = safeFetch(ctx, `${origin}/robots.txt`, { maxBytes: 500_000 }).catch(() => null);
    const extra = [...new Set([service[0], faq[0], contact[0]].filter(Boolean).map((l) => l.url.split('#')[0]))].filter((u) => u !== home.url);
    const [robotsRes] = await Promise.all([robots, ...extra.map((u) => read(u).catch(() => null))]);

    // 1. robots.txt. Significados según la documentación de OpenAI y Google (diciembre de 2026).
    if (robotsRes?.status === 200 && !/^\s*<(?:!doctype|html)/i.test(robotsRes.text)) {
      facts.checked.robots = true;
      const groups = parseRobots(robotsRes.text);
      const blockedBy = (agent) => { const r = robotsAllows(groups, agent); return r.allowed ? null : r; };
      const cite = (r) => `${origin}/robots.txt has the rule “${r.line}” for user-agent “${r.agent}”.`;
      const search = blockedBy('OAI-SearchBot'), google = blockedBy('Googlebot'), ext = blockedBy('Google-Extended'), gpt = blockedBy('GPTBot');
      facts.robots = { oaiSearchBot: !search, googlebot: !google, googleExtended: !ext, gptBot: !gpt };
      if (search) add('robots_oai_searchbot', 'high', 'Your site tells ChatGPT search to stay out', cite(search), 'Allow OAI-SearchBot in robots.txt. OpenAI says sites that block it are not shown in ChatGPT search answers, though they can still appear as plain links.');
      if (google) add('robots_googlebot', 'high', 'Your site blocks Google’s crawler', cite(google), 'Allow Googlebot in robots.txt. Without it, Google cannot read your pages.');
      if (ext) add('robots_google_extended', 'medium', 'Your site limits how Gemini can use your pages', cite(ext), 'If you want Gemini to be able to use your pages in its answers, allow Google-Extended. It also covers AI training, and it does not affect your place in Google Search, so this is your choice.');
      if (gpt && !search) add('robots_gptbot', 'low', 'Your site opts out of OpenAI model training', cite(gpt), 'This may be deliberate. GPTBot is about training future models. It does not control ChatGPT search, which uses OAI-SearchBot.');
    } else if (robotsRes && robotsRes.status >= 400 && robotsRes.status < 500) { facts.checked.robots = true; facts.robots = { missing: true }; } else notes.push('We could not read robots.txt, so we do not know whether AI crawlers are blocked.');

    const hidden = /\b(noindex|none|nosnippet)\b/.exec(`${home.robots},${home.xRobots}`);
    if (hidden) add('noindex', 'high', 'Your home page asks search engines not to show it', `The home page carries the robots instruction “${hidden[1]}”.`, 'Remove that instruction from the home page unless it is deliberate.');

    // 2. Texto completo: el HTML y, si aporta, la extracción que ejecuta la página.
    let text = pages.map((p) => p.text).join('\n');
    if (useExtract) {
      try {
        const res = await ctx.treg.call('treg.web.extract', { body: { url: home.url }, maxCostUsd: 0.01, customer, feature: 'audit' });
        const t = extractedText(res.data).slice(0, 300_000);
        if (t) { facts.checked.extract = true; text += `\n${t.replace(/!?\[([^[\]]{0,300})\]\([^)]{0,2000}\)/g, '$1').replace(/[#*_`>|]+/g, ' ')}`; }
      } catch (err) { if (['total_budget', 'customer_budget'].includes(err.code)) ctx.log('Auditoría sin extracción: presupuesto agotado'); }
    }
    const readable = text.replace(/\s+/g, ' ').length > 600;
    facts.checked.text = readable;
    if (!readable) notes.push('The site shows almost no text without running scripts, so we did not judge its wording.');

    // 3. Datos estructurados.
    const nodes = pages.flatMap((p) => p.jsonld);
    const local = nodes.filter((n) => typesOf(n).some((t) => LOCAL_TYPE.test(t) && t !== 'Organization'));
    facts.schemaTypes = [...new Set(nodes.flatMap(typesOf))].slice(0, 30);
    const micro = pages.some((p) => p.microLocal);
    if (!local.length && !micro) {
      add('no_local_schema', 'medium', 'Your site does not label itself as a local business in its code', `We read ${pages.length} page${pages.length > 1 ? 's' : ''} and found ${facts.schemaTypes.length ? `these schema.org types: ${facts.schemaTypes.slice(0, 8).join(', ')}, but none for a local business` : 'no schema.org data in JSON-LD'}.`,
        'Add a JSON-LD block to your home page. It states your name, address, phone, and services in a form software can read without guessing.');
    }

    // 4. Coherencia con la ficha de Google.
    const pageDigits = new Set([...`${text} ${pages.flatMap((p) => p.links.filter((l) => /^tel:/i.test(l.url)).map((l) => l.url)).join(' ')} ${nodes.map((n) => (typeof n.telephone === 'string' ? n.telephone : '')).join(' ')}`
      .matchAll(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.\-–]{0,2}\d{3}[\s.\-–]{0,2}\d{4}\b/g)].map((m) => digits(m[0])).filter((d) => d.length === 10));
    const listed = digits(business.phone);
    if (listed.length === 10 && pageDigits.size && !pageDigits.has(listed)) {
      add('phone_mismatch', 'medium', 'The phone number on your site is not the one on Google', `Google listing: ${business.phone}. On the pages we read: ${[...pageDigits].slice(0, 3).map((d) => `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`).join(', ')}.`,
        'Show the same main number in both places. If the one on your site is a call-tracking number, list your main number in the site footer too.');
    }
    const flat = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    const addr = String(business.address || '');
    const number = addr.match(/^\s*(\d+)\s+(.+?)(?:,|$)/), zip = addr.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1];
    if (number && zip && readable) {
      const street = number[2].toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w.length > 2 && !/^(ste|suite|unit|floor|fl|blvd|ave|street|road|drive|north|south|east|west)$/.test(w))[0];
      const has = flat.includes(` ${number[1]} `) && (!street || flat.includes(street));
      const other = text.match(/\b\d{2,6}\s+[A-Z][\w. ]{3,40},?\s+(?:[A-Z][a-z]+\s?){1,3},?\s+[A-Z]{2}\s+\d{5}\b/);
      if (!has && other) add('address_mismatch', 'medium', 'The address on your site is not the one on Google', `Google listing: ${addr}. On the pages we read: ${clip(other[0], 120)}.`, 'Use one address, written the same way, on your site, your Google listing, and every directory. If you have several offices, give each one its own page.');
      else if (!has) add('address_missing', 'low', 'We did not find your street address on your site', `Google listing: ${addr}. It was not on the ${pages.length} page${pages.length > 1 ? 's' : ''} we read.`, 'Put your full address in the footer of every page.');
    }
    if (readable) {
      const joined = ` ${flat} `;
      const known = aliasesOf(business).aliases.filter((a) => a.tokens.length > 1).some((a) => joined.replace(/ and /g, ' ').includes(` ${a.tokens.filter((t) => t !== 'and').join(' ')} `));
      const single = aliasesOf(business).aliases.some((a) => a.tokens.length === 1 && joined.includes(` ${a.tokens[0]} `));
      if (!known && !single) add('name_mismatch', 'medium', 'Your site does not use the name on your Google listing', `Google listing: “${business.name}”. Title of your home page: “${clip(home.title, 120) || 'none'}”.`, 'Use the same business name on your site and on Google, so software can tell both belong to you.');
    }

    // 5. Página del servicio y preguntas frecuentes.
    facts.checked.links = mine.length;
    const what = String(business.vertical || 'your main service').toLowerCase();
    const onHome = hasTerms(home.title) || home.headings.slice(0, 5).some(hasTerms);
    if (!service.length && terms.length && mine.length >= 4) {
      add('no_service_page', onHome ? 'medium' : 'high', `We found no page on your site about ${what}`, `None of the ${mine.length} pages linked from your home page mention ${what} in the link or the address.`, `Publish one page about ${what} in ${business.city}: what you offer, who does the work, what happens at each visit, and how pricing works.`);
    }
    const questions = pages.flatMap((p) => p.headings).filter((h) => /\?\s*$/.test(h));
    const hasFaq = faq.length > 0 || nodes.some((n) => typesOf(n).some((t) => t === 'FAQPage' || t === 'Question')) || questions.length >= 3 || pages.some((p) => p.headings.some((h) => /\bfaqs?\b|frequently asked/i.test(h)));
    facts.questions = questions.slice(0, 10);
    if (!hasFaq && readable) add('no_faq', 'medium', 'Your site has no questions-and-answers page', `We found no FAQ link among ${mine.length} home-page links, and no FAQ section on the ${pages.length} page${pages.length > 1 ? 's' : ''} we read.`, 'Publish a page that answers, in your own facts, what customers ask before they call: where you are, what you offer, how to book, and how payment works.');

    facts.title = home.title; facts.description = home.description;
    facts.pages = pages.map((p) => p.url);
    facts.servicePage = service[0]?.url || null;
    const navJunk = /^(home|about|contact|blog|menu|login|book|schedule|request|read more|learn more|click|call|privacy|terms|careers|reviews|next|previous|view|see)\b/i;
    facts.services = [...new Map(mine.filter((l) => l.text.length >= 4 && l.text.length <= 45 && !navJunk.test(l.text) && !/\?/.test(l.text) && (hasTerms(l.text) || /\/(?:services?|treatments?|procedures?)\/./i.test(l.url))).map((l) => [l.text.toLowerCase(), l.text])).values()].slice(0, 10);
    facts.statements = statementsFrom(pages.map((p) => p.blocks).join('\n'));
  }

  // 6. Fuentes citadas: solo se afirma la ausencia si se pudo leer la página citada.
  const cited = citedSources(ctx, business, { studyId }).slice(0, 6);
  await Promise.all(cited.slice(0, 5).map(async (c) => {
    c.present = null;
    // El perfil de otro negocio en un directorio no dice nada de si este tiene el suyo.
    if (!LISTICLE.test(c.label)) return;
    try {
      const r = await safeFetch(ctx, c.url, { timeoutMs: 8000 });
      const p = parsePage(r.text, r.url);
      if (r.status !== 200 || p.text.length < 800 || /captcha|verify you are human|access denied|enable javascript/i.test(p.text.slice(0, 3000))) return;
      const seen = p.text.includes(business.name) || classifyMention(`${p.headings.join('\n').slice(0, 10_000)}\n${p.text}`.slice(0, MAX_CITED), business).status !== 'absent' || (digits(business.phone).length === 10 && digits(p.text).includes(digits(business.phone)));
      // Si la página es más larga de lo que se lee entera, no encontrarlo no prueba que falte.
      c.present = seen || (p.text.length > MAX_CITED - 10_000 ? null : false);
    } catch { /* no se pudo leer: no se afirma nada */ }
  }));
  facts.cited = cited;
  const missing = cited.filter((c) => c.present === false);
  if (missing.length) {
    const m = missing.slice(0, 3);
    add('cited_sources_absent', missing.some((c) => c.answers >= 2) ? 'high' : 'medium', 'AI tools cite pages where we did not find you', `${m.map((c) => `${c.name} was cited in ${c.answers} of ${c.of} answers`).join('; ')}. We read the cited page${m.length > 1 ? 's' : ''} and did not see your business there.`,
      'Claim or complete your listing on the directories below, and ask the authors of the articles to consider including you.');
  }
  if (cited.some((c) => c.present === null)) notes.push('For some pages the AI tools cited we could not confirm whether you are listed. We ask you to check those, and we do not count them against you.');
  const order = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity]);
  return { findings, facts };
}
