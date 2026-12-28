import { insert, get, all, newToken, logEvent } from '../db.mjs';
import { classifyStudy, tally } from './analyze.mjs';
import { comparables } from './market.mjs';
import { unlistedNames } from './names.mjs';
import { readAnswer, sameBrand, tidy } from './match.mjs';
import { studyCoverage, ENGINES, MIN_SUCCESS } from './study.mjs';
import { auditSite } from './audit.mjs';
import { renderHtml } from './render.mjs';

const MARK = { mentioned: 'm', unsure: 'u', absent: 'a' };
const pickRate = (r) => ({ mentioned: r.mentioned, unsure: r.unsure, total: r.total, conclusive: r.conclusive, rate: r.rate, low: r.low, high: r.high });

/** Trozo de la respuesta alrededor de la mención: la línea y, si es solo un nombre, lo que sigue. */
function excerpt(answer, quote) {
  const lines = readAnswer(answer).lines.map(tidy).filter((l) => l && !/^[-\s·:]+$/.test(l));
  let i = lines.indexOf(quote);
  if (i < 0) return quote.length <= 280 ? quote : `${quote.slice(0, 279).trimEnd()}…`;
  let out = lines[i].replace(/^\d+[.)]\s*/, '');
  const wasShort = out.length < 90;
  while (wasShort && out.length < 170 && lines[i + 1] && !/^\d+[.)]\s/.test(lines[i + 1])) out += `${/[.:!?]$/.test(out) ? ' ' : '. '}${lines[++i]}`;
  if (out.length <= 280) return out;
  const cut = out.slice(0, 279);
  return `${cut.slice(0, Math.max(200, cut.lastIndexOf(' '))).trimEnd()}…`;
}

function compare(now, prev, comparable) {
  if (!comparable) return 'not_comparable';
  if (now.conclusive === false || prev.conclusive === false) return 'inconclusive';
  if (now.low > prev.high) return 'up';
  if (now.high < prev.low) return 'down';
  return 'no_clear_change';
}

// Qué hay que haber podido leer para dar por resuelto un hallazgo que ya no sale.
const NEEDS = { no_website: () => true, noindex: (f) => f.checked?.site, no_local_schema: (f) => f.checked?.site, no_service_page: (f) => f.checked?.links >= 4 };
const couldCheck = (id, facts) => Boolean(id.startsWith('robots_') ? facts.checked?.robots : NEEDS[id] ? NEEDS[id](facts) : ['phone_mismatch', 'address_mismatch', 'address_missing', 'name_mismatch', 'no_faq'].includes(id) && facts.checked?.site && facts.checked?.text);

/** `website`: la que escribió quien lo pidió, si la ficha de Google no trae ninguna. No se guarda en la ficha.
 * kind: 'sample' | 'full' | 'monthly'. Repetir la llamada devuelve el mismo informe. */
