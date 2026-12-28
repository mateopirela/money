// Decide si una respuesta nombra a ESTE negocio. Tres resultados: 'mentioned', 'unsure' y 'absent'.
// Ante la duda, 'unsure': ni se suma como aparición ni se cuenta como ausencia.

const words = (s) => new Set(s.split(/\s+/));
// Palabras que describen el sector: un nombre hecho solo de ellas (y de lugares) también es una frase corriente.
export const GENERIC = words(`dental dentist dentists dentistry implant implants implantology oral surgery surgeon surgeons surgical maxillofacial
  periodontics periodontal periodontist periodontists periodontology prosthodontics prosthodontist prosthodontists orthodontics orthodontist
  endodontics cosmetic general family pediatric therapy denture dentures teeth tooth smile smiles center centers centre clinic clinics
  institute specialists specialist specialty office offices practice group associates care services service solutions solution studio
  company companies co contractors contractor repair experts expert pros professional professionals local best top affordable value cheap
  quality premier advanced complete total full mouth mini same day hour emergency plumbing plumber plumbers roofing roofer roofers hvac
  air conditioning heating cooling electric electrical electrician electricians law legal lawyer lawyers attorney attorneys injury firm
  medical health wellness med spa salon auto automotive landscaping lawn cleaning cleaners pest control moving movers veterinary vet animal
  hospital restaurant home homes remodeling construction realty real estate insurance agency financial place shop store llc
  and of the for in at by near me a an to with north south east west central downtown greater new bay area city county united american national`);
const PLACEISH = words('north south east west central downtown greater new bay area city county beach lake harbor harbour gulf coast coastal ocean river island valley hills park sunshine tropical palm');
// Ciudades grandes: un negocio de las afueras suele llevar en el nombre la ciudad vecina.
export const METROS = new Set(`new york brooklyn manhattan los angeles chicago houston phoenix philadelphia san antonio diego dallas jose austin
  jacksonville fort ft worth columbus charlotte indianapolis francisco seattle denver washington boston nashville detroit oklahoma portland
  vegas memphis louisville baltimore milwaukee albuquerque tucson fresno sacramento mesa atlanta kansas omaha raleigh miami oakland
  minneapolis tulsa tampa petersburg clearwater sarasota orlando brandon lakeland naples myers lauderdale palm beach tallahassee gainesville
  wichita arlington orleans cleveland bakersfield aurora anaheim honolulu riverside lexington stockton cincinnati pittsburgh louis paul
  greensboro lincoln anchorage plano irvine newark durham chandler scottsdale glendale reno norfolk boise richmond spokane birmingham
  rochester salt lake huntsville knoxville chattanooga charleston savannah augusta savannah providence buffalo hartford albany syracuse
  florida texas california carolina georgia tennessee arizona nevada colorado virginia ohio michigan oregon utah alabama`.split(/\s+/));
const LEGAL = words('llc inc pa pc pllc pllp llp ltd corp corporation dds dmd ms msd md phd facp faamp jr sr ii iii');
const LINK_WORDS = words('and of the for in at by a an to with');
const DIRECTION = words('north south east west central downtown greater new old');
// Palabras que pueden abrir una frase justo antes de un nombre sin formar parte de él.
const STARTERS = words(`consider try visit call contact choose see check both and while like with for is at the or but from compare ask book
  start include including includes recommend also my i i'd clinics practices options top website practice name clinic location phone
  as such if when where to about by than versus vs our your in on of dr`);
const PAST = /\b(?:(?:his|her|their|my|your) (?:time|years?|tenure|work|career) (?:at|with)|former(?:ly)?(?: (?:at|of|with))?|previously (?:at|of|with)|(?:worked|trained|practiced|employed) (?:at|for|with|by)|unlike|not (?:affiliated|associated|to be confused) with)\s*$/i;
const PHRASE_LEAD = words('cost costs price prices pricing best affordable cheap about get getting need choose choosing quality top for of what why how are do does need your');

