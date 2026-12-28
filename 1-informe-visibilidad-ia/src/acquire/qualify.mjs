import { all, get, update, logEvent } from '../db.mjs';
import { studyTable, findRival, agencyFacts, displayName, safeName } from './facts.mjs';
import { getSetting, parse, suppressedRow } from './util.mjs';

/** Tope de prospectos: el configurado, ampliado solo si el experimento decidió seguir. */
export const prospectCap = (ctx) => ctx.config.outreach.maxProspects + getSetting(ctx, 'outreach.extraProspects', 0);
// Ocupa sitio quien ya recibió correo o puede recibirlo. Quien no tiene contacto lo deja libre.
export const USES_SLOT = "(touches>0 OR state IN ('qualified','ready'))";

/** score 0-100: distancia con el rival, reseñas propias y certeza estadística. */
function score(me, rival) {
  const gap = Math.min(1, rival.rate - me.rate) * 50;
  const demand = Math.min(1, Math.log10(Math.max(1, me.business.reviews)) / 3.5) * 25;
  return Math.round(gap + demand + (rival.clear ? 25 : 0));
}

export async function qualify(ctx, studyId) {
  const study = get(ctx.db, 'SELECT * FROM studies WHERE id=?', studyId);
  const table = await studyTable(ctx, studyId);
  if (!table) throw new Error('El estudio no está completo');
  const at = ctx.now().toISOString();
  const min = ctx.config.market.minReviews;
  const pending = all(ctx.db, `SELECT p.*, b.vertical AS b_vertical, b.domain, b.name, b.reviews FROM prospects p JOIN businesses b ON b.id=p.business_id
    WHERE p.state='new' AND b.city=? AND b.state=?`, study.city, study.state);
  const good = [];
  let discarded = 0;
  const discard = (p, reason) => {
    update(ctx.db, 'prospects', p.id, { state: 'discarded', signal_json: JSON.stringify({ ...parse(p.signal_json), studyId, reason }), updated_at: at });
    discarded++;
  };

  const agency = pending.some((p) => p.channel === 'agency') ? await agencyFacts(ctx, studyId) : null;
  for (const p of pending) {
    if (suppressedRow(ctx, { domain: p.domain, businessId: p.business_id })) { discard(p, 'suppressed'); continue; }
    if (!p.domain) { discard(p, 'no_website'); continue; }
    if (p.channel === 'agency') {
      if (agency) good.push({ p, score: 40, signal: { studyId, kind: 'agency', tracked: agency.tracked, low: agency.low, reason: `${agency.low} de ${agency.tracked} clínicas de la ciudad casi no aparecen` } });
      continue;
    }
    if (p.b_vertical !== study.vertical) continue;
    const me = table.rows.find((r) => r.business.id === p.business_id);
    if (!me) continue; // aún no medido en este estudio
    if (me.business.reviews < min) { discard(p, 'few_reviews'); continue; }
    if (!safeName(displayName(p.name))) { discard(p, 'unsafe_name'); continue; }
    if (me.rate > 0.3) { discard(p, 'already_visible'); continue; }
    const rival = findRival(ctx, table, me);
    if (!rival) { discard(p, 'no_clear_rival'); continue; }
    good.push({ p, score: score(me, rival), signal: {
      studyId, kind: 'clinic', engine: table.engine, answers: table.answers, mentioned: me.mentioned, reviews: me.business.reviews,
      rivalId: rival.business.id, rivalMentioned: rival.mentioned, rivalReviews: rival.business.reviews, nonOverlapping: rival.clear,
      reason: `${me.business.reviews} reseñas y ${me.mentioned}/${table.answers} apariciones; un rival con ${rival.business.reviews} reseñas tiene ${rival.mentioned}/${table.answers}`,
    } });
  }

  // Los que pasan del tope se quedan en 'new' con su señal guardada, por si el experimento amplía el cupo.
  good.sort((a, b) => b.score - a.score || a.p.id - b.p.id);
  const cap = prospectCap(ctx);
  let used = Number(get(ctx.db, `SELECT COUNT(*) AS n FROM prospects WHERE ${USES_SLOT}`).n);
  let agencies = Number(get(ctx.db, `SELECT COUNT(*) AS n FROM prospects WHERE channel='agency' AND ${USES_SLOT}`).n);
  let qualified = 0;
  for (const { p, score: s, signal } of good) {
    const isAgency = p.channel === 'agency';
    const fits = used < cap && (!isAgency || agencies < Math.ceil(cap / 4));
    update(ctx.db, 'prospects', p.id, { score: s, signal_json: JSON.stringify(signal), updated_at: at, ...(fits ? { state: 'qualified' } : {}) });
    if (fits) { used++; qualified++; if (isAgency) agencies++; }
  }
  const out = { qualified, discarded, waiting: good.length - qualified };
  if (qualified || discarded) logEvent(ctx, 'qualify.done', `study:${studyId}`, out);
  return out;
}
