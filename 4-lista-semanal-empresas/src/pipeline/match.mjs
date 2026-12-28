// Reglas puras: ¿el puesto es de este nicho?, ¿es en Estados Unidos?, ¿qué revela el texto?

const norm = (s) => ` ${String(s).toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim()} `;
const has = (t, words) => words.some((w) => t.includes(norm(w)));

// Falsos positivos que comparten palabras con el nicho pero no son la función que compra una agencia.
const NOT = {
  support: ['manufacturing', 'soc support', 'it support', 'it helpdesk', 'it help desk', 'desktop support', 'sales support', 'hr support', 'people support', 'payroll support', 'clinical support', 'family support', 'peer support', 'behavioral support', 'learning support', 'legal support', 'litigation support', 'production support', 'operations support specialist', 'warehouse', 'store', 'retail', 'cafe', 'barista', 'flight', 'fraud', 'marketing support', 'recruiting support', 'field support', 'program support', 'administrative support', 'office support', 'it technical support', 'accounting', 'billing support engineer', 'employment support', 'housing', 'residential', 'patient', 'internal', 'sales representative', 'sales rep', 'collections', 'loan processing', 'underwriting', 'tax expert', 'supply chain', 'end user support'],
  outbound: ['outbound operations', 'outbound operation', 'outbound associate', 'fulfillment', 'supply chain', 'freight', 'inventory', 'shipping', 'operator', 'software engineer', 'associate director drug', 'picker', 'packer', 'clinical'],
  revops: ['clinical', 'pharmacy', 'trading', 'recruiter', 'events'],
  'paid-growth': ['recruiter', 'organic', 'seo', 'lifecycle', 'copywriter', 'designer'],
  'security-compliance': ['trade compliance', 'tax', 'clinical', 'pharma', 'healthcare compliance', 'aml', 'kyc', 'bsa', 'broker dealer', 'export', 'environmental', 'ehs', 'food', 'safety', 'fair lending', 'marketing compliance', 'global security manager', 'corporate security', 'protective', 'site security', 'facility security', 'industrial security', 'personnel security', 'national security', 'sales', 'account executive', 'recruiter', 'loss prevention', 'event security', 'program security'],
};
const ALWAYS_NOT = ['software engineer', 'software engineering', 'product manager', 'data scientist', 'data engineer', 'machine learning', 'backend', 'frontend', 'full stack', 'new grad', 'university graduate', 'apprentice', 'internship', 'talent pool', 'talent community', 'general application', 'future opportunities', 'future openings', 'expression of interest', 'evergreen'];

export function matchTitle(niche, title) {
  const t = norm(title);
  return has(t, niche.titles) && !has(t, niche.exclude) && !has(t, NOT[niche.id] ?? []) && !has(t, ALWAYS_NOT);
}

// Títulos de la misma familia aunque no entren en la lista: sirven para no decir «el único» cuando no lo es.
const FAMILY = {
  support: /\b(support|customer (?:service|care|experience)|help ?desk|contact center|call center)\b/i,
  outbound: /\b(sales development|business development|[sb]drs?|outbound)\b/i,
  revops: /\b(rev(?:enue)? ?op\w*|sales op\w*|marketing op\w*|gtm|crm|salesforce|hubspot)\b/i,
  'paid-growth': /\b(growth|paid|performance market\w*|demand gen\w*|acquisition|media buy\w*)\b/i,
  'security-compliance': /\b(security|compliance|grc|ciso|infosec)\b/i,
};
export const inFamily = (niche, title) => FAMILY[niche.id].test(title);

// Puestos cuyo trabajo se parece más (o menos) a lo que vende quien compra la lista.
const FIT = {
  support: [/\b(representative|agent|associate|specialist|advocate|help ?desk)\b/i, 6, 'first-line role, the part of support most often outsourced'],
  revops: [/\b(admin|administrator|developer|architect|gtm engineer|systems)\b/i, 5, 'hands-on systems role, close to implementation work'],
  'paid-growth': [/\b(paid|performance|media buyer|user acquisition)\b/i, 6, 'role is about running paid channels'],
  'security-compliance': [/\b(grc|compliance|information security|analyst)\b/i, 8, 'compliance or information security role, close to vCISO and audit work'],
};
export const fit = (nicheId, title) => (FIT[nicheId]?.[0].test(title) ? FIT[nicheId].slice(1) : null);
export const isTemp = (title) => /\b(maternity|paternity|parental leave|leave cover\w*|temporary|temp|interim|fixed[- ]term|contract|contractor)\b/i.test(title);