export async function buildReport(ctx, { businessId, studyId, kind, customerId = null, website = null }) {
  if (!['sample', 'full', 'monthly'].includes(kind)) throw new TypeError(`Tipo de informe desconocido: ${kind}`);
  const find = () => get(ctx.db, 'SELECT * FROM reports WHERE business_id=? AND study_id=? AND kind=? AND customer_id IS ? ORDER BY id LIMIT 1', businessId, studyId, kind, customerId);
  const done = find();
  if (done) return done;
  const cover = studyCoverage(ctx, studyId);
  if (!cover.reportable) {
    throw Object.assign(new Error(`Respuestas insuficientes: ${cover.ok} de ${cover.asked} (mínimo ${MIN_SUCCESS * 100} %)`), { code: 'not_enough_answers' });
  }
  const typed = website && !get(ctx.db, 'SELECT website FROM businesses WHERE id=?', businessId)?.website ? { id: businessId, website } : null;
  const { study, businesses, probes, results } = classifyStudy(ctx, studyId, [businessId], typed);
  const business = businesses.find((b) => b.id === businessId);
  if (!business) throw new Error(`No existe el negocio ${businessId}`);

  const mine = tally(probes, results, business);
  const engines = mine.byEngine.map((e) => e.engine);
  const params = JSON.parse(study.params_json);
  const reps = params.reps || Math.max(...probes.map((p) => p.rep)) + 1;
  const cells = (idx) => engines.map((engine) => {
    const marks = Array(reps).fill('-');
    probes.forEach((p, i) => { if (p.question_idx === idx && p.engine === engine && p.rep < reps) marks[p.rep] = MARK[results[i].get(business).status]; });
    return { engine, marks: marks.join('') };
  });

  const others = [];
  for (const b of businesses.filter((x) => x !== business && !sameBrand(x, business)).sort((a, b2) => (b2.reviews || 0) - (a.reviews || 0))) {
    if (others.some((o) => sameBrand(o.b, b))) continue;
    const t = tally(probes, results, b);
    if (t.mentioned) others.push({ b, t });
  }
  others.sort((x, y) => y.t.rate - x.t.rate || y.t.mentioned - x.t.mentioned || (y.b.reviews || 0) - (x.b.reviews || 0));
  const rivals = others.slice(0, kind === 'sample' ? 5 : 10).map(({ b, t }) => ({ name: b.name, rating: b.rating ?? null, reviews: b.reviews ?? null, ...pickRate(t) }));

  const quotes = [];
  const quote = (b, about, max) => {
    const seen = new Set();
    for (let i = 0; i < probes.length && seen.size < max; i++) {
      const r = results[i].get(b), p = probes[i];
      if (r.status !== 'mentioned' || seen.has(p.question_idx)) continue;
      if (about === 'rival' && results[i].get(business).status !== 'absent') continue;
      const text = excerpt(p.answer, r.quote);
      if (text.length < 30 && about === 'rival') continue;
      seen.add(p.question_idx);
      quotes.push({ about, name: b.name, engine: p.engine, question: p.question, text });
    }
  };
  quote(business, 'you', 3);
  for (const o of others.slice(0, 3)) quote(o.b, 'rival', 1);

  // El negocio puede estar guardado por otro servicio: la revisión habla del que se midió.
  const subject = { ...business, vertical: study.vertical };
  let audit;
  try {
    audit = await auditSite(ctx, subject, { customer: study.customer, studyId, useExtract: kind !== 'sample' });
  } catch (err) {
    ctx.log(`Auditoría fallida en el negocio ${businessId}: ${err.code || err.name}`);
    audit = { findings: [], facts: { name: business.name, website: business.website, phone: business.phone, address: business.address, city: business.city, state: business.state, vertical: study.vertical, notes: ['We could not check your website this time.'], cited: [], services: [], statements: {}, pages: [] } };
  }

  const measuredAt = study.completed_at || probes.reduce((m, p) => (p.created_at > m ? p.created_at : m), '');
  const questions = mine.byQuestion.map((q) => q.question);
  const data = {
    version: 1,
    business: { name: business.name, city: business.city, state: business.state, website: business.website, rating: business.rating, reviews: business.reviews },
    market: { city: study.city, state: study.state }, vertical: study.vertical, measuredAt, engines, questions, reps,
    answers: probes.length, asked: cover.asked, presence: pickRate(mine),
    byEngine: mine.byEngine.map((e) => ({ engine: e.engine, ...pickRate(e) })),
    byQuestion: mine.byQuestion.map((q) => ({ idx: q.idx, question: q.question, ...pickRate(q), cells: cells(q.idx) })),
    rivals, rivalsSeen: others.length, compared: comparables(ctx, study, business).length, unlisted: unlistedNames(probes, businesses, study), quotes, audit,
  };
  if (kind === 'monthly') {
    const prev = get(ctx.db, "SELECT * FROM reports WHERE business_id=? AND study_id<>? AND kind IN ('full','monthly') AND customer_id IS ? ORDER BY id DESC LIMIT 1", businessId, studyId, customerId);
    if (prev) {
      const p = JSON.parse(prev.data_json);
      const same = JSON.stringify([p.engines, p.questions]) === JSON.stringify([engines, questions]);
      data.previous = {
        measuredAt: p.measuredAt, presence: p.presence, change: compare(data.presence, p.presence, same),
        byEngine: (p.byEngine || []).map((e) => ({ ...e, change: compare(data.byEngine.find((x) => x.engine === e.engine) || e, e, same) })),
        rivals: (p.rivals || []).map((r) => ({ name: r.name, mentioned: r.mentioned, total: r.total, rate: r.rate })),
      };
      const before = new Set((p.audit?.findings || []).map((f) => f.id)), now = new Set(audit.findings.map((f) => f.id));
      if (p.vertical === study.vertical) {
        for (const f of audit.findings) f.status = before.has(f.id) ? 'pending' : 'new';
        data.previous.resolved = (p.audit?.findings || []).filter((f) => !now.has(f.id) && couldCheck(f.id, audit.facts)).map((f) => f.title);
      }
      if (customerId) data.previous.fixes = all(ctx.db, "SELECT title, applied_at FROM fixes WHERE customer_id=? AND status='applied' AND applied_at>=? ORDER BY id", customerId, p.measuredAt || '');
    }
  }
  // Mientras se leía la web pudo terminar otra llamada igual.
  const other = find();
  if (other) return other;
  const id = insert(ctx.db, 'reports', { token: newToken(), kind, business_id: businessId, study_id: studyId, customer_id: customerId, data_json: JSON.stringify(data), created_at: ctx.now().toISOString() });
  logEvent(ctx, 'report.built', `report:${id}`, { kind, studyId, answers: data.answers });
  return get(ctx.db, 'SELECT * FROM reports WHERE id=?', id);
}

export function renderReport(ctx, report, { brand } = {}) {
  return renderHtml({
    data: JSON.parse(report.data_json), kind: report.kind, token: report.token, brand, ownName: ctx.config.brand.name,
    support: ctx.config.brand.supportEmail, baseUrl: ctx.config.baseUrl, engineLabel: (e) => ENGINES[e]?.label || e,
    fixes: report.kind === 'sample' ? [] : all(ctx.db, 'SELECT kind, title, content_json FROM fixes WHERE report_id=? ORDER BY id', report.id),
  });
}
