// Embudo por señal y reglas para aprender de él. Con pocas muestras no se concluye nada.
import { DIA, CLIENTE_GASTO, ROLES_CAPTACION } from './reglas.js';
import { alertar } from './comun.js';
import { SENALES } from './fuente.js';

export const PASOS = ['encontrados', 'calificados', 'con_contacto', 'escritos', 'entregados', 'respondieron', 'interesados', 'demos', 'altas', 'pagan'];
const COLUMNAS = `count(*)::int as encontrados, (count(*) filter (where calificado is not null))::int as calificados, (count(*) filter (where email_verificado is not null))::int as con_contacto,
  (count(*) filter (where escrito))::int as escritos, (count(*) filter (where entregado))::int as entregados, (count(*) filter (where respondio))::int as respondieron, (count(*) filter (where interesado))::int as interesados,
  (count(*) filter (where demo))::int as demos, (count(*) filter (where alta))::int as altas, (count(*) filter (where paga))::int as pagan`;
const BASE = `with b as (select l.*, coalesce(l.senal->>'tipo','otra') as tipo,
    exists (select 1 from envios e where e.lead_id=l.id and e.estado in ('enviado','simulado','rebotado','queja')) as escrito,
    exists (select 1 from envios e where e.lead_id=l.id and e.entregado is not null) as entregado,
    exists (select 1 from respuestas r where r.lead_id=l.id and r.clasificacion in ('interested','question','not_now','no')) as respondio,
    (l.estado in ('interesado','cliente') or exists (select 1 from respuestas r where r.lead_id=l.id and r.clasificacion='interested') or exists (select 1 from visitas v where v.lead_id=l.id and v.tipo='interes')) as interesado,
    exists (select 1 from visitas v where v.lead_id=l.id and v.tipo like 'demo%') as demo,
    exists (select 1 from clientes c where c.lead_id=l.id and c.estado <> 'pendiente_pago') as alta,
    exists (select 1 from clientes c where c.lead_id=l.id and c.estado='activo') as paga
  from leads l where l.creado >= $1)`;

/** Por señal: cuántos leads llegaron a cada paso. "respondieron" cuenta personas, no ausencias ni bajas. */
export async function embudo(ctx, desde = new Date(ctx.ahora().getTime() - 30 * DIA)) {
  const filas = await ctx.db.filas(`${BASE} select tipo as senal, ${COLUMNAS} from b group by tipo order by tipo`, [desde]);
  const motivos = await ctx.db.filas(`select motivo_descarte as motivo, count(*)::int as n from leads where creado >= $1 and motivo_descarte is not null group by 1 order by 2 desc`, [desde]);
  const g = await ctx.db.una(`select coalesce(sum(micro_usd) filter (where proveedor='treg'),0)::bigint as datos, coalesce(sum(micro_usd) filter (where proveedor='claude'),0)::bigint as ia
    from gasto where creado >= $1 and ((proveedor='treg' and cliente_id=$2) or (proveedor='claude' and concepto = any($3)))`, [desde, CLIENTE_GASTO, ROLES_CAPTACION]);
  const total = Object.fromEntries(PASOS.map((p) => [p, filas.reduce((s, f) => s + f[p], 0)]));
  const usd = (Number(g.datos) + Number(g.ia)) / 1e6, por = (n) => (n ? Math.round(1e4 * usd / n) / 1e4 : null);
  return { desde: new Date(desde).toISOString(), porSenal: filas, total, descartes: motivos,
    gastoUsd: { datos: Number(g.datos) / 1e6, ia: Number(g.ia) / 1e6, total: usd }, costePor: { contacto: por(total.con_contacto), respuesta: por(total.respondieron), alta: por(total.altas) } };
}