// «Compliance manager» puede ser bancario o sanitario: solo vale si el texto habla de seguridad de la información.
// Y «security manager» puede ser de vigilancia.
export function needsProof(niche, title) {
  return niche.id === 'security-compliance' && !/\b(grc|information security|infosec|security compliance|security engineer|soc analyst|ciso|cyber\w*)\b/i.test(title);
}
export const hasSecurityProof = (text) => (text.match(/\b(SOC ?2|ISO ?27001|FedRAMP|HITRUST|PCI[ -]DSS|NIST|CMMC|information security|infosec|cyber ?security|vulnerabilit(?:y|ies)|SIEM)\b/gi) ?? []).length >= 2;

const LEADER = /\b(head|vp|svp|evp|vice president|director|chief|cro|cmo|ciso)\b/i;
export const isLeader = (title) => LEADER.test(title);

// --- Ubicación ---
const STATES = 'Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|District of Columbia';
const CODES = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';
const CITIES = 'San Francisco|SF|Bay Area|NYC|Brooklyn|Manhattan|Los Angeles|San Diego|San Jose|Palo Alto|Mountain View|Menlo Park|Redwood City|San Mateo|Oakland|Sunnyvale|Santa Monica|Seattle|Bellevue|Portland|Austin|Dallas|Houston|San Antonio|Plano|Denver|Boulder|Salt Lake City|Lehi|Phoenix|Scottsdale|Tempe|Las Vegas|Chicago|Boston|Philadelphia|Pittsburgh|Atlanta|Miami|Tampa|Orlando|Charlotte|Raleigh|Durham|Nashville|Minneapolis|Detroit|Ann Arbor|Columbus|Cincinnati|Cleveland|Indianapolis|St\\.? Louis|Kansas City|Milwaukee|Baltimore|Arlington|McLean|Reston|Silicon Valley';
const US = /\b(United States(?: of America)?|USA|US|U\.S\.A?\.?|Americas - US)(?![a-z])/;
const US_PLACE = new RegExp(`\\b(${STATES}|${CITIES})\\b`, 'i');
const US_CODE = new RegExp(`(?:,|\\s-|\\(|^|/)\\s*(${CODES})(?=$|[\\s,;)/-])`);
const FOREIGN = /\b(Canada|Toronto|Vancouver|Montreal|Ontario|Quebec|British Columbia|Alberta|Calgary|Ottawa|Mexico(?! Beach)|México|CDMX|Guadalajara|Brazil|Brasil|S[aã]o Paulo|Argentina|Colombia|Bogot[aá]|Chile|Peru|Costa Rica|Latin America|LATAM|United Kingdom|UK|England|Scotland|London|Manchester|Ireland|Dublin|Germany|Berlin|Munich|France|Paris|Spain|Madrid|Barcelona|Portugal|Lisbon|Italy|Milan|Netherlands|Amsterdam|Belgium|Switzerland|Zurich|Austria|Vienna|Sweden|Stockholm|Norway|Denmark|Copenhagen|Finland|Helsinki|Poland|Warsaw|Krak[oó]w|Czech\w*|Prague|Romania|Bucharest|Hungary|Budapest|Ukraine|Serbia|Bulgaria|Sofia|Greece|Athens|Turkey|Istanbul|Israel|Tel Aviv|India|Bangalore|Bengaluru|Hyderabad|Mumbai|Pune|Gurgaon|Gurugram|Delhi|Chennai|Noida|Pakistan|Philippines|Manila|Singapore|Malaysia|Kuala Lumpur|Indonesia|Jakarta|Thailand|Bangkok|Vietnam|Japan|Tokyo|Korea|Seoul|China|Shanghai|Beijing|Shenzhen|Hong Kong|Taiwan|Taipei|Australia|Sydney|Melbourne|New Zealand|Auckland|South Africa|Cape Town|Johannesburg|Nigeria|Lagos|Kenya|Nairobi|Egypt|Cairo|UAE|Dubai|Saudi|EMEA|APAC|Europe|European Union|Asia|Africa|Tbilisi|Estonia|Tallinn|Lithuania|Vilnius|Latvia|Riga|Cyprus|Croatia|Slovenia|Slovakia|Luxembourg)\b/i;

