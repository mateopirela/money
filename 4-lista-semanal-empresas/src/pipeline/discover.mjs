// Agente explorador: busca tableros nuevos con Google (a través de treg) y los comprueba en la API del ATS.
// De la búsqueda no se guarda nada: solo el tablero comprobado.
import { niches as loadNiches, pool, readJson } from '../core/util.mjs';
import { boardName, fetchBoard } from './ats.mjs';
import { sameName } from './match.mjs';
import { openTreg } from './treg.mjs';

const SITES = [['greenhouse', 'job-boards.greenhouse.io'], ['ashby', 'jobs.ashbyhq.com'], ['lever', 'jobs.lever.co'], ['greenhouse', 'boards.greenhouse.io']];
const HOST_ATS = Object.fromEntries(SITES.map(([a, h]) => [h, a]));
const PLACES = ['United States', 'Remote US', 'New York', 'San Francisco', 'Austin', 'Boston', 'Chicago', 'Denver', 'Los Angeles', 'Seattle', 'Atlanta', 'Miami', 'Dallas', 'Houston', 'Philadelphia', 'San Diego', 'Phoenix', 'Salt Lake City', 'Nashville', 'Charlotte', 'Raleigh', 'Portland', 'Minneapolis', 'Washington DC', 'Tampa', 'Columbus', 'Detroit', 'Kansas City', 'Pittsburgh', 'Indianapolis', 'Florida', 'Texas', 'California', 'Ohio', 'Michigan', 'Virginia', 'New Jersey', 'Arizona', 'Utah', 'Tennessee'];
const RESERVED = new Set(['embed', 'jobs', 'api', 'search', 'about', 'v1', 'job-boards', 'static', 'assets']);

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
// Consulta n de un recorrido fijo que pasa por todas las combinaciones sin repetir y mezclando nichos, ATS y lugares.
export function query(n) {
  // «sdr», «grc»… son títulos cortos que Google resuelve bien entre comillas igual que los largos.
  const titles = [...new Set(loadNiches().flatMap((x) => x.titles))];
  const total = titles.length * SITES.length * PLACES.length;
  let step = Math.floor(total * 0.618); while (gcd(step, total) !== 1) step++;
  let i = (n * step) % total;
  const site = SITES[i % SITES.length]; i = Math.floor(i / SITES.length);
  const title = titles[i % titles.length]; i = Math.floor(i / titles.length);
  return `site:${site[1]} "${title}" ${PLACES[i]}`;
}

const slugOk = (s) => /^[a-z0-9][a-z0-9._-]{1,60}$/i.test(s) && !RESERVED.has(s.toLowerCase());

// Resultado de búsqueda → tableros candidatos. `check` = nombre que hay que confirmar cuando el identificador es deducido.
export function candidates(results, ats) {
  const out = new Map();
  for (const r of results ?? []) {
    let u = null; try { u = new URL(r.url ?? r.link); } catch { /* sin enlace */ }
    const known = u && HOST_ATS[u.hostname];
    if (known) {
      let slug = null;
      try { slug = decodeURIComponent(u.pathname.split('/')[1] ?? ''); } catch { /* % suelto */ }
      if (slug === 'embed') slug = u.searchParams.get('for');
      // Los identificadores de Greenhouse no distinguen mayúsculas; los de Lever y Ashby sí pueden.
      if (slug && known === 'greenhouse') slug = slug.toLowerCase();
      if (slug && slugOk(slug)) out.set(`${known}:${slug}`, { ats: known, slug, check: null });
      continue;
    }
    if (u && !/(^|\.)google\.[a-z.]+$/.test(u.hostname)) continue; // otra web: no es un tablero
    // Enlace de Google sin destino legible: se deduce del título («… @ Empresa», «… at Empresa»).
    const name = String(r.title ?? '').match(/(?:\s@\s|\sat\s)([^|·@]{2,50}?)(?:\s*[-|·…].*)?$/)?.[1]?.replace(/\.+$/, '').trim();
    if (!name) continue;
    const base = name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9 -]/g, '').trim();
    const slug = base.replace(/[\s-]+/g, '');
    if (slugOk(slug)) out.set(`${ats}:${slug}`, out.get(`${ats}:${slug}`) ?? { ats, slug, check: name });
  }
  return [...out.values()];
}

async function verify(ctx, c) {
  const jobs = await fetchBoard(ctx, c);
  if (!jobs.length) return null;
  if (c.ats === 'greenhouse') {
    const company = (await boardName(ctx, c.slug)) ?? jobs[0].companyName;
    return company && (!c.check || sameName(c.check, company)) ? company : null;
  }
  // Lever y Ashby no publican el nombre: se saca de la vacante al construir el número (identify).
  const company = c.check ?? c.slug.split(/[-_.]/).map((w) => w[0]?.toUpperCase() + w.slice(1)).join(' ');
  return !c.check || jobs.some((j) => j.text?.toLowerCase().includes(c.check.toLowerCase())) ? company : null;
}

export async function discover(ctx, { maxCalls = 15, maxUsd = 0 } = {}) {
  const treg = openTreg(ctx, { maxCalls, maxUsd });
  const known = new Set([...(ctx.seedBoards ?? readJson('data/boards.json')).map((b) => `${b.ats}:${b.slug}`), ...(await ctx.store.list('boards')).map((r) => r.id)].map((k) => k.toLowerCase()));
  let cursor = (await ctx.store.get('flags', 'discover'))?.cursor ?? 0, found = 0, added = 0, failed = 0;
  // Se guarda tras cada consulta: si la ejecución se corta, no se repite.
  const advance = () => ctx.store.put('flags', 'discover', { cursor: ++cursor });
  // Tres fallos seguidos: la búsqueda no está disponible y no tiene sentido gastar el resto.
  while (treg.usage.calls < maxCalls && failed < 3) {
    const q = query(cursor);
    const r = await treg.call('treg.google.serp.organic', { q });
    if (r.stopped || treg.usage.stopped) break;
    // Avanza también si falla: una consulta que siempre da error no puede bloquear las demás.
    await advance();
    if (r.pending) continue;
    if (!r.ok) { failed++; continue; }
    failed = 0;
    const ats = HOST_ATS[q.match(/^site:(\S+)/)[1]];
    const fresh = candidates(r.data?.output?.results, ats).filter((c) => !known.has(`${c.ats}:${c.slug}`.toLowerCase()));
    found += fresh.length;
    await pool(fresh, 6, async (c) => {
      const id = `${c.ats}:${c.slug}`;
      known.add(id.toLowerCase());
      let company = null;
      try { company = await verify(ctx, c); } catch { /* no existe o no responde: otra semana */ }
      if (company && await ctx.store.create('boards', id, { ats: c.ats, slug: c.slug, company, site: null, source: 'serp', addedAt: ctx.now().toISOString(), lastOkAt: ctx.now().toISOString(), fails: 0 })) added++;
    });
  }
  const { calls, usd, stopped } = treg.usage;
  ctx.log(`explorador: ${calls} llamadas a treg, ${usd.toFixed(4)} USD, ${found} tableros por comprobar, ${added} nuevos${stopped ? ` (${stopped})` : ''}`);
  return { calls, usd, found, added };
}
