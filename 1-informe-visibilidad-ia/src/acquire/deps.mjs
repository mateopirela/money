// Piezas de otros módulos, cargadas al usarse. ctx.deps permite sustituirlas en pruebas.
const FROM = {
  analyzeStudy: '../measure/analyze.mjs',
  buildReport: '../measure/report.mjs',
  suppress: '../mail/suppress.mjs',
  isSuppressed: '../mail/suppress.mjs',
  unsubscribeToken: '../mail/suppress.mjs',
  verifyUnsubscribeToken: '../mail/suppress.mjs',
};

export async function dep(ctx, name) {
  if (ctx.deps?.[name]) return ctx.deps[name];
  const fn = (await import(FROM[name]))[name];
  if (typeof fn !== 'function') throw new Error(`${FROM[name]} no exporta ${name}`);
  return fn;
}