// «No encontré información sobre X»: escribe el nombre, pero para decir que no lo conoce.
const NOT_KNOWN = new RegExp(String.raw`(?:(?:could|can|did|do|was|were|am|are|is)(?: not|n['’]?t)|cannot|unable to|not able to)\s+(?:[\w-]+\s+){0,3}?(?:find|locate|verify|confirm|identify)\s+(?:(?:[\w-]+\s+){0,6}(?:about|on|for|of|regarding|called|named|that|whether|if)\s+)?(?:the\s+)?$|(?:\bno|not? have|n['’]t have|lack)\s+(?:[\w-]+\s+){0,4}(?:information|info|data|details|records?|results|reviews|evidence)\s+(?:about|on|for|of|regarding|that)\s+(?:the\s+)?$|(?:not|n['’]t)\s+(?:familiar with|aware of)\s+(?:the\s+)?$`, 'i');
// Verbos en singular: «Premier Dental is…» habla de un negocio; «Dental implants are…», no.
const VERBS = words('is was has offers provides accepts uses places does performs specializes focuses operates handles serves gets stands remains combines');
// Una sola forma para «Saint Mary» y «St. Mary». La abreviatura lleva un punto que no acaba la frase.
const ABBR = { saint: 'st', mount: 'mt', fort: 'ft' };
const DOTTED = words('st mt ft dr drs jr sr');
const MAX_TEXT = 50_000; // el texto puede venir de una web ajena
const MAX_LINE = 800;

const fold = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const norm = (w) => fold(w).toLowerCase().replace(/['’`´]s$/, '').replace(/['’`´]/g, '');
const wordOf = (raw) => { const n = raw === '&' ? 'and' : norm(raw); return Object.hasOwn(ABBR, n) ? ABBR[n] : n; };
const stem = (w) => (w.length > 3 ? w.replace(/s$/, '') : w);
const digits = (s) => String(s || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');

/** Palabras con su posición; «&» equivale a «and» y D.D.S. a DDS. */
export function tokenize(text) {
  const clean = text.replace(/\b(?:[A-Za-z]\.){2,}/g, (m) => m.replaceAll('.', '').padEnd(m.length, '\u0001'));
  const out = [];
  for (const m of clean.matchAll(/&|[\p{L}\p{N}][\p{L}\p{N}\p{M}'’`´]{0,60}/gu)) {
    const raw = m[0].replace(/['’`´]+$/, '');
    out.push({ raw, n: wordOf(raw), at: m.index, end: m.index + raw.length, cap: /^[\p{Lu}\p{N}]/u.test(raw) });
  }
  return out;
}
const toks = (s) => tokenize(s).map((t) => t.n);

export function domainOf(url) {
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/^www\./, '');
  } catch { return ''; }
}
const sameSite = (host, domain) => !!domain && (host === domain || host.endsWith(`.${domain}`));
// Dominios que comparten muchos negocios: enlazar ahí no señala a nadie.
const SHARED_HOST = /(^|\.)(facebook|instagram|google|yelp|linktr|wixsite|squarespace|business\.site|zocdoc|healthgrades|linkedin|godaddysites|weebly)\b/;

