// Cifras que puede llevar un mensaje. Se calculan siempre desde el estudio guardado; las usan qualify, compose y guard.
import { get, all } from '../db.mjs';
import { dep } from './deps.mjs';
import { plural, wilson, suppressedRow } from './util.mjs';

export const ENGINE_NAMES = { chatgpt: 'ChatGPT', gemini: 'Gemini', perplexity: 'Perplexity', claude: 'Claude' };
const MIN_ANSWERS = 10;

/** Nombre corto para el texto: sin la coletilla de palabras clave que muchos añaden en Google. */
export function displayName(name) {
  const full = String(name || '').replace(/\s+/g, ' ').trim();
  const short = full.split(/\s+[|–—-]\s+|\s*\|\s*|:\s+/)[0].trim();
  return short.length >= 4 ? short : full;
}
/** Un nombre que viene de Google es dato ajeno: si trae algo raro no se escribe. */
export const safeName = (n) => n.length >= 3 && n.length <= 70 && /^[\p{L}\p{N} &'’.,()\/+-]+$/u.test(n) && !/https?:|www\.|\/\/|\.[a-z]{2,}\b/i.test(n);

function engineRow(b, engine) {
  const list = Array.isArray(b.byEngine) ? b.byEngine : Object.entries(b.byEngine || {}).map(([k, v]) => ({ engine: k, ...v }));
  const e = list.find((x) => x.engine === engine);
  return e && Number.isInteger(e.mentioned) && Number.isInteger(e.total) ? { mentioned: e.mentioned, total: e.total, unsure: e.unsure || 0 } : null;
}

/** Tabla del estudio en un solo buscador, con los totales contrastados contra la tabla probes. */
export async function studyTable(ctx, studyId) {
  const study = get(ctx.db, 'SELECT * FROM studies WHERE id=?', studyId);
  // 'partial' con completed_at pasó el mínimo de respuestas de study.mjs.
  if (!study?.completed_at || !['complete', 'partial'].includes(study.status)) return null;
  const analysis = await (await dep(ctx, 'analyzeStudy'))(ctx, studyId);
  const counts = all(ctx.db, "SELECT engine, COUNT(*) AS answers, COUNT(DISTINCT question_idx) AS questions FROM probes WHERE study_id=? AND status='ok' GROUP BY engine", studyId);
  const head = counts.find((c) => c.engine === 'chatgpt') || counts[0];
  if (!head || !ENGINE_NAMES[head.engine]) return null;
  const rows = [];
  for (const b of analysis.businesses) {
    const e = engineRow(b, head.engine);
    const biz = b.business?.id && get(ctx.db, 'SELECT * FROM businesses WHERE id=?', b.business.id);
    if (!e || !biz || e.total + e.unsure !== head.answers || !e.total || e.mentioned > e.total) continue;
    rows.push({ business: biz, ...e, rate: e.mentioned / e.total, ...wilson(e.mentioned, e.total), overall: { mentioned: b.mentioned, total: b.total, rate: b.rate } });
  }
  return { study, engine: head.engine, answers: head.answers, questions: head.questions, rows };
}

const phoneKey = (b) => String(b.phone || '').replace(/\D/g, '').slice(-10);
const streetKey = (b) => String(b.address || '').toLowerCase().split(',')[0].replace(/(\b(suite|ste|unit)\b|#).*$/, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** Un dentista con ficha propia en la misma clínica no es su rival: comparte web, teléfono o calle y número. */
const samePlace = (a, b) => (a.domain && a.domain === b.domain) || [phoneKey, streetKey].some((k) => k(a) && k(a) === k(b));

/** ¿Hay un rival con menos reseñas y presencia claramente mayor? Devuelve el más claro o null. */
export function findRival(ctx, table, me) {
  // Con una sola respuesta dudosa sobre este negocio no se le puede decir cuántas veces salió.
  if (!me || me.unsure || table.answers < MIN_ANSWERS) return null;
  const options = table.rows.filter((r) => r.business.id !== me.business.id && !r.unsure
    && r.business.reviews > 0 && r.business.reviews < me.business.reviews
    // Intervalos que no se tocan o, si se tocan, una diferencia muy grande.
    && r.rate - me.rate >= (r.low > me.high ? 0.2 : 0.3) && r.overall.rate > me.overall.rate
    && displayName(r.business.name).toLowerCase() !== displayName(me.business.name).toLowerCase()
    && !samePlace(r.business, me.business)
    && safeName(displayName(r.business.name)) && !suppressedRow(ctx, { businessId: r.business.id }));
  return options.map((r) => ({ ...r, clear: r.low > me.high, gap: r.rate - me.rate }))
    .sort((a, b) => b.clear - a.clear || b.gap - a.gap || a.business.reviews - b.business.reviews)[0] || null;
}

export async function clinicFacts(ctx, studyId, businessId, rivalId = null) {
  const table = await studyTable(ctx, studyId);
  const me = table?.rows.find((r) => r.business.id === businessId);
  if (!me || !safeName(displayName(me.business.name))) return null;
  const rival = findRival(ctx, rivalId ? { ...table, rows: table.rows.filter((r) => r.business.id === rivalId || r === me) } : table, me);
  return rival ? { kind: 'clinic', table, me, rival } : null;
}

export async function agencyFacts(ctx, studyId) {
  const table = await studyTable(ctx, studyId);
  if (!table || table.answers < MIN_ANSWERS) return null;
  const min = ctx.config.market.minReviews;
  const tracked = table.rows.filter((r) => r.business.reviews >= min);
  const low = tracked.filter((r) => (r.mentioned + r.unsure) / r.total < 0.1);
  return tracked.length >= 5 && low.length >= 3 ? { kind: 'agency', table, min, tracked: tracked.length, low: low.length } : null;
}

export const factsFor = (ctx, prospect, signal) => (prospect.channel === 'agency'
  ? agencyFacts(ctx, signal.studyId) : clinicFacts(ctx, signal.studyId, prospect.business_id, signal.rivalId));

/** Las únicas frases con cifras permitidas. El revisor las vuelve a generar y exige que estén literales. */
export function factLines(f) {
  const { study, engine, answers, questions } = f.table;
  const asked = `We asked ${ENGINE_NAMES[engine]} for ${study.vertical} in ${study.city}, ${study.state} ${plural(answers, 'time')}, across ${plural(questions, 'question')}.`;
  const date = new Date(study.completed_at).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'long', day: 'numeric', year: 'numeric' });
  const measured = `We measured this on ${date}, and AI answers change from run to run.`;
  if (f.kind === 'agency') return { main: `${asked} Of the ${plural(f.tracked, 'clinic')} we track there with ${f.min}+ Google reviews, ${f.low} came up in under 10% of the answers.`, measured };
  const [a, b] = [displayName(f.me.business.name), displayName(f.rival.business.name)];
  const nf = (n) => n.toLocaleString('en-US');
  return {
    main: `${asked} ${a} came up ${plural(f.me.mentioned, 'time')}. ${b} came up ${plural(f.rival.mentioned, 'time')}, with fewer Google reviews (${nf(f.rival.business.reviews)} vs. ${nf(f.me.business.reviews)}).`,
    measured,
  };
}