const MIN_VARIANTE = 100;
/** Compara dos variantes. Sin 100 entregados en cada una, o sin diferencia clara (z ≥ 1,96), no hay ganadora. */
export function comparar(a, b) {
  if (!a || !b || Math.min(a.n, b.n) < MIN_VARIANTE) return { concluye: false, motivo: `faltan datos: hacen falta ${MIN_VARIANTE} entregados por variante` };
  const p = (a.si + b.si) / (a.n + b.n), z = p > 0 && p < 1 ? (a.si / a.n - b.si / b.n) / Math.sqrt(p * (1 - p) * (1 / a.n + 1 / b.n)) : 0;
  // Con menos de 5 respuestas en alguna, la aproximación normal no es fiable.
  if (a.si + b.si < 10 || Math.abs(z) < 1.96) return { concluye: false, z, motivo: 'la diferencia puede ser azar' };
  return { concluye: true, z, gana: z > 0 ? a.variante : b.variante };
}

/** Tabla de decisión tras 60 contactos entregados con la señal y la muestra actuales. */
export function decidir({ entregados, conversaciones, demos, altas, pagan }) {
  if (entregados < 60) return { accion: 'esperar', motivo: `${entregados} de 60 contactos` };
  if (conversaciones < 6) return { accion: 'cambiar_senal', motivo: `${conversaciones} conversaciones de ${entregados} contactos: la señal o el canal no funcionan` };
  if (!demos) return { accion: 'cambiar_muestra', motivo: `${conversaciones} conversaciones y ninguna demostración: la muestra no atrae` };
  if (!pagan && !altas) return { accion: 'recomendar_oferta', motivo: `${demos} demostraciones y ningún alta: revisar precio u oferta` };
  return { accion: 'seguir', motivo: 'hay altas: mantener' };
}

export async function aprender(ctx) {
  const senal = await ctx.ajuste('captacion_senal', SENALES[0]), desde = new Date(await ctx.ajuste('captacion_etapa_desde', '2000-01-01T00:00:00Z'));
  const f = await ctx.db.una(`${BASE} select ${COLUMNAS} from b where tipo=$2`, [desde, senal]);
  const d = decidir({ ...f, conversaciones: f.respondieron });
  const v = await ctx.db.filas(
    `select e.variante, count(distinct e.lead_id)::int as n, (count(distinct e.lead_id) filter (where exists (select 1 from respuestas r where r.lead_id=e.lead_id and r.clasificacion in ('interested','question'))))::int as si
     from envios e where e.entregado is not null and e.variante is not null group by e.variante order by e.variante`);
  const variantes = { datos: v, ...comparar(v.find((x) => x.variante === 'A'), v.find((x) => x.variante === 'B')) };
  if (variantes.concluye) await ctx.fijarAjuste('captacion_variante', variantes.gana);

  const nuevaEtapa = () => ctx.fijarAjuste('captacion_etapa_desde', ctx.ahora().toISOString());
  if (d.accion === 'cambiar_senal') {
    const probadas = [...new Set([...await ctx.ajuste('captacion_senales_probadas', []), senal])], otra = SENALES.find((s) => !probadas.includes(s));
    await ctx.fijarAjuste('captacion_senales_probadas', probadas);
    await ctx.fijarAjuste('captacion_senal', otra ?? 'ninguna'); await nuevaEtapa();
    d.hecho = otra ? `nueva señal: ${otra}` : 'sin más señales: se deja de buscar';
    if (!otra) await alertar(ctx, { clave: 'captacion_sin_senal', mensaje: 'Ninguna señal da conversaciones por correo. Se deja de buscar; hay que decidir otro canal.', necesitaDueno: true });
  } else if (d.accion === 'cambiar_muestra') {
    const m = await ctx.ajuste('captacion_muestra', 'web') === 'web' ? 'telefono' : 'web';
    await ctx.fijarAjuste('captacion_muestra', m); await nuevaEtapa(); d.hecho = `la muestra pasa a ser ${m}`;
  } else if (d.accion === 'recomendar_oferta') {
    await alertar(ctx, { clave: `captacion_oferta:${ctx.ahora().toISOString().slice(0, 7)}`, mensaje: `${d.motivo}. El precio lo decide el dueño.`, necesitaDueno: true });
  }
  const informe = { fecha: ctx.ahora().toISOString(), senal, embudo: f, decision: d, variantes };
  await ctx.fijarAjuste('captacion_diagnostico', informe);
  return informe;
}