const cache = new WeakMap();
/** Formas de escribir el nombre, de la más segura a la más corta. `area`: palabras de las ciudades de la zona. */
export function aliasesOf(business, area = []) {
  const key = `${area.join(' ')}|${business.name}|${business.city}|${business.domain}|${business.website}|${business.phone}`;
  const hit = cache.get(business);
  if (hit?.key === key) return hit.value;
  const city = toks(business.city || '');
  const state = toks(business.state || '');
  const isGeneric = (t) => GENERIC.has(t) || METROS.has(t) || city.includes(t) || state.includes(t) || area.includes(t) || /^\d+$/.test(t) || LEGAL.has(t);
  const strip = (list) => {
    let l = [...list];
    if (l[0] === 'the' && l.length > 2) l = l.slice(1);
    for (;;) {
      if (l.length > 1 && LEGAL.has(l.at(-1))) l.pop();
      else if (l.length > 3 && l.at(-2) === 'near' && l.at(-1) === 'me') l.splice(-2);
      else return l;
    }
  };
  const aliases = new Map();
  const add = (list, tier) => {
    const k = list.join(' ');
    if (list.length && !aliases.has(k)) aliases.set(k, { tokens: list, tier, generic: list.every(isGeneric) });
  };
  const name = business.name || '';
  add(strip(toks(name)), 0);
  const core = strip(toks(name.split(/\s+[-–—|·:]\s+|\s*[(,|:]\s*/)[0]));
  add(core, core.length > 1 || !isGeneric(core[0]) ? 0 : 3);
  // Sin la ciudad al final: «X Tampa» → «X».
  const cut = city.length && city.every((c, i) => core[core.length - city.length + i] === c) ? core.slice(0, core.length - city.length) : null;
  if (cut?.length > 1 && !LINK_WORDS.has(cut.at(-1))) add(cut, 1);
  // Recortes: hasta un «and», y la marca sin las palabras de sector.
  for (const base of [core, cut || core]) {
    const i = base.lastIndexOf('and');
    if (i > 1) add(base.slice(0, i), 2);
    let j = base.length;
    while (j > 0 && isGeneric(base[j - 1])) j--;
    if (j > 0 && j < base.length) add(base.slice(0, j), j > 1 ? 2 : 3);
    // «Bright Smiles»: marca + primera palabra de sector.
    if (j > 0 && j + 1 < base.length && base[j] !== 'and') add(base.slice(0, j + 1), 2);
    // Sin el tipo de local final: «48 Hour Grins Dental Implant Center» → «48 Hour Grins».
    const k = base.findIndex((t, n) => n >= 2 && ['dental', 'implant', 'family'].includes(t));
    if (/^\d/.test(base[0]) && k >= 3) add(base.slice(0, k), 1);
  }
  // «BluePeak Heating & Air» también se escribe «Blue Peak Heating and Air».
  const apart = strip(toks(name.split(/\s+[-–—|·:]\s+|\s*[(,|:]\s*/)[0].replace(/(\p{Ll})(?=\p{Lu}\p{Ll}{2})/gu, '$1 ')));
  if (apart.length > core.length && apart.length > 2) add(apart, 1);
  // Marca con mayúscula interior (BrightArch): inconfundible aunque sea una palabra.
  const camel = new Set([...name.matchAll(/\b\p{Lu}\p{Ll}+\p{Lu}\p{L}+\b/gu)].map((m) => norm(m[0])));
  // Persona titular dentro del nombre de la ficha.
  const person = [...name.matchAll(/(?:Dr\.?\s+)?(\p{Lu}[\p{L}'’-]+)\s+(?:\p{Lu}\.?\s+)?(\p{Lu}[\p{L}'’-]+)(?=\s*(?:Jr|Sr|,?\s*(?:D\.?D\.?S|D\.?M\.?D|M\.?D)\b))|Dr\.?\s+(\p{Lu}[\p{L}'’-]+)\s+(?:\p{Lu}\.?\s+)?(\p{Lu}[\p{L}'’-]+)/gu)]
    .map((m) => [norm(m[1] || m[3]), norm(m[2] || m[4])]).filter((p) => !p.some(isGeneric));
  const domain = business.domain || domainOf(business.website || '');
  const value = {
    // Sede: el nombre sigue tras un separador con su propia ciudad.
    branch: name.split(/\s+[-–—|·:]\s+|\s*[(,|:]\s*/).slice(1).some((part) => city.length > 0 && ` ${toks(part).join(' ')} `.includes(` ${city.join(' ')} `)), words: toks(name),
    aliases: [...aliases.values()], camel, person, city, state, isGeneric,
    isPerson: person.some((p) => core.includes(p[0]) && core.includes(p[1])),
    core: core.join(' '), phone: digits(business.phone), domain: SHARED_HOST.test(domain) ? '' : domain.toLowerCase().replace(/^www\./, ''),
  };
  cache.set(business, { key, value });
  return value;
}

/** Separa el texto que lee la persona de los enlaces y títulos de fuentes que añade el motor. */
export function readAnswer(markdown) {
  const cited = [];
  const lines = [];
  for (const rawLine of String(markdown || '').slice(0, MAX_TEXT).replace(/\r/g, '').split('\n')) {
    let out = '', last = 0;
    const onlyLinks = /^\s*(?:!?\[[^\]]*\]\((?:\\.|[^()\\]|\([^()]*\))*\)\s*)+$/.test(rawLine);
    for (const m of rawLine.matchAll(/!?\[((?:\\.|[^[\]\\])*)\]\(((?:\\.|[^()\\]|\([^()]*\))*)\)/g)) {
      const before = rawLine.slice(Math.max(0, m.index - 100), m.index);
      const [, label, url] = m;
      const shown = /utm_source=chatgpt\.com/.test(url)
        || (!url.includes('#:~:text=') && !onlyLinks && !/[.!?)\]]\s*$/.test(before.replace(/^\s*\d+[.)]\s*$/, '')));
      out += rawLine.slice(last, m.index) + (shown ? `\u0002${label}\u0003` : ' ');
      last = m.index + m[0].length;
      cited.push({ url, label, shown, line: lines.length });
    }
    out += rawLine.slice(last);
    lines.push(out);
  }
  return { lines, cited };
}

