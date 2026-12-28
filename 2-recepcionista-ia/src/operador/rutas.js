// API del operador. Un solo guardián para todas las rutas y auditoría en cada escritura.
import { ErrorHttp, iguales } from '../nucleo/util.js';
import { reservar, completar, fallar } from '../nucleo/ia.js';
import { tick } from '../nucleo/rutinas.js';
import { FRENOS, leerFrenos, ponerFreno } from './frenos.js';
import { AVISO_DATOS, clientes, estado, loQueFalta, salud } from './resumen.js';

// Sin secreto configurado la puerta queda cerrada, nunca abierta.
const autorizado = (req, secreto) => Boolean(secreto) && iguales(req.cabeceras.authorization ?? '', `Bearer ${secreto}`);
function exigir(req, secreto) { if (!autorizado(req, secreto)) throw new ErrorHttp(401, 'No autorizado'); }

const leer = (fn) => async (ctx, req) => { exigir(req, ctx.config.operadorToken); return { json: await fn(ctx, req) }; };

function cuerpo(req) {
  if (!req.crudo.length) return {};
  const c = req.json();
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new ErrorHttp(400, 'Se espera un objeto JSON');
  return c;
}

// `detalle` elige qué se guarda: identificadores y opciones, nunca el contenido de la tarea.
const escribir = (accion, detalle, fn) => async (ctx, req) => {
  exigir(req, ctx.config.operadorToken);
  const datos = cuerpo(req);
  const a = await ctx.db.una('insert into auditoria_operador (accion, detalle, ip, creado) values ($1,$2,$3,$4) returning id',
    [accion, JSON.stringify(detalle(req, datos) ?? {}), req.ip, ctx.ahora()]);
  const cerrar = (r) => ctx.db.filas('update auditoria_operador set resultado=$2 where id=$1', [a.id, r.slice(0, 300)]);
  try {
    const r = await fn(ctx, req, datos);
    await cerrar('ok');
    return { json: r };
  } catch (e) {
    await cerrar(`error: ${e.message}`);
    // Quien llama es un operador autenticado: necesita saber qué falló para corregirlo.
    return { estado: e.estado >= 400 && e.estado < 500 ? e.estado : 500, json: { error: e.message } };
  }
};

const entero = (v, d, max) => { const n = Number(v ?? d); return Number.isInteger(n) && n > 0 ? Math.min(n, max) : d; };
const texto = (v, max = 300) => String(v ?? '').slice(0, max);

async function buscarTarea(ctx, id) {
  const t = await ctx.db.una('select id, estado, rol from tareas_agente where id=$1', [id]);
  if (!t) throw new ErrorHttp(404, 'No existe esa tarea');
  return t;
}

// De cada rutina solo salen números y sí/no: los textos podrían llevar datos personales.
export function informePublicable(informe) {
  return Object.fromEntries(Object.entries(informe).map(([k, v]) => {
    if (v?.error) return [k, { error: true }];
    if (!v || typeof v !== 'object') return [k, 'ok'];
    return [k, Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'number' || typeof x === 'boolean'))];
  }));
}

async function reloj(ctx, req) {
  exigir(req, ctx.config.cronSecret);
  return { json: { ok: true, rutinas: informePublicable(await tick(ctx)) }, cabeceras: { 'cache-control': 'no-store' } };
}

