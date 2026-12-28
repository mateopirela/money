// Turnos de los agentes. Los registros son públicos: solo recuentos, nunca correos, enlaces ni la lista.
import { makeCtx, isoWeek } from './core/util.mjs';
import { openStore } from './core/store.mjs';
import * as pipeline from './pipeline/index.mjs';
import * as commerce from './commerce/index.mjs';
import * as growth from './growth/index.mjs';

const REQUIRED = ['SITE_URL', 'LSE_SECRET', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'MAIL_FROM', 'POSTAL_ADDRESS', 'OPERATOR_NAME'];
const OPTIONAL = ['TREG_TOKEN', 'ANTHROPIC_API_KEY', 'LINKEDIN_TOKEN', 'LINKEDIN_ORG', 'X_API_KEY', 'STRIPE_TAX'];

// Cada agente corre aunque falle otro; al final el proceso termina en error si alguno falló.
export async function shift(ctx, agents) {
  const failed = [];
  for (const [name, fn] of agents) {
    const at = ctx.now().toISOString();
    let run;
    try {
      const counts = await fn();
      run = { ok: !(counts?.failed > 0), counts: counts ?? null, error: null };
    } catch (e) {
      run = { ok: false, counts: null, error: String(e?.message ?? e).replace(/\S+@\S+/g, '[correo]').slice(0, 300) };
    }
    if (!run.ok) failed.push(name);
    ctx.log(`${run.ok ? 'ok ' : 'MAL'} ${name} ${JSON.stringify(run.counts ?? run.error)}`);
    try { await ctx.store.put('runs', `${name}:${at}`, run); } catch { ctx.log(`MAL ${name}: no se pudo guardar el registro`); }
  }
  return failed;
}

export function agentsFor(command, ctx) {
  const week = isoWeek(ctx.now());
  const scout = ['explorador', () => pipeline.discover(ctx, { maxCalls: 15, maxUsd: Number(ctx.env.TREG_DAILY_USD || 0) })];
  const deliver = ['repartidor', () => commerce.deliverWeekly(ctx, { week })];
  const nurture = ['captador', () => growth.runNurture(ctx)];
  const build = ['analista', async () => Object.fromEntries((await pipeline.buildIssues(ctx, { week })).map((r) => [r.niche, r.published]))];
  const post = ['publicador', async () => {
    const r = await growth.postWeekly(ctx, { week });
    return { posted: r.filter((x) => x.ok && !x.skipped).length, skipped: r.filter((x) => x.skipped).length, failed: r.filter((x) => !x.ok && !x.skipped).length };
  }];
  const measure = ['medidor', async () => Object.fromEntries((await growth.measure(ctx)).decisions.map((d) => [d.niche, d.action]))];
  return {
    // Todo cabe en un solo turno diario porque cada agente reconoce lo que ya hizo esta semana.
    // Así, si el lunes falla, el martes publica y entrega sin que nadie intervenga.
    turno: [scout, build, deliver, nurture, post, measure],
    explorar: [scout],
  }[command] ?? null;
}

async function main(command) {
  if (command === 'doctor') {
    const missing = REQUIRED.filter((k) => !process.env[k] && !(process.env.LSE_SQLITE && k.startsWith('SUPABASE_')));
    console.log(missing.length ? `Faltan: ${missing.join(', ')}` : 'Configuración completa.');
    console.log(`Opcionales sin poner: ${OPTIONAL.filter((k) => !process.env[k]).join(', ') || 'ninguna'}`);
    if (process.env.LSE_SQLITE || (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY)) { await openStore().get('flags', 'doctor'); console.log('Almacén: responde.'); }
    return missing.length ? 1 : 0;
  }
  const ctx = makeCtx({ store: openStore() });
  if (command === 'ads') { const { csv } = await growth.adsPlan(ctx); process.stdout.write(csv); return 0; }
  const agents = agentsFor(command, ctx);
  if (!agents) { console.error('Uso: node src/cli.mjs turno | explorar | ads | doctor'); return 2; }
  const failed = await shift(ctx, agents);
  if (failed.length) console.error(`Fallaron: ${failed.join(', ')}`);
  return failed.length ? 1 : 0;
}

if (process.argv[1] === new URL(import.meta.url).pathname) process.exitCode = await main(process.argv[2]);
