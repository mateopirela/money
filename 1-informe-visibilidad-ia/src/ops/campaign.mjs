// Agente de campaña: decide qué ciudad toca y encadena búsqueda, medición, selección y contactos.
import { all, get, logEvent } from '../db.mjs';
import { enqueue, budgetAlert } from './jobs.mjs';
import { scoutCity, scoutAgencies } from '../acquire/scout.mjs';
import { qualify, prospectCap, USES_SLOT } from '../acquire/qualify.mjs';
import { citySlug } from '../acquire/ranking.mjs';
import { getSetting, setSetting, DAY } from '../acquire/util.mjs';
import { createStudy, runStudy } from '../measure/study.mjs';

export const REFRESH_DAYS = 28;   // antes de que caduquen a los 30 días para la captación
const MIN_POOL = 5;               // con menos contactos por escribir se abre otra ciudad
const RESERVE_USD = 0.5;          // no se empieza un estudio de ciudad por debajo de esto
export const CITY_REPS = 3;

const market = (ctx, c) => ({ vertical: ctx.config.market.vertical, city: c.city, state: c.state });
const lastStudy = (ctx, m) => get(ctx.db, "SELECT * FROM studies WHERE kind='city' AND vertical=? AND city=? AND state=? ORDER BY id DESC LIMIT 1", m.vertical, m.city, m.state);
const count = (ctx, where) => Number(get(ctx.db, `SELECT COUNT(*) AS n FROM prospects WHERE ${where}`).n);

async function openCity(ctx, c) {
  const m = market(ctx, c);
  if (ctx.treg.remainingUsd() < RESERVE_USD) { budgetAlert(ctx); return 'budget'; }
  await scoutCity(ctx, m);
  if (ctx.config.outreach.enabled) await scoutAgencies(ctx, { city: c.city, state: c.state });
  const id = createStudy(ctx, { kind: 'city', ...m, customer: 'house', reps: CITY_REPS });
  enqueue(ctx, 'study.run', { studyId: id }, { dedupeKey: `study:${id}` });
  logEvent(ctx, 'campaign.city', citySlug(m), { studyId: id });
  return 'opened';
}

/** Una vez por hora. Devuelve qué hizo, para el registro. */
export async function campaignTick(ctx) {
  const r = await advance(ctx);
  // Sin nadie a quien escribir ni forma de encontrar más, el experimento se decide con los contactados que haya.
  setSetting(ctx, 'campaign.exhausted', pool(ctx) === 0 && r !== 'opened' && (r !== 'measuring' || ctx.treg.remainingUsd() < RESERVE_USD));
  return r;
}

const pool = (ctx) => count(ctx, "state IN ('qualified','ready')");

async function advance(ctx) {
  const opened = getSetting(ctx, 'campaign.opened', []);
  const enabled = ctx.config.outreach.enabled && !getSetting(ctx, 'outreach.stopped');

  // Buscar contactos cuesta: solo si se va a escribir.
  if (enabled) {
    // Un trabajo que agotó sus intentos no volverá: ese prospecto deja libre su sitio.
    ctx.db.prepare("UPDATE prospects SET state='no_contact', updated_at=? WHERE state='qualified' AND EXISTS (SELECT 1 FROM jobs WHERE dedupe_key='contact:'||prospects.id AND status='failed')").run(ctx.now().toISOString());
    findContacts(ctx);
  }
  const wantMore = enabled && pool(ctx) < MIN_POOL && count(ctx, USES_SLOT) < prospectCap(ctx);

  for (const c of ctx.config.market.cities.filter((c) => opened.includes(citySlug(market(ctx, c))))) {
    const s = lastStudy(ctx, market(ctx, c));
    // Un estudio sin terminar y sin trabajo que lo siga está muerto: cuenta como fallido.
    const live = s && get(ctx.db, "SELECT 1 FROM jobs WHERE dedupe_key=? AND status IN ('queued','running')", `study:${s.id}`);
    if (s && !s.completed_at && live) return 'measuring';
    const age = s ? ctx.now() - new Date(s.completed_at || s.created_at) : Infinity;
    // Un estudio fallido se repite al día siguiente; uno bueno, cuando va a caducar.
    if (age > (s?.completed_at ? REFRESH_DAYS : 1) * DAY) return openCity(ctx, c);
    // Quien quedó fuera por el tope entra si quedó sitio: ya está medido y no cuesta nada.
    if (wantMore && s.completed_at && s.status !== 'running') { await qualify(ctx, s.id); findContacts(ctx); }
  }

  const next = ctx.config.market.cities.find((c) => !opened.includes(citySlug(market(ctx, c))));
  if (!next) return 'all_open';
  // Sin captación por correo basta la primera ciudad: su página pública y la comprobación gratis.
  if (opened.length && (!enabled || pool(ctx) >= MIN_POOL || count(ctx, USES_SLOT) >= prospectCap(ctx))) return 'enough';
  const r = await openCity(ctx, next);
  if (r === 'opened') setSetting(ctx, 'campaign.opened', [...opened, citySlug(market(ctx, next))]);
  return r;
}

function findContacts(ctx) {
  for (const p of all(ctx.db, "SELECT id FROM prospects WHERE state='qualified'")) enqueue(ctx, 'prospect.contact', { prospectId: p.id }, { dedupeKey: `contact:${p.id}` });
}

/** Trabajo 'study.run'. */
export async function runCityStudy(ctx, { studyId }) {
  const r = await runStudy(ctx, studyId);
  if (r.status !== 'complete' && !r.reportable) {
    throw Object.assign(new Error(`Estudio ${studyId} incompleto: ${r.done} respuestas buenas, ${r.failed} fallidas`), r.stopped === 'budget' ? { code: ctx.treg.remainingUsd() < RESERVE_USD ? 'total_budget' : 'customer_budget' } : {});
  }
  await qualify(ctx, studyId);
  if (ctx.config.outreach.enabled) findContacts(ctx);
}
