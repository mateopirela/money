// Piezas de otros módulos, cargadas al usarse. ctx.deps permite sustituirlas en pruebas (misma idea que src/acquire/deps.mjs).
const FROM = {
  createStudy: '../measure/study.mjs', runStudy: '../measure/study.mjs', auditSite: '../measure/audit.mjs', analyzeStudy: '../measure/analyze.mjs',
  ensureListings: '../measure/market.mjs', buildReport: '../measure/report.mjs', renderReport: '../measure/report.mjs', proposeFixes: '../measure/fixes.mjs',
  saveConnection: '../measure/fixes.mjs', applyFix: '../measure/fixes.mjs', cityRanking: '../acquire/ranking.mjs', listCities: '../acquire/ranking.mjs',
  sendCustomerMail: '../mail/templates.mjs', suppress: '../mail/suppress.mjs', isSuppressed: '../mail/suppress.mjs',
  verifyUnsubscribeToken: '../mail/suppress.mjs',
};

export async function dep(ctx, name) {
  if (ctx.deps?.[name]) return ctx.deps[name];
  const fn = (await import(FROM[name]))[name];
  if (typeof fn !== 'function') throw new Error(`${FROM[name]} no exporta ${name}`);
  return fn;
}

export const parse = (s, d = {}) => { try { return JSON.parse(s) ?? d; } catch { return d; } };
