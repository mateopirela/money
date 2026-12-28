// Datos de las páginas públicas por ciudad. Solo nombra a quien la IA nombra; de los ausentes no se dice nada.
import { all } from '../db.mjs';
import { dep } from './deps.mjs';
import { ENGINE_NAMES, displayName } from './facts.mjs';
import { slugify, stateCode, suppressedRow } from './util.mjs';

const MIN_ANSWERS = 20, MIN_SHARE = 0.1, MIN_MENTIONS = 3, MIN_LISTED = 3, MAX_LISTED = 15;

export const citySlug = ({ vertical, city, state }) => slugify(`${vertical} ${city} ${stateCode(state) || state}`);

/** El último estudio de ciudad terminado de cada mercado. */
function latestStudies(ctx) {
  const seen = new Map();
  for (const s of all(ctx.db, "SELECT * FROM studies WHERE kind='city' AND status IN ('complete','partial') AND completed_at IS NOT NULL ORDER BY completed_at DESC, id DESC")) if (!seen.has(citySlug(s))) seen.set(citySlug(s), s);
  return seen;
}

async function build(ctx, slug, study) {
  const analysis = await (await dep(ctx, 'analyzeStudy'))(ctx, study.id);
  const probes = all(ctx.db, "SELECT engine, question_idx, question FROM probes WHERE study_id=? AND status='ok' ORDER BY question_idx", study.id);
  if (probes.length < MIN_ANSWERS) return null;
  const engines = [...new Set(probes.map((p) => p.engine))].sort().map((id) => ({ id, name: ENGINE_NAMES[id] || id, answers: probes.filter((p) => p.engine === id).length }));
  const businesses = analysis.businesses
    .filter((b) => b.business?.id && b.business.place_id && b.mentioned >= MIN_MENTIONS && b.total >= MIN_ANSWERS && b.rate >= MIN_SHARE)
    .filter((b) => !suppressedRow(ctx, { businessId: b.business.id, domain: b.business.domain }))
    .sort((a, b) => b.rate - a.rate || a.business.name.localeCompare(b.business.name)).slice(0, MAX_LISTED)
    .map((b) => ({ id: b.business.id, name: displayName(b.business.name), website: b.business.website || null, rating: b.business.rating ?? null, reviews: b.business.reviews ?? null, mentioned: b.mentioned, total: b.total, percent: Math.round(b.rate * 100), low: b.low, high: b.high }));
  if (businesses.length < MIN_LISTED) return null;
  const questions = [...new Map(probes.map((p) => [p.question_idx, p.question])).values()];
  const names = engines.map((e) => e.name).join(' and ');
  return {
    slug, vertical: study.vertical, city: study.city, state: study.state, measuredAt: study.completed_at, answers: probes.length, engines, questions, businesses,
    method: `We asked ${names} ${questions.length} questions a customer might ask about ${study.vertical} in ${study.city}, ${study.state}, several times each, and collected ${probes.length} answers. Each percentage is the share of those answers that named the business, leaving out any answer where we could not tell. The questions never mention a business by name.`,
    limits: `Listed: businesses named in at least ${MIN_SHARE * 100}% of the answers. AI answers change from run to run and by person, so small differences mean little. This is not a rating of quality of care or service, and businesses cannot pay to be listed.`,
  };
}

/** Datos de /cities/:slug, o null si no hay estudio suficiente. */
export async function cityRanking(ctx, slug) {
  const study = latestStudies(ctx).get(String(slug));
  return study ? build(ctx, slug, study) : null;
}

export async function listCities(ctx) {
  const out = [];
  for (const [slug, study] of latestStudies(ctx)) {
    const page = await build(ctx, slug, study);
    if (page) out.push({ slug, vertical: page.vertical, city: page.city, state: page.state, measuredAt: page.measuredAt, answers: page.answers, businesses: page.businesses.length });
  }
  return out.sort((a, b) => a.city.localeCompare(b.city));
}
