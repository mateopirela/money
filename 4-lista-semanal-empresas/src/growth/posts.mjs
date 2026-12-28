// Publicador: página propia de LinkedIn y cuenta propia de X. Solo datos agregados, nunca nombres de empresas.
import { createHmac, randomBytes } from 'node:crypto';
import { niches, sha } from '../core/util.mjs';
import { aggregate, currentIssue, plural, siteUrl, withoutSuppressed } from './shared.mjs';
import { copyFor } from './copy.mjs';
import { stopped } from './measure.mjs';

const prevWeek = async (ctx, id, week) => {
  const rows = (await ctx.store.list('issues', { prefix: `${id}:` })).map((r) => r.data).filter((i) => i.week < week);
  return rows.length ? withoutSuppressed(ctx, rows.at(-1)) : null;
};
const pct = (a, b) => Math.round((a / b) * 100);

// Cada hecho trae su fuerza (0 a 1) y su propia redacción: la semana decide qué se cuenta y con qué forma.
function facts(n, issue, prev) {
  const a = aggregate(issue), { noun } = copyFor(n), out = [], [t1, t2] = a.tools;
  const before = prev && aggregate(prev).companies;
  if (before >= 10 && a.companies >= 10) {
    const d = pct(a.companies - before, before);
    if (Math.abs(d) >= 10) out.push({ weight: Math.min(1, Math.abs(d) / 60), lead: `${noun} openings: ${before} companies in our previous list, ${a.companies} in this one (${d > 0 ? '+' : ''}${d}%).`, more: 'The count also moves with the number of job boards we read, so treat small changes as noise.' });
  }
  if (t1 && t1.n >= 3) out.push({ weight: t1.n / a.rows, lead: `${t1.n} of the ${a.rows} ${noun} postings on this week's list ask for ${t1.name}.`, more: t2 && t2.n > 1 ? `Next was ${t2.name}, with ${t2.n}.` : 'No other tool on our list came up more than once.' });
  if (a.several >= 3) out.push({ weight: a.several / a.rows + 0.1, lead: `${a.several} of the ${a.rows} companies on our ${noun} hiring list have more than one related role open right now.`, more: 'One opening can be a replacement. Several at once look more like a team being built.' });
  if (a.remote >= 3) out.push({ weight: Math.abs(a.remote / a.rows - 0.5) + 0.1, lead: `${pct(a.remote, a.rows)}% of this week's ${noun} roles are remote (${a.remote} of ${a.rows}).`, more: 'The rest name an office or a city.' });
  out.push({ weight: 0.05, lead: `${plural(a.companies, 'company', 'companies')} made our ${noun} hiring list this week.`, more: `All from job boards the companies run themselves.` });
  return out.map((f) => ({ ...f, n, a }));
}

export async function weeklyPost(ctx, week) {
  const all = [];
  for (const n of niches()) {
    if (await stopped(ctx, n.id)) continue;
    const issue = await currentIssue(ctx, n.id);
    if (issue?.week === week) all.push(...facts(n, issue, await prevWeek(ctx, n.id, week)));
  }
  if (!all.length) return null;
  // No repetir nicho dos semanas seguidas si hay otro que contar.
  const last = (await ctx.store.get('flags', 'post:last'));
  const fresh = last && last.week !== week ? all.filter((f) => f.n.id !== last.niche) : all;
  const best = (fresh.length ? fresh : all).sort((x, y) => y.weight - x.weight || (x.n.id < y.n.id ? -1 : 1))[0];
  const url = (s) => `${siteUrl(ctx)}/n/${best.n.id}?utm_source=${s}&utm_medium=social`;
  const how = best.a.boards ? `Read from ${best.a.boards.toLocaleString('en-US')} public company job boards.` : 'Read from public company job boards.';
  const order = parseInt(sha(week).slice(0, 2), 16) % 3;
  const linkedin = [
    [best.lead, best.more, `${how} Three sample companies and the full breakdown: ${url('linkedin')}`],
    [best.lead, `${best.more} ${how}`, `The breakdown for ${best.n.buyer}: ${url('linkedin')}`],
    [`For ${best.n.buyer}:`, `${best.lead} ${best.more}`, `${how} ${url('linkedin')}`],
  ][order].join('\n\n');
  return { niche: best.n.id, linkedin, x: fitX([best.lead, best.more, how], url('x')) };
}