/** Una web entera puede venir en una sola línea: se parte por espacios para que cada búsqueda sea corta. */
function shortLines(line) {
  if (line.length <= MAX_LINE) return [line];
  const out = [];
  let rest = line.replace(/\s+/g, ' ');
  while (rest.length > MAX_LINE) {
    const stop = rest.lastIndexOf('. ', MAX_LINE), space = rest.lastIndexOf(' ', MAX_LINE);
    const cut = stop > MAX_LINE / 2 ? stop + 1 : space > 0 ? space : MAX_LINE;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  return [...out, rest];
}

/** Qué clase de sitio ocupa el tramo [a,b) de una línea. */
function placeInLine(line, a, b) {
  const head = line.slice(0, a), tail = line.slice(b);
  const heading = /^\s*#{1,6}\s/.test(line);
  const lead = head.replace(/^\s*(?:#{1,6}\s*)?/, '');
  const numbered = /^\s*(?:#{1,6}\s*)?\**\s*\d+[.)]\s/.test(head);
  const bullet = /^\s*[-*•+]\s/.test(line);
  const startsLine = /^(?:[-*•+]\s+|\d+[.)]\s+)?[*_\u0002\s|]*$/.test(lead);
  const boldOpen = /(\*\*|__)\s*$/.test(head);
  const boldWhole = boldOpen && /^\s*(?:[*_]{2}|[(\u2013\u2014|:,-])/.test(tail);
  const inTable = /^\s*\|/.test(line);
  const cellStart = inTable && /\|\s*[*_]*\s*$/.test(head);
  const linkWhole = /\u0002\s*$/.test(head) && /^\s*\u0003/.test(tail);
  const rest = tail.replace(/^[*_\u0003\s|]+/, '');
  return {
    heading, numbered, bullet, startsLine, boldWhole, cellStart, linkWhole,
    wholeLine: startsLine && (rest === '' || /^[(\u2013\u2014·|,-]/.test(rest)),
    label: startsLine && /^\s*[*_]*\s*:|^\s*:\s*[*_]*/.test(tail),
  };
}

function titleCase(tokens, from, to) {
  const rest = tokens.filter((t, i) => (i < from || i >= to) && /^\p{L}/u.test(t.raw) && !LINK_WORDS.has(t.n));
  return rest.length > 0 && rest.filter((t) => t.cap).length / rest.length > 0.6;
}

/** Encuentra todos los nombres de una línea, quedándose siempre con el más largo que encaje. */
function findSpans(line, entries) {
  const tokens = tokenize(line);
  const found = [];
  for (let i = 0; i < tokens.length;) {
    let best = null;
    for (const e of entries.get(stem(tokens[i].n)) || []) {
      const { tokens: want } = e.alias;
      if (best && want.length < best.len) continue;
      let ok = i + want.length <= tokens.length, loose = false;
      for (let k = 0; ok && k < want.length; k++) {
        const t = tokens[i + k];
        if (t.n !== want[k]) { if (stem(t.n) === stem(want[k])) loose = true; else ok = false; }
        // Un nombre no cruza el final de una frase ni una celda.
        if (ok && k) {
          const before = tokens[i + k - 1];
          const gap = line.slice(before.end, t.at).replaceAll('\u0001', '');
          if (/[.!?;:|]|\u0002|\u0003/.test(DOTTED.has(before.n) ? gap.replace(/^\./, '') : gap)) ok = false;
        }
      }
      if (!ok) continue;
      if (!best || want.length > best.len || (best.loose && !loose)) best = { len: want.length, loose, hits: [e] };
      else if (want.length === best.len && loose === best.loose) best.hits.push(e);
    }
    if (best) { found.push({ from: i, to: i + best.len, loose: best.loose, hits: best.hits }); i += best.len; } else i++;
  }
  return { tokens, found };
}

/** ¿Es un nombre propio de verdad en este punto? Devuelve 'yes', 'maybe' o 'no'. */
function judge(line, tokens, span, info, alias, ctx) {
  const inside = tokens.slice(span.from, span.to);
  const content = inside.filter((t) => !LINK_WORDS.has(t.n) && /^\p{L}/u.test(t.raw));
  const capital = content.length > 0 && content.every((t) => t.cap);
  const a = inside[0].at, b = inside.at(-1).end;
  const prev = tokens[span.from - 1], next = tokens[span.to];
  const glued = (x, y) => /^\s+$/.test(line.slice(x, y).replaceAll('\u0001', ' '));
  const place = placeInLine(line, a, b);
  const allCaps = tokens.caps ??= tokens.filter((t) => /\p{L}{3}/u.test(t.raw)).every((t) => t.raw === t.raw.toUpperCase());

  if (!capital) return alias.generic ? 'no' : 'maybe';
  const head = line.slice(Math.max(0, a - 200), a).replace(/[*_\u0002"“”]/g, '');
  if (PAST.test(head) || NOT_KNOWN.test(head)) return 'maybe';
  // «Harbor Dental Implant Centers»: un plural al final de un nombre largo y propio sigue siendo ese nombre.
  const plural = !alias.generic && alias.tokens.length >= 3 && inside.every((t, i) => i === inside.length - 1 || t.n === alias.tokens[i]);
  if (span.loose && !plural) return alias.generic && !place.boldWhole && !place.numbered ? 'no' : 'maybe';

  // Palabras pegadas: «South Tampa Dental Implants» es otro negocio.
  if (prev?.cap && glued(prev.end, a) && !info.city.includes(prev.n)) {
    if (DIRECTION.has(prev.n)) return 'no';
    const opens = STARTERS.has(prev.n);
    if (!opens) return alias.generic ? 'no' : 'maybe';
    if (prev.n === 'and' && prev.raw === '&') return 'maybe';
  }
  if (next && glued(b, next.at) && next.raw === '&' && tokens[span.to + 1]?.cap) {
    if (alias.generic) return 'no';
    if (GENERIC.has(tokens[span.to + 1].n) && !info.aliases[0].tokens.includes(tokens[span.to + 1].n)) return 'maybe';
  }
  if (next?.cap && glued(b, next.at) && !LINK_WORDS.has(next.n) && !info.city.includes(next.n) && !info.state.includes(next.n)) {
    if (alias.generic) return ctx.corroborated ? 'maybe' : 'no';
    const own = info.aliases[0].tokens.includes(next.n) || ['dental', 'clinic', 'office', 'center', 'location', 'team'].includes(next.n);
    if (!own && !allCaps) return 'maybe';
  }
  // Otra sede de la misma marca: «Marca – Riverview».
  const tail = line.slice(b, b + 200).match(/^[*_\u0003]*\s*(?:[-–—·,(]|in\b|of\b)\s*(?:in\s+)?([\p{Lu}][\p{L}. ]+)/u);
  if (tail) {
    const said = toks(tail[1]).join(' ');
    const other = ctx.cities.find((c) => said === c || said.startsWith(`${c} `));
    if (other && other !== info.city.join(' ') && other !== ctx.home) return 'maybe';
  }
  // Una ficha que es una sede («Marca - Kendall, FL») no se lleva las menciones de otra que no conocemos.
  if (info.branch) {
    const at = line.slice(b, b + 80).match(/^[*_\u0003]*\s*(?:\(|[-–—]\s+|,\s+|(?:in|of)\s+)((?:\p{Lu}[\p{L}.'’]*\s?){1,3})(?=[),.;:*]|\s|$)/u);
    const said = at ? toks(at[1]) : [];
    const own = new Set([...info.words, ...info.city, ...info.state, ...ctx.home.split(' ')]);
    if (said.length && !said.some((t) => own.has(t) || LEGAL.has(t) || t === 'dr' || (GENERIC.has(t) && !PLACEISH.has(t)))) return 'maybe';
  }

  if (alias.tokens.length === 1) {
    if (info.camel.has(alias.tokens[0])) return 'yes';
    if (PLACEISH.has(alias.tokens[0]) || (prev?.cap && glued(prev.end, a)) || (next?.cap && glued(b, next.at))) return ctx.corroborated ? 'maybe' : 'no';
    return 'maybe';
  }
  // «Mount Alder» o «Fort Juniper» a secas suelen ser el lugar, no el negocio que lo lleva en el nombre.
  if (alias.tier >= 2 && ['mt', 'ft', 'lake', 'port', 'cape'].includes(alias.tokens[0]) && !ctx.corroborated) return 'maybe';
  if (!alias.generic) return alias.tier <= 1 || !alias.tokens.every((t) => info.isGeneric(t) || PLACEISH.has(t)) ? 'yes' : 'maybe';

  // Nombre hecho de palabras corrientes: la estructura o una prueba aparte tienen que confirmarlo.
  if (allCaps && tokens.length > inside.length) return ctx.corroborated ? 'yes' : 'maybe';
  const strong = alias.tier <= 1 || ctx.corroborated;
  const ok = strong ? 'yes' : 'maybe';
  if (ctx.corroborated && (place.wholeLine || place.boldWhole || place.cellStart || place.linkWhole)) return 'yes';
  if (place.numbered && place.wholeLine) return ok;
  if (place.heading) return ctx.siblings || !place.wholeLine && !titleCase(tokens, span.from, span.to) ? ok : 'maybe';
  if (place.boldWhole || place.cellStart) return !place.label || ctx.siblings ? ok : 'maybe';
  if (place.linkWhole) return 'maybe';
  if (place.wholeLine) return ok;
  if (place.label) return ctx.siblings ? ok : 'maybe';
  if (titleCase(tokens, span.from, span.to)) return 'maybe';
  if (!prev && content.length >= 2 && next && VERBS.has(next.n) && glued(b, next.at)) return ok;
  if (prev && PHRASE_LEAD.has(prev.n)) return 'maybe';
  // En mitad de una frase normal, las mayúsculas indican nombre propio. Nombres de dos palabras o menos, no bastan.
  return prev && content.length >= 2 ? ok : 'maybe';
}

export const tidy = (line) => line.replace(/[\u0001-\u0003]/g, '').replace(/\s+/g, ' ').replace(/^\s*#{1,6}\s*/, '').replace(/\*\*|__/g, '').replace(/(^|\s)_(?=\S)|_(?=\s|$)/g, '$1').replace(/\s*\|\s*/g, ' · ').replace(/^[\s·*•-]+|[\s·]+$/g, '').replace(/\s+/g, ' ');

/**
 * Clasifica una respuesta para todos los negocios a la vez.
 * Devuelve un Map negocio → {status, how, quote}.
 */
export function classifyAnswer(answer, businesses, { home } = {}) {
  const { lines: whole, cited } = readAnswer(answer);
  const lines = whole.flatMap(shortLines);
  const area = [...new Set([home || '', ...businesses.map((b) => b.city || '')].flatMap(toks))].sort();
  const infos = businesses.map((b) => ({ business: b, info: aliasesOf(b, area) }));
  const entries = new Map();
  for (const x of infos) for (const alias of x.info.aliases) {
    const k = stem(alias.tokens[0]);
    if (!entries.has(k)) entries.set(k, []);
    entries.get(k).push({ x, alias });
  }
  const cities = [...new Set(infos.map((x) => x.info.city.join(' ')).filter(Boolean))];
  const homeCity = toks(home || '').join(' ');
  const parsed = lines.map((line) => ({ line, ...findSpans(line, entries) }));
  const visibleText = lines.join('\n');
  const phones = new Set([...visibleText.matchAll(/(?:\+?1[\s.-]{0,3})?\(?\d{3}\)?[\s.\-–]{0,5}\d{3}[\s.\-–]{0,5}\d{4}/g)].map((m) => digits(m[0])));
  const plainHosts = [...new Set([...visibleText.matchAll(/(?<![a-z0-9-])[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63}){1,8}/gi)].map((m) => m[0].toLowerCase().replace(/(?:\.(?![a-z]{2,}$)[a-z0-9-]*)+$/, '').replace(/^www\./, '')))];
  const flat = toks(visibleText).join(' ');

  // Pruebas aparte del nombre: teléfono, dominio o titular en la misma respuesta.
  const proof = new Map();
  for (const x of infos) {
    const { phone, domain, person } = x.info;
    const phoneShared = phone && infos.some((y) => y !== x && y.info.phone === phone && y.info.core !== x.info.core);
    const link = cited.find((c) => sameSite(domainOf(c.url), domain));
    const named = person.some(([f, l]) => new RegExp(`\\b${f}\\s+(?:\\w\\s+)?${l}\\b`).test(flat));
    proof.set(x, { phone: !!phone && phone.length === 10 && phones.has(phone) && !phoneShared, link, plain: !!domain && plainHosts.some((h) => sameSite(h, domain)), named });
  }
  const twins = (p, q) => p === q || (p.info.core === q.info.core && ((p.info.domain && p.info.domain === q.info.domain) || (p.info.phone && p.info.phone === q.info.phone)));

  // ¿Hay otros nombres inconfundibles en títulos, negritas o viñetas? Entonces la respuesta es una lista de negocios.
  const listed = new Set();
  for (const p of parsed) for (const s of p.found) for (const h of s.hits) {
    if (h.alias.generic || h.alias.tokens.length < 2 || s.loose) continue;
    const pl = placeInLine(p.line, p.tokens[s.from].at, p.tokens[s.to - 1].end);
    if (pl.startsLine || pl.boldWhole || pl.cellStart) listed.add(h.x);
  }

  const best = new Map(infos.map((x) => [x, { status: 'absent', how: null, quote: null }]));
  const rank = { absent: 0, unsure: 1, mentioned: 2 };
  const raise = (x, status, how, quote) => { if (rank[status] > rank[best.get(x).status]) best.set(x, { status, how, quote }); };

  for (const p of parsed) for (const s of p.found) {
    // Con el mismo texto para varios negocios gana quien lo lleva como nombre completo; si empatan, duda.
    const top = Math.min(...s.hits.map((h) => h.alias.tier));
    const seen = new Map();
    for (const h of s.hits) if (!seen.has(h.x) || h.alias.tier < seen.get(h.x).alias.tier) seen.set(h.x, h);
    const hits = [...seen.values()];
    const winners = hits.filter((h) => h.alias.tier === top);
    for (const h of hits) {
      const pr = proof.get(h.x);
      const corroborated = pr.phone || !!pr.link || pr.plain || pr.named;
      const rivals = winners.filter((w) => !twins(w.x, h.x));
      const verdict = judge(p.line, p.tokens, s, h.x.info, h.alias, { corroborated, cities, home: homeCity, siblings: [...listed].some((l) => l !== h.x) });
      if (verdict === 'no') continue;
      const hardProof = pr.phone || !!pr.link || pr.plain;
      const contested = rivals.length > 0 && !(hardProof && rivals.every((r) => { const q = proof.get(r.x); return !(q.phone || q.link || q.plain); }));
      if (contested && h.alias.tier > top) continue;
      raise(h.x, verdict === 'yes' && !contested ? 'mentioned' : 'unsure', 'name', tidy(p.line));
    }
  }
  for (const x of infos) {
    const pr = proof.get(x);
    if (pr.phone) {
      const line = lines.find((l) => digits(l).includes(x.info.phone));
      raise(x, 'mentioned', 'phone', tidy(line || ''));
    }
    if (pr.plain) raise(x, 'mentioned', 'website', tidy(lines.find((l) => l.toLowerCase().includes(x.info.domain)) || ''));
    if (pr.link) raise(x, 'unsure', 'link', tidy(pr.link.label));
    if (pr.named) raise(x, x.info.isPerson ? 'mentioned' : 'unsure', 'person', tidy(lines.find((l) => x.info.person.some((q) => q.every((w) => toks(l).includes(w)))) || ''));
  }
  return new Map(infos.map((x) => [x.business, best.get(x)]));
}

export function classifyMention(answer, business, others = [], opts) {
  const same = (o) => o === business || (o.id != null && o.id === business.id) || (o.place_id && o.place_id === business.place_id);
  return classifyAnswer(answer, [business, ...others.filter((o) => !same(o))], opts).get(business);
}

export const isMentioned = (answer, business, others = []) => classifyMention(answer, business, others).status === 'mentioned';

/** La misma marca con dos fichas (dos sedes): mismo nombre y misma web o teléfono. */
export function sameBrand(a, b) {
  const x = aliasesOf(a), y = aliasesOf(b);
  return x.core === y.core && ((!!x.domain && x.domain === y.domain) || (!!x.phone && x.phone === y.phone));
}

/** Negocios conocidos que aparecen en las respuestas, sin contar el propio. */
export function extractRivals(answers, known, { exclude, home } = {}) {
  const tally = new Map(known.map((b) => [b, { mentioned: 0, unsure: 0 }]));
  for (const a of answers) {
    for (const [b, r] of classifyAnswer(a, known, { home })) if (r.status !== 'absent') tally.get(b)[r.status]++;
  }
  return [...tally].filter(([b, t]) => t.mentioned > 0 && b !== exclude && (exclude?.id == null || b.id !== exclude.id))
    .map(([business, t]) => ({ business, ...t, total: answers.length - t.unsure, rate: t.mentioned / (answers.length - t.unsure) }))
    .sort((x, y) => y.mentioned - x.mentioned || String(x.business.name).localeCompare(y.business.name));
}