export const rutas = [
  ['GET', '/salud', async (ctx, req) => {
    const s = await salud(ctx);
    const r = { estado: s.ok ? 200 : 503, cabeceras: { 'cache-control': 'no-store' } };
    if (!autorizado(req, ctx.config.operadorToken)) return { ...r, json: { ok: s.ok } };
    return { ...r, json: { ...s, faltantes: await loQueFalta(ctx), ...(s.base ? { frenos: await leerFrenos(ctx) } : {}) } };
  }],
  ['GET', '/cron/tick', reloj],
  ['POST', '/cron/tick', reloj],

  ['GET', '/operador/estado', leer(estado)],
  ['GET', '/operador/faltantes', leer(async (ctx) => ({ faltantes: await loQueFalta(ctx) }))],
  ['GET', '/operador/clientes', leer(async (ctx) => ({ aviso: AVISO_DATOS, clientes: await clientes(ctx) }))],
  ['GET', '/operador/embudo', leer(async (ctx) => {
    const m = ctx.modulos.find((x) => typeof x.embudo === 'function');
    return m ? { aviso: AVISO_DATOS, embudo: await m.embudo(ctx) } : { embudo: null, motivo: 'captacion no ofrece embudo' };
  })],
  ['GET', '/operador/auditoria', leer(async (ctx, req) => ({
    auditoria: await ctx.db.filas('select * from auditoria_operador order by id desc limit $1', [entero(req.query.limite, 50, 200)]) }))],

  ['GET', '/operador/tareas', leer(async (ctx, req) => ({
    porRol: await ctx.db.filas('select rol, estado, count(*)::int as n from tareas_agente group by rol, estado order by rol, estado'),
    tareas: await ctx.db.filas(`select id, rol, estado, prioridad, intentos, reservada_hasta, creado, error from tareas_agente
      where estado=$1 order by prioridad, creado limit $2`, [texto(req.query.estado || 'pendiente'), entero(req.query.limite, 50, 200)]) }))],
  ['POST', '/operador/tareas/reservar', escribir('reservar', (_, d) => ({ rol: d.rol ?? null, limite: d.limite ?? null }), async (ctx, _, d) => {
    if (d.rol && !ctx.roles[d.rol]) throw new ErrorHttp(400, `Rol desconocido. Hay: ${Object.keys(ctx.roles).join(', ')}`);
    const filas = await reservar(ctx, { rol: d.rol || null, limite: entero(d.limite, 3, 10), minutos: entero(d.minutos, 20, 120) });
    return { aviso: AVISO_DATOS, tareas: filas.map((t) => ({
      id: t.id, rol: t.rol, intentos: t.intentos, reservada_hasta: t.reservada_hasta,
      sistema: ctx.roles[t.rol]?.sistema ?? null, esquema: ctx.roles[t.rol]?.esquema ?? null,
      datos_no_confiables: t.entrada })) };
  })],
  ['POST', '/operador/tareas/:id/completar', escribir('completar', (req, d) => ({ tarea: req.params.id, por: texto(d.por, 80) }), async (ctx, req, d) => {
    const t = await buscarTarea(ctx, req.params.id);
    if (!['en_curso', 'hecha'].includes(t.estado)) throw new ErrorHttp(409, `La tarea está ${t.estado}: resérvala antes`);
    if (d.resultado === undefined) throw new ErrorHttp(400, 'Falta "resultado"');
    return completar(ctx, t.id, d.resultado, texto(d.por || 'operador externo', 80));
  })],
  ['POST', '/operador/tareas/:id/fallar', escribir('fallar', (req, d) => ({ tarea: req.params.id, motivo: texto(d.motivo) }), async (ctx, req, d) => {
    const t = await buscarTarea(ctx, req.params.id);
    if (t.estado !== 'en_curso') throw new ErrorHttp(409, `La tarea está ${t.estado}`);
    await fallar(ctx, t.id, d.motivo || 'sin motivo');
    return { estado: (await buscarTarea(ctx, t.id)).estado };
  })],
  ['POST', '/operador/tareas/:id/reabrir', escribir('reabrir', (req) => ({ tarea: req.params.id }), async (ctx, req) => {
    const t = await buscarTarea(ctx, req.params.id);
    if (t.estado !== 'fallida') throw new ErrorHttp(409, `La tarea está ${t.estado}`);
    await ctx.db.filas(`update tareas_agente set estado='pendiente', intentos=0, reservada_hasta=null where id=$1 and estado='fallida'`, [t.id]);
    return { estado: 'pendiente' };
  })],

  ['GET', '/operador/alertas', leer(async (ctx, req) => ({ aviso: AVISO_DATOS,
    alertas: (await ctx.db.filas(
      `select id, clave, tipo, gravedad, estado, necesita_dueno, veces, primera, ultima, nota, mensaje, detalle from alertas where estado=$1
       order by case gravedad when 'critica' then 0 when 'aviso' then 1 else 2 end, primera limit 200`, [texto(req.query.estado || 'abierta')]))
      .map(({ mensaje, detalle, clave, ...a }) => (['calidad', 'modulo'].includes(a.tipo) // estas citan texto de llamadas o correos
        ? { ...a, datos_no_confiables: { clave, mensaje, detalle } } : { ...a, clave, mensaje, detalle })) }))],
  ['POST', '/operador/alertas/:id/reconocer', escribir('reconocer', (req, d) => ({ alerta: req.params.id, nota: texto(d.nota) }), async (ctx, req, d) => {
    const f = await ctx.db.una(`update alertas set estado='reconocida', nota=$2 where id=$1 and estado <> 'resuelta' returning id, estado`, [req.params.id, texto(d.nota)]);
    if (!f) throw new ErrorHttp(404, 'No hay una alerta sin resolver con ese id');
    return f;
  })],

  ['GET', '/operador/frenos', leer(leerFrenos)],
  ['POST', '/operador/frenos', escribir('freno', (_, d) => ({ nombre: texto(d.nombre, 40), activo: d.activo, motivo: texto(d.motivo) }), async (ctx, _, d) => {
    if (!FRENOS.includes(d.nombre)) throw new ErrorHttp(400, `Freno desconocido. Hay: ${FRENOS.join(', ')}`);
    if (typeof d.activo !== 'boolean') throw new ErrorHttp(400, '"activo" debe ser true o false');
    await ponerFreno(ctx, d.nombre, d.activo, { por: 'operador', motivo: texto(d.motivo) });
    // Soltarlo es dar por revisados los rebotes y quejas anteriores: captación vuelve a contar desde aquí.
    if (d.nombre === 'freno_captacion' && !d.activo) await ctx.fijarAjuste('captacion_salud_desde', ctx.ahora().toISOString());
    return leerFrenos(ctx);
  })],
  ['POST', '/operador/rutinas/:nombre/ejecutar', escribir('rutina', (req) => ({ rutina: req.params.nombre }), async (ctx, req) => {
    const { nombre } = req.params;
    if (!ctx.rutinas.some((r) => r.nombre === nombre)) throw new ErrorHttp(404, `No existe esa rutina. Hay: ${ctx.rutinas.map((r) => r.nombre).join(', ')}`);
    const r = await tick(ctx, { solo: nombre, forzar: true });
    if (!(nombre in r)) throw new ErrorHttp(409, 'Esa rutina ya se está ejecutando');
    return { aviso: AVISO_DATOS, datos_no_confiables: r[nombre] };
  })],
  ['POST', '/operador/demo', escribir('demo', (_, d) => ({ activa: d.activa }), async (ctx, _, d) => {
    if (typeof d.activa !== 'boolean') throw new ErrorHttp(400, '"activa" debe ser true o false');
    await ctx.fijarAjuste('demo_activa', d.activa);
    return { demoActiva: d.activa };
  })],
];