// X cuenta cualquier enlace como 23 caracteres; el resto se queda en 280.
export function fitX(parts, url) {
  let text = parts[0];
  for (const p of parts.slice(1)) if (text.length + p.length + 1 <= 280 - 25) text += ` ${p}`;
  if (text.length > 255) text = `${text.slice(0, 254).replace(/\s+\S*$/, '')}…`;
  return `${text}\n\n${url}`;
}

// LinkedIn usa "little text": estos caracteres se escapan o el texto se corta.
export const escapeLittle = (s) => s.replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`);

// OAuth 1.0a: las claves no caducan. El token OAuth 2.0 de X dura unas dos horas y no sirve para un cron.
function oauth1(env, method, url, nowMs) {
  const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const p = { oauth_consumer_key: env.X_API_KEY, oauth_nonce: randomBytes(16).toString('hex'), oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: String(Math.floor(nowMs / 1000)), oauth_token: env.X_ACCESS_TOKEN, oauth_version: '1.0' };
  const base = [method, enc(url), enc(Object.keys(p).sort().map((k) => `${enc(k)}=${enc(p[k])}`).join('&'))].join('&');
  p.oauth_signature = createHmac('sha1', `${enc(env.X_API_SECRET)}&${enc(env.X_ACCESS_SECRET)}`).update(base).digest('base64');
  return `OAuth ${Object.keys(p).sort().map((k) => `${enc(k)}="${enc(p[k])}"`).join(', ')}`;
}
const X_URL = 'https://api.x.com/2/tweets';

const CHANNELS = {
  linkedin: {
    ready: (e) => Boolean(e.LINKEDIN_TOKEN && e.LINKEDIN_ORG),
    request: (ctx, text) => ['https://api.linkedin.com/rest/posts', {
      headers: { authorization: `Bearer ${ctx.env.LINKEDIN_TOKEN}`, 'linkedin-version': ctx.env.LINKEDIN_VERSION || '202611', 'x-restli-protocol-version': '2.0.0' },
      body: { author: `urn:li:organization:${String(ctx.env.LINKEDIN_ORG).replace(/^urn:li:organization:/, '')}`, commentary: escapeLittle(text), visibility: 'PUBLIC', distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false },
    }],
  },
  x: {
    ready: (e) => Boolean(e.X_TOKEN || (e.X_API_KEY && e.X_API_SECRET && e.X_ACCESS_TOKEN && e.X_ACCESS_SECRET)),
    request: (ctx, text) => [X_URL, { headers: { authorization: ctx.env.X_ACCESS_SECRET ? oauth1(ctx.env, 'POST', X_URL, ctx.now().getTime()) : `Bearer ${ctx.env.X_TOKEN}` }, body: { text } }],
  },
};

export async function postWeekly(ctx, { week }) {
  const out = [];
  let post;
  for (const [channel, c] of Object.entries(CHANNELS)) {
    if (!c.ready(ctx.env)) { out.push({ channel, ok: false, skipped: 'credentials' }); continue; }
    post ??= await weeklyPost(ctx, week);
    if (!post) { out.push({ channel, ok: false, skipped: 'no-data' }); continue; }
    const key = `post:${channel}:${week}`;
    if (!await ctx.store.create('sent', key, { at: ctx.now().toISOString() })) { out.push({ channel, ok: true, skipped: 'already' }); continue; }
    const [url, { headers, body }] = c.request(ctx, post[channel]);
    let r;
    try { r = await ctx.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }); }
    // Sin respuesta no se sabe si se publicó: se deja la marca para no publicar dos veces.
    catch (e) { ctx.log(`${channel}: sin respuesta (${e.name})`); out.push({ channel, ok: false, skipped: false, error: 'no-response' }); continue; }
    if (r.ok) { await ctx.store.put('flags', 'post:last', { week, niche: post.niche }); out.push({ channel, ok: true, skipped: false }); continue; }
    if (r.status < 500) await ctx.store.del('sent', key);
    ctx.log(`${channel}: HTTP ${r.status}`);
    out.push({ channel, ok: false, skipped: false, error: `http-${r.status}` });
  }
  return out;
}