const isUsCountry = (c) => /^(us|usa|united states( of america)?|u\.s\.a?\.?)$/i.test(String(c ?? '').trim());
const REMOTE_US = /\b(?:based|located|resid\w+|live|work|working|eligible|authori[sz]ed|anywhere|remote(?:ly)?)\b[^.\n]{0,40}\b(?:in|within|across|from)\s+(?:the\s+)?(?:continental\s+|contiguous\s+)?(?:United States|USA|U\.S\.|US\b)/;

// Devuelve null si no hay prueba de que sea en Estados Unidos; si no, el texto a mostrar.
// `text` solo se usa para un «Remote» sin país.
export function usLocation(job, text = null) {
  const parts = job.locations.flatMap((l) => l.split(/\s*(?:;|\||•|\n|\s+or\s+)\s*/i)).map((s) => s.trim()).filter(Boolean);
  const country = isUsCountry(job.country), foreignCountry = job.country && !country;
  const us = [];
  let vague = false;
  for (const p of [...new Set(parts)]) {
    if (US.test(p)) us.push(p);
    else if (FOREIGN.test(p) && !/New Mexico/i.test(p)) continue;
    else if (US_PLACE.test(p) || US_CODE.test(p)) { if (!foreignCountry || parts.length > 1) us.push(p); }
    else if (country) us.push(p);
    else if (/remote|anywhere|distributed|north america|virtual/i.test(p)) vague = true;
  }
  if (us.length) return us.length > 3 ? `${us.slice(0, 3).join('; ')} +${us.length - 3} more` : us.join('; ');
  if (!parts.length && country) return job.remote ? 'Remote, US' : 'United States';
  if (vague && !foreignCountry) return text === null ? 'unknown' : REMOTE_US.test(text) ? 'Remote, US' : null;
  return null;
}

// --- Texto (en memoria) → hechos ---
const TOOL_RE = { Outreach: /\bOutreach(?:\.io)?\b(?=\s*[,/)]|\.io|\s+(?:and|or)\s+[A-Z])/, Clay: /\bClay\b/, Apollo: /\bApollo(?:\.io)?\b/, Clari: /\bClari\b/, Looker: /\bLooker\b/, Gong: /\bGong\b/, Vanta: /\bVanta\b/, Drata: /\bDrata\b/, Intercom: /\bIntercom\b/, TikTok: /\bTikTok\b/, 'Meta Ads': /\b(?:Meta|Facebook) Ads?\b/i, 'Google Ads': /\b(?:Google Ads|AdWords)\b/i, 'LinkedIn Ads': /\bLinkedIn Ads?\b/i, GA4: /\b(?:GA4|Google Analytics 4)\b/i, 'Google Analytics': /\bGoogle Analytics\b(?! 4)/i, 'SOC 2': /\bSOC ?(?:2|II)\b/i, 'ISO 27001': /\bISO(?:\/IEC)? ?27001\b/i };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const tools = (niche, text, company = '') => niche.tools.filter((t) => t.toLowerCase() !== company.toLowerCase() && (TOOL_RE[t] ?? new RegExp(`\\b${esc(t)}\\b`, 'i')).test(text));

