import { get, all } from '../db.mjs';
import { classifyAnswer } from './match.mjs';
import { knownBusinesses } from './market.mjs';

export { knownBusinesses };

/** Intervalo de Wilson al 95 %. */
export function wilson(k, n, z = 1.959964) {
  if (!n) return { low: 0, high: 1 };
  const p = k / n, z2 = z * z, d = 1 + z2 / n;
  const mid = (p + z2 / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / d;
  return { low: k === 0 ? 0 : Math.max(0, mid - half), high: k === n ? 1 : Math.min(1, mid + half) };
}

/** `total` son las respuestas claras: las dudosas quedan fuera del porcentaje y se cuentan aparte en `unsure`. */
export function rateOf({ mentioned, total, unsure = 0 }) {
  return { mentioned, total, unsure, conclusive: isConclusive({ total, unsure }), rate: total ? mentioned / total : 0, ...wilson(mentioned, total) };
}

/** Con más de una quinta parte de respuestas dudosas, la cifra no dice nada seguro. */
export const isConclusive = ({ total, unsure = 0 }) => total > 0 && unsure <= 0.2 * (total + unsure);

export function studyProbes(ctx, studyId) {
  return all(ctx.db, "SELECT * FROM probes WHERE study_id=? AND status='ok' ORDER BY question_idx, engine, rep", studyId);
}

/** Clasifica cada respuesta válida del estudio contra todos los negocios conocidos. */
export function classifyStudy(ctx, studyId, extraIds = [], patch = null) {
  const study = get(ctx.db, 'SELECT * FROM studies WHERE id=?', studyId);
  if (!study) throw new Error(`No existe el estudio ${studyId}`);
  const businesses = knownBusinesses(ctx, study, extraIds).map((b) => (patch && b.id === patch.id ? { ...b, ...patch } : b));
  const probes = studyProbes(ctx, studyId);
  return { study, businesses, probes, results: probes.map((p) => classifyAnswer(p.answer, businesses, { home: study.city })) };
}

export function tally(probes, results, business) {
  const count = (pick) => {
    let mentioned = 0, unsure = 0, total = 0;
    probes.forEach((p, i) => {
      if (!pick(p)) return;
      const s = results[i].get(business).status;
      if (s === 'unsure') { unsure++; return; }
      total++;
      if (s === 'mentioned') mentioned++;
    });
    return rateOf({ mentioned, unsure, total });
  };
  const engines = [...new Set(probes.map((p) => p.engine))].sort();
  const questions = [...new Map(probes.map((p) => [p.question_idx, p.question]))];
  return {
    ...count(() => true),
    byEngine: engines.map((engine) => ({ engine, ...count((p) => p.engine === engine) })),
    byQuestion: questions.map(([idx, question]) => ({ idx, question, ...count((p) => p.question_idx === idx) })),
  };
}

/** `total` excluye las respuestas donde no se puede afirmar ni negar la aparición, que van en `unsure`. */
export function analyzeStudy(ctx, studyId, { extraIds } = {}) {
  const { businesses, probes, results } = classifyStudy(ctx, studyId, extraIds);
  return {
    answers: probes.length,
    engines: [...new Set(probes.map((p) => p.engine))].sort(),
    businesses: businesses.map((business) => ({ business, ...tally(probes, results, business) }))
      .sort((a, b) => b.rate - a.rate || b.mentioned - a.mentioned || (b.business.reviews || 0) - (a.business.reviews || 0) || a.business.id - b.business.id),
  };
}
