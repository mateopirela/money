// Acceso a los módulos hermanos. Las pruebas ponen dobles en ctx.deps.
// Los import() llevan la ruta literal para que Vercel los incluya en la función.
const LOADERS = {
  collectSnapshot: () => import('../engine/collect.mjs'),
  diffSnapshots: () => import('../engine/diff.mjs'),
  tregCall: () => import('../engine/treg.mjs'),
  sendEmail: () => import('../ops/email.mjs'),
  isSuppressed: () => import('../ops/email.mjs'),
  suppress: () => import('../ops/email.mjs'),
  raiseAlert: () => import('../ops/alerts.mjs'),
  unsubscribeUrl: () => import('../web/customers.mjs'),
};

export async function dep(ctx, name) {
  const fn = ctx.deps?.[name] ?? (await LOADERS[name]())[name];
  if (typeof fn !== 'function') throw new Error(`falta la función ${name}`);
  return fn;
}
export const call = async (ctx, name, ...args) => (await dep(ctx, name))(ctx, ...args);

/** Una alerta que falla no puede tumbar el trabajo que la provoca. */
export async function alert(ctx, a) {
  try { await call(ctx, 'raiseAlert', a); } catch { ctx.log('growth_alert_failed', { alertId: a.id }); }
}

export async function listAll(ctx, collection, where = {}) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await ctx.store.list(collection, { where, limit: 1000, offset });
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

/** Solo código o nombre del error: el mensaje puede llevar datos personales. */
export const errName = (e) => [e?.name || 'Error', e?.code].filter(Boolean).join(':').slice(0, 80);
export const dayOf = (d) => new Date(d).toISOString().slice(0, 10);