const SIGNS = {
  // «Build pipeline from scratch» lo dice cualquier vacante de ventas: solo cuenta si lo que se construye es el equipo o la función.
  all: { listed: /\((?:NYSE|NASDAQ)\b|\b(?:NYSE|NASDAQ) ?:|\bpublicly[- ]traded company\b/i, scratch: /\b(?:function|program|team|department|practice|organi[sz]ation|operations?|infrastructure|processes)\b[^.\n]{0,50}\b(?:from scratch|from the ground up|from zero|0 ?(?:to|→|->) ?1)\b|\b(?:first|founding) (?:[\w-]+ ){0,2}(?:hire|team member|SDR|BDR|marketer|GTM engineer|security engineer)\b/i },
  support: { hours: /\b(?:24\/7|24x7|around[- ]the[- ]clock|night shift|overnight|weekend (?:shift|coverage|hours)|weekends)\b/i },
  outbound: { cold: /\bcold[- ](?:call\w*|email\w*|outreach|outbound)\b/i },
  revops: { migration: /\b(?:migrat(?:e|ion|ing)|re-?implement\w*|CRM (?:implementation|clean ?up)|data (?:hygiene|clean ?up|quality))\b/i },
  'paid-growth': { agency: /\b(?:(?:manage|managing|work(?:ing)? with|oversee\w*|partner\w* with|coordinat\w+)[^.\n]{0,60}\bagenc(?:y|ies)|(?:external|media|creative|agency) (?:agencies|partners))\b/i },
  'security-compliance': { audit: /\b(?:audit readiness|(?:SOC ?2|ISO(?: 27001)?|security|compliance|external|internal|customer|FedRAMP|PCI) audits?|auditors?|certification (?:process|effort|program)\w*)\b/i },
};
export function signs(nicheId, text) {
  const out = {};
  for (const [k, re] of Object.entries({ ...SIGNS.all, ...SIGNS[nicheId] })) if (re.test(text)) out[k] = true;
  return out;
}

// --- Quién publica ---
const RECRUITER_NAME = /\b(staffing|recruit(?:ing|ment|ers?)|talent (?:solutions|partners|acquisition|group|agency)|headhunt\w*|executive search|employment (?:agency|services)|manpower|adecco|randstad|robert half|hirewell|jobgether|outsourc\w*|BPO)\b/i;
const FOR_CLIENT = /\b(?:our client is|on behalf of (?:our|a) client|our client,|for (?:one of )?our clients? (?:is|are|in|who)|is (?:recruiting|hiring) (?:for|on behalf of) (?:our|a) client|one of our (?:portfolio|partner) companies is)\b/i;
// Agencias y externalizadores: son competencia de quien compra la lista, no un cliente posible.
const VENDOR = /\b(?:we(?:'|’)?(?:re| are) an? (?:[\w-]+,? ){0,6}(?:agency|consultancy|consulting firm|BPO|managed (?:security )?services? provider|MSP|MSSP)|(?:leading|award[- ]winning|full[- ]service|independent|global|digital|performance|growth) (?:[\w-]+ ){0,4}(?:agency|consultancy)\b(?! (?:partners?|experience|background))|provider of (?:outsourced|staffing|managed security)|staffing (?:agency|firm|company)|cyber ?security consult(?:ancy|ing) (?:firm|company))/i;
export function vendorReason(company, text) {
  if (RECRUITER_NAME.test(company) || FOR_CLIENT.test(text)) return 'staffing';
  if (VENDOR.test(text) && /\b(?:our|for|multiple|client) (?:clients?|accounts|portfolio)\b/i.test(text)) return 'agency';
  return null;
}

// --- Nombre y web de la empresa ---
const key = (s) => String(s ?? '').toLowerCase().replace(/\b(inc|llc|ltd|corp|corporation|co|gmbh|plc)\b\.?/g, '').replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]/g, '');
export const sameName = (a, b) => { const x = key(a), y = key(b); return Boolean(x && y) && (x === y || (Math.min(x.length, y.length) >= 4 && (x.startsWith(y) || y.startsWith(x)))); };

// La semilla cruza tableros con nombres de otras fuentes y a veces acierta el identificador pero no la empresa.
// Greenhouse da el nombre real; en Lever y Ashby se comprueba que el nombre salga en la propia vacante.
export function identify(board, job, text) {
  const tidy = (s) => s.replace(/\s*\([^)]*\)\s*$/, '').replace(/,?\s+(?:Inc|LLC|Ltd|Corp)\.?$/i, '').trim();
  let company = board.company ? tidy(board.company) : null, sure = false;
  if (job.companyName) { sure = sameName(job.companyName, company); company = tidy(job.companyName); }
  else {
    // Se queda la grafía con mayúsculas más repetida en la vacante («ServiceTitan» y no «Servicetitan»).
    const spelled = (n) => {
      const seen = new Map();
      for (const m of text.matchAll(new RegExp(`(?<![\\w])${n.split(/[\s_-]+/).filter(Boolean).map(esc).join('[\\s_-]?')}(?![\\w]|\\.[a-z])`, 'gi'))) if (/[A-Z]/.test(m[0])) seen.set(m[0], (seen.get(m[0]) ?? 0) + 1);
      return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0].replace(/\s+/g, ' ') ?? null;
    };
    const real = company && spelled(company);
    if (real) { sure = true; company = real; }
    else {
      company = spelled(board.slug) ?? board.slug.split(/[-_]/).map((w) => w[0]?.toUpperCase() + w.slice(1)).join(' ');
    }
  }
  let site = sure ? board.site : null;
  if (!site) {
    const wanted = new Set([key(company), key(board.slug)]);
    for (const [, d] of text.matchAll(/(?:https?:\/\/(?:www\.)?|www\.|@)([a-z0-9-]+\.(?:com|io|ai|co|org|net|app|dev|health|xyz|so|us|tech))\b/gi)) if (wanted.has(key(d.split('.')[0]))) { site = d.toLowerCase(); break; }
  }
  return { company, site: site || null };
}
