// Agentes explorador, analista y editor: de los tableros públicos al número semanal de cada nicho.
import { isoWeek, niches as loadNiches, pool, readJson } from '../core/util.mjs';
import { AtsError, fetchBoard, fetchText } from './ats.mjs';
import { hasSecurityProof, identify, inFamily, isLeader, isTemp, matchTitle, needsProof, signs, tools, usLocation, vendorReason } from './match.mjs';
import { analyse, polish, score } from './analyst.mjs';
import { edit } from './editor.mjs';
export { discover } from './discover.mjs';

const DAY = 864e5;
const MEMORY = 8; // números anteriores cuyos enlaces no se repiten
const MAX_BACK = 21 * DAY; // si falló una semana se recupera, pero nada más viejo que esto
const FAILS_TO_DROP = 3;
const TOO_BIG = 400; // con tantas vacantes hay equipo propio y compras: no es un cliente para una agencia pequeña
const EVERGREEN = 180; // más días abierta suele ser una vacante permanente, no una búsqueda atascada
const SCAN = 'scan'; // un solo documento con el estado del barrido: evita una escritura por tablero

export async function loadBoards(ctx) {
  const allowed = new Set(readJson('config/sources.json').sources.filter((s) => s.use === 'list').map((s) => s.id));
  const all = new Map();
  for (const b of [...(ctx.seedBoards ?? readJson('data/boards.json')), ...(await ctx.store.list('boards')).map((r) => r.data)]) {
    const k = `${b.ats}:${b.slug}`;
    if (allowed.has(b.ats)) all.set(k, { ...all.get(k), ...b, site: b.site ?? all.get(k)?.site ?? null });
  }
  return all;
}

const roleKey = (slug, role) => `${slug}|${role.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()}`;

// Lo ya publicado de un nicho: enlaces y puestos, y hasta dónde llegó la última lectura.
async function memory(ctx, nicheId, week) {
  const past = (await ctx.store.list('issues', { prefix: `${nicheId}:` })).map((r) => r.data).filter((i) => i.week < week).slice(-MEMORY);
  const urls = new Set(), roles = new Set();
  for (const i of past) for (const s of i.items) { urls.add(s.url); roles.add(roleKey(`${s.ats}:${s.slug}`, s.role)); }
  const now = +ctx.now(), last = past.length ? Date.parse(past.at(-1).publishedAt) : Infinity;
  return { urls, roles, since: Math.max(now - MAX_BACK, Math.min(now - 7 * DAY, last)) };
}

async function scanBoard(ctx, board, plan) {
  const now = +ctx.now(), key = `${board.ats}:${board.slug}`;
  const jobs = await fetchBoard(ctx, board);
  if (jobs.length > TOO_BIG) return [];
  const rows = [], texts = new Map();
  const textOf = async (j) => { if (!texts.has(j.id)) texts.set(j.id, await fetchText(ctx, board, j)); return texts.get(j.id); };
  for (const { niche, mem } of plan) {
    const related = jobs.filter((j) => matchTitle(niche, j.title) && usLocation(j) !== null);
    const fresh = related.filter((j) => {
      const t = Date.parse(j.publishedAt);
      return t >= mem.since && t <= now + DAY && !mem.urls.has(j.url) && !mem.roles.has(roleKey(key, j.title));
    });
    if (!fresh.length) continue;
    const days = (j) => Math.max(0, Math.floor((now - Date.parse(j.publishedAt)) / DAY));
    let best = null;
    // Con cuatro candidatas basta para elegir la más fuerte sin pedir todos los textos.
    for (const j of fresh.sort((a, b) => isLeader(a.title) - isLeader(b.title) || Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 4)) {
      const text = await textOf(j);
      const location = usLocation(j, text);
      if (!location || (needsProof(niche, j.title) && !hasSecurityProof(text))) continue;
      const { company, site } = identify(board, j, text);
      // Se cuentan puestos distintos: el mismo título en seis ciudades es una sola búsqueda. Lo dudoso no se cuenta.
      const others = [...new Map(related.filter((o) => roleKey('', o.title) !== roleKey('', j.title) && !needsProof(niche, o.title)
        && usLocation(o) !== 'unknown').map((o) => [roleKey('', o.title), o])).values()];
      const facts = {
        company, role: j.title, location, remote: j.remote || /remote/i.test(location), openRoles: jobs.length, others: others.length, postedAt: j.publishedAt, ageDays: days(j),
        oldestDays: Math.max(0, ...others.filter((o) => o.publishedAt).map(days).filter((d) => d <= EVERGREEN)), temp: isTemp(j.title),
        only: !jobs.some((o) => o !== j && (inFamily(niche, o.title) || matchTitle(niche, o.title))), leaderOpen: others.some((o) => isLeader(o.title)), isLeader: isLeader(j.title),
        tools: tools(niche, text, company), signs: signs(niche.id, text), vendor: vendorReason(company, text),
      };
      const s = score(niche, facts).score;
      if (!best || s > best.s) best = { s, j, facts, site };
    }
    if (!best) continue;
    const { j, facts, site } = best, a = analyse(niche, facts);
    rows.push({ nicheId: niche.id, facts, signal: {
      company: facts.company, slug: board.slug, ats: board.ats, site, role: j.title, url: j.url, publishedAt: j.publishedAt, location: facts.location, remote: facts.remote,
      score: a.score, reasons: a.reasons, relatedOpenRoles: facts.others, openRoles: facts.openRoles, tools: facts.tools, why: a.why, angle: a.angle, lookFor: a.lookFor,
    } });
  }
  return rows;
}

