// Lectura de los tableros públicos de Greenhouse, Lever y Ashby a un formato común.
// Vacante: { id, title, url, publishedAt, locations:[texto], country, remote, companyName, text }.
// `text` vive solo en memoria; nadie lo guarda.

const UA = 'HiringSignalsBot/1.0 (weekly reader of public job boards)';
const RULES = {
  'boards-api.greenhouse.io': { parallel: 4, delay: 60 },
  'api.ashbyhq.com': { parallel: 4, delay: 60 },
  'api.lever.co': { parallel: 1, delay: 1000 },
};
export const ATS_HOSTS = ['job-boards.greenhouse.io', 'boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com'];

export class AtsError extends Error {
  constructor(status, host) { super(`${host}: ${status || 'red'}`); this.status = status; }
}

const wait = (ctx, ms) => (ctx.sleep ? ctx.sleep(ms) : new Promise((r) => setTimeout(r, ms)));

// Un turno por host y por ctx: limita paralelo y separa las peticiones.
const gates = new WeakMap();
function gate(ctx, host) {
  if (!gates.has(ctx)) gates.set(ctx, new Map());
  const m = gates.get(ctx);
  if (!m.has(host)) m.set(host, { free: RULES[host].parallel, waiting: [] });
  return m.get(host);
}

async function getJson(ctx, url) {
  const host = new URL(url).host, g = gate(ctx, host), { delay } = RULES[host];
  if (g.free > 0) g.free--; else await new Promise((r) => g.waiting.push(r));
  try {
    for (let i = 0; ; i++) {
      let r = null;
      try { r = await ctx.fetch(url, { headers: { 'user-agent': UA, accept: 'application/json' }, signal: AbortSignal.timeout(45000) }); } catch { /* red */ }
      if (r?.ok) {
        try { const j = await r.json(); await wait(ctx, delay); return j; } catch { r = null; }
      }
      const status = r?.status ?? 0;
      const again = status === 0 || status === 429 || status >= 500;
      if (!again || i >= 4) { await wait(ctx, delay); throw new AtsError(status, host); }
      const after = Number(r?.headers?.get?.('retry-after'));
      await wait(ctx, after > 0 ? Math.min(after, 60) * 1000 : 1500 * 2 ** i);
    }
  } finally {
    const next = g.waiting.shift();
    if (next) next(); else g.free++;
  }
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', bull: '•' };
const cp = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ');
const unescape = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, h, n) => (d ? cp(+d) : h ? cp(parseInt(h, 16)) : ENT[n] ?? m));
// Greenhouse manda HTML escapado: se deshace, se quitan etiquetas y se deshacen las entidades de dentro.
export const htmlToText = (s) => unescape(unescape(String(s ?? '')).replace(/<\/(p|li|div|h\d)>|<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')).replace(/[ \t\u00a0]+/g, ' ');

const iso = (v) => { const d = new Date(v ?? NaN); return Number.isNaN(+d) ? null : d.toISOString(); };
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const enc = encodeURIComponent;

// Un 200 con otra forma es un error, no un tablero vacío: si no, un cambio de la API parecería una semana sin vacantes.
function rowsOf(v) { if (!Array.isArray(v)) throw new AtsError(0, 'respuesta con otra forma'); return v; }

const adapters = {
  async greenhouse(ctx, slug) {
    const d = await getJson(ctx, `https://boards-api.greenhouse.io/v1/boards/${enc(slug)}/jobs`);
    return rowsOf(d.jobs).map((j) => ({
      id: String(j.id), title: clean(j.title),
      // Muchos tableros enlazan a la web propia; el enlace de Greenhouse siempre lleva a la misma vacante.
      url: `https://job-boards.greenhouse.io/${enc(slug)}/jobs/${j.id}`,
      publishedAt: iso(j.first_published), locations: [clean(j.location?.name)].filter(Boolean),
      country: null, remote: /\bremote\b/i.test(j.location?.name ?? ''), companyName: clean(j.company_name) || null, text: null,
    }));
  },
  async lever(ctx, slug) {
    const d = await getJson(ctx, `https://api.lever.co/v0/postings/${enc(slug)}?mode=json`);
    return rowsOf(d).map((j) => ({
      id: String(j.id), title: clean(j.text), url: `https://jobs.lever.co/${enc(slug)}/${j.id}`,
      publishedAt: iso(j.createdAt), locations: (j.categories?.allLocations?.length ? j.categories.allLocations : [j.categories?.location]).map(clean).filter(Boolean),
      country: j.country || null, remote: j.workplaceType === 'remote', companyName: null,
      text: [j.descriptionPlain, ...(j.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`), j.additionalPlain].filter(Boolean).join('\n'),
    }));
  },
  async ashby(ctx, slug) {
    const d = await getJson(ctx, `https://api.ashbyhq.com/posting-api/job-board/${enc(slug)}`);
    return rowsOf(d.jobs).filter((j) => j.isListed !== false).map((j) => ({
      id: String(j.id), title: clean(j.title), url: `https://jobs.ashbyhq.com/${enc(slug)}/${j.id}`,
      publishedAt: iso(j.publishedAt),
      locations: [j.location, ...(j.secondaryLocations ?? []).map((l) => l.location)].map(clean).filter(Boolean),
      country: j.address?.postalAddress?.addressCountry || null,
      // isRemote también es true en híbridos: manda workplaceType cuando existe.
      remote: j.workplaceType ? j.workplaceType === 'Remote' : Boolean(j.isRemote), companyName: null, text: j.descriptionPlain ?? null,
    }));
  },
};

export async function fetchBoard(ctx, board) {
  return adapters[board.ats](ctx, board.slug);
}

// Lever y Ashby ya traen el texto en la lista; Greenhouse lo da por vacante.
export async function fetchText(ctx, board, job) {
  if (job.text !== null || board.ats !== 'greenhouse') return job.text ?? '';
  const d = await getJson(ctx, `https://boards-api.greenhouse.io/v1/boards/${enc(board.slug)}/jobs/${enc(job.id)}`);
  return htmlToText(d.content);
}

export async function boardName(ctx, slug) {
  return clean((await getJson(ctx, `https://boards-api.greenhouse.io/v1/boards/${enc(slug)}`)).name) || null;
}
