// Acceso a los módulos hermanos. Las pruebas ponen dobles en ctx.deps.
// Los import() llevan la ruta literal para que Vercel los incluya en la función.
const LOADERS = {
  collectSnapshot: () => import('../engine/collect.mjs'),
  renderReportPage: () => import('../engine/render.mjs'),
  sendEmail: () => import('../ops/email.mjs'),
  suppress: () => import('../ops/email.mjs'),
  isSuppressed: () => import('../ops/email.mjs'),
  runTick: () => import('../ops/tick.mjs'),
  handleInbound: () => import('../ops/support.mjs'),
  handleGrowthRequest: () => import('../growth/routes.mjs'),
  nichePages: () => import('../growth/niches.mjs'),
};

export async function dep(ctx, name) {
  const fn = ctx.deps?.[name] ?? (await LOADERS[name]())[name];
  if (typeof fn !== 'function') throw new Error(`falta la función ${name}`);
  return fn;
}

/** Trabajo que no debe retrasar la respuesta. El cron diario es el respaldo si se corta. */
export function background(ctx, promise, label) {
  const safe = Promise.resolve(promise).catch((e) => ctx.log('background.error', { label, error: errName(e) }));
  ctx.waitUntil?.(safe);
  return safe;
}

/** Nombre y código del error, sin mensaje: el mensaje puede llevar datos personales. */
export const errName = (e) => [e?.name || 'Error', e?.code, e?.status].filter(Boolean).join(':').slice(0, 80);