export async function buildIssues(ctx, { week = isoWeek(ctx.now()), force = false } = {}) {
  const out = [], plan = [];
  for (const niche of loadNiches()) {
    const old = await ctx.store.get('issues', `${niche.id}:${week}`);
    if (old && !force) out.push({ niche: niche.id, week, published: old.items.length });
    else plan.push({ niche, mem: await memory(ctx, niche.id, week) });
  }
  if (!plan.length) return out;

  const state = (await ctx.store.get('flags', SCAN)) ?? { at: null, fails: {} };
  const suppressed = new Set((await ctx.store.list('suppressed')).map((r) => r.id.toLowerCase()));
  const gone = (b) => suppressed.has(`${b.ats}:${b.slug}`.toLowerCase()) || (b.site && suppressed.has(b.site.toLowerCase()));
  const boards = [...(await loadBoards(ctx)).values()].filter((b) => !gone(b) && (state.fails[`${b.ats}:${b.slug}`]?.n ?? 0) < FAILS_TO_DROP);

  const rows = [], missing = [], broken = [], ok = []; let bugs = 0;
  await pool(boards, 24, async (b) => {
    const k = `${b.ats}:${b.slug}`;
    try { rows.push(...(await scanBoard(ctx, b, plan))); ok.push(k); } catch (e) {
      if (!(e instanceof AtsError) && ++bugs <= 5) ctx.log(`explorador: ${k}: ${e.message}`);
      (e.status === 404 ? missing : broken).push(k);
    }
  });
  ctx.log(`explorador: ${ok.length} tableros leídos, ${missing.length} ya no existen, ${broken.length} con error`);
  // Mejor no publicar que publicar un número flaco. Si casi todo da 404, lo que ha cambiado es la API.
  // Un fallo nuestro solo salta en los tableros con señales, así que se tolera mucho menos.
  if (bugs > Math.max(2, boards.length * 0.01)) throw new Error(`barrido con ${bugs} fallos internos; no se publica`);
  if (!boards.length || broken.length > boards.length * 0.3 || missing.length > boards.length * 0.5) {
    throw new Error(`barrido incompleto: ${broken.length} errores y ${missing.length} 404 en ${boards.length} tableros; no se publica`);
  }

  if (!rows.length && boards.length >= 50) throw new Error('ninguna señal en todo el barrido; no se publica');

  // Un fallo por semana como mucho, para que repetir la ejecución no retire tableros antes de tiempo.
  const fails = { ...state.fails };
  for (const k of ok) delete fails[k];
  for (const k of missing) if (fails[k]?.week !== week) fails[k] = { n: (fails[k]?.n ?? 0) + 1, week };
  await ctx.store.put('flags', SCAN, { at: ctx.now().toISOString(), week, ok: ok.length, fails });

  for (const { niche } of plan) {
    const mine = rows.filter((r) => r.nicheId === niche.id && !gone(r.signal))
      .sort((a, b) => b.signal.score - a.signal.score || (a.signal.publishedAt < b.signal.publishedAt ? 1 : -1) || (a.signal.slug < b.signal.slug ? -1 : 1));
    // Un primer paso del editor deja el cupo a filas válidas; el segundo revisa lo que haya reescrito el modelo.
    const first = edit(mine), good = new Set(first.kept.map((s) => s.url));
    const top = mine.filter((r) => good.has(r.signal.url)).slice(0, niche.maxItems);
    await polish(ctx, niche, top);
    const last = edit(top);
    const dropped = { ...first.dropped };
    for (const [k, n] of Object.entries(last.dropped)) dropped[k] = (dropped[k] ?? 0) + n;
    const issue = {
      niche: niche.id, week, items: last.kept, publishedAt: ctx.now().toISOString(),
      stats: { boardsScanned: ok.length, matched: mine.length, published: last.kept.length, droppedByEditor: Object.values(dropped).reduce((a, b) => a + b, 0) },
    };
    const id = `${niche.id}:${week}`;
    let published = issue.items.length;
    if (force) await ctx.store.put('issues', id, issue);
    else if (!(await ctx.store.create('issues', id, issue))) published = (await ctx.store.get('issues', id)).items.length; // otra ejecución llegó antes
    ctx.log(`editor: ${niche.id} ${week}: ${mine.length} señales, ${published} publicadas, descartes ${JSON.stringify(dropped)}`);
    out.push({ niche: niche.id, week, published });
  }
  return out;
}

export async function latestIssue(ctx, nicheId) {
  return (await ctx.store.list('issues', { prefix: `${nicheId}:` })).at(-1)?.data ?? null;
}

// Media de las 4 últimas semanas de calendario hasta el último número. Una semana sin número cuenta como 0.
// Si el último es anterior a la semana pasada, no hay lista que vender: media 0.
export async function volume(ctx, nicheId) {
  const back = (n) => isoWeek(new Date(ctx.now().getTime() - n * 7 * 864e5));
  const byWeek = new Map((await ctx.store.list('issues', { prefix: `${nicheId}:` })).map((r) => [r.data.week, r.data.items.length]));
  const skip = byWeek.has(back(0)) ? 0 : 1;
  if (!byWeek.has(back(skip))) return { weeks: 0, avg: 0 };
  const first = [...byWeek.keys()].sort()[0];
  const last = [0, 1, 2, 3].map((n) => back(n + skip)).filter((w) => w >= first).map((w) => byWeek.get(w) ?? 0);
  return { weeks: last.length, avg: Math.round(last.reduce((a, b) => a + b, 0) / last.length) };
}
