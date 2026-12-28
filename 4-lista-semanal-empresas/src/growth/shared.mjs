import { niche as findNiche, esc, isoWeek } from '../core/util.mjs';

// Las pruebas ponen ctx.pipeline / ctx.commerce / ctx.sendEmail; en producción se cargan los módulos reales.
export const pipeline = async (ctx) => ctx.pipeline ?? import('../pipeline/index.mjs');
export const commerce = async (ctx) => ctx.commerce ?? import('../commerce/index.mjs');
export const mailer = async (ctx) => ctx.sendEmail ?? (await import('../commerce/email.mjs')).sendEmail;

export const DAY = 864e5;
export const brand = (ctx) => ctx.env.BRAND || 'Opening Signals';
export function siteUrl(ctx) {
  if (!ctx.env.SITE_URL) throw new Error('Falta SITE_URL');
  return ctx.env.SITE_URL.replace(/\/+$/, '');
}
export const day = (d) => d.toISOString().slice(0, 10);

// Lista cerrada: el origen viene de la URL y no puede crear documentos sin límite.
const SOURCES = ['google', 'linkedin', 'x', 'email', 'direct', 'other'];
export const cleanSource = (s) => { const v = String(s ?? '').toLowerCase(); return !v ? 'direct' : SOURCES.includes(v) ? v : 'other'; };

// Contadores agregados por día, nicho y origen. Sin cookies, IP ni identificador de visitante.
// Leer y escribir no es atómico: con mucho tráfico simultáneo cuenta de menos, nunca de más.
export async function count(ctx, kind, nicheId, source) {
  const id = `count:${kind}:${nicheId}:${day(ctx.now())}:${cleanSource(source)}`;
  const cur = await ctx.store.get('flags', id);
  await ctx.store.put('flags', id, { n: (cur?.n ?? 0) + 1 });
}

// Límite por ventana de tiempo. Cada intento es un documento propio, así dos a la vez no se pisan.
export async function allow(ctx, name, max, windowMs, unique) {
  const slot = Math.floor(ctx.now().getTime() / windowMs);
  const prefix = `rl:${name}:${slot}:`;
  if ((await ctx.store.list('flags', { prefix })).length >= max) return false;
  await ctx.store.put('flags', prefix + unique, { at: ctx.now().toISOString() });
  return true;
}

export function hostOf(v) {
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    const h = u.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
    return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(h) ? h : null;
  } catch { return null; }
}

// Quita del número las empresas que pidieron salir después de publicarse.
export async function withoutSuppressed(ctx, issue) {
  if (!issue) return null;
  const gone = new Set((await ctx.store.list('suppressed')).map((r) => r.id.toLowerCase()));
  if (!gone.size) return issue;
  const hidden = (s) => {
    if (gone.has(`${s.ats}:${s.slug}`.toLowerCase())) return true;
    const parts = hostOf(s.site)?.split('.') ?? [];
    return parts.some((_, i) => gone.has(parts.slice(i).join('.')));
  };
  return { ...issue, items: issue.items.filter((s) => !hidden(s)) };
}
export async function currentIssue(ctx, nicheId) {
  const issue = await withoutSuppressed(ctx, await (await pipeline(ctx)).latestIssue(ctx, nicheId));
  return issue?.items?.length ? issue : null;
}

export const keyOf = (s) => `${s.ats}:${s.slug}`;
// Reparte las muestras por toda la lista: enseñar solo las mejores filas engañaría sobre el resto.
export function spread(items, n) {
  if (items.length <= n) return [...items];
  return Array.from({ length: n }, (_, i) => items[Math.floor((i * items.length) / n)]);
}
export const publicRows = (issue) => spread(issue.items, 3);

export function aggregate(issue) {
  const items = issue.items, tools = new Map();
  for (const s of items) for (const t of new Set(s.tools ?? [])) tools.set(t, (tools.get(t) ?? 0) + 1);
  return {
    companies: new Set(items.map(keyOf)).size,
    tools: [...tools].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 6).map(([name, n]) => ({ name, n })),
    remote: items.filter((s) => s.remote === true).length,
    several: items.filter((s) => s.relatedOpenRoles >= 1).length, // relatedOpenRoles no cuenta el puesto de la fila
    rows: items.length,
    boards: issue.stats?.boardsScanned ?? null,
  };
}

// Lunes de una semana ISO, para escribir "week of Dec 28, 2026".
export function weekStart(week) {
  const [y, w] = week.split('-W').map(Number);
  const jan4 = new Date(Date.UTC(y, 0, 4));
  return new Date(jan4.getTime() + ((w - 1) * 7 - ((jan4.getUTCDay() || 7) - 1)) * DAY);
}
export const weekLabel = (week) => longDate(weekStart(week));
export const longDate = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const safeHref = (u) => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; } };
export const round = (n) => (Number.isInteger(n) ? n : Math.round(n * 10) / 10);

export { findNiche, esc, isoWeek };
