// Agenda: ventanas a partir del horario del negocio, en su zona horaria y con cambio de hora correcto.
import { lista } from './comun.js';

const DIAS = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab'];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const ANTELACION_MIN = 120;
const DIA = 86400000;
const formatos = new Map();

export function zonaValida(z) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return z || 'America/New_York'; } catch { return 'America/New_York'; }
}
export function local(fecha, zona) {
  if (!formatos.has(zona)) formatos.set(zona, new Intl.DateTimeFormat('en-US', { timeZone: zona, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const p = Object.fromEntries(formatos.get(zona).formatToParts(fecha).map((x) => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}`, segundo: Number(p.second),
    dia: new Date(`${p.year}-${p.month}-${p.day}T00:00:00Z`).getUTCDay() };
}
// Hora local a instante. null si esa hora no existe (salto de primavera).
export function aInstante(fecha, minutos, zona) {
  const pared = Date.parse(`${fecha}T00:00:00Z`) + minutos * 60000;
  let t = pared;
  for (let i = 0; i < 3; i++) {
    const l = local(new Date(t), zona);
    t += pared - Date.parse(`${l.fecha}T${l.hora}:00Z`);
  }
  const l = local(new Date(t), zona);
  return Date.parse(`${l.fecha}T${l.hora}:00Z`) === pared ? new Date(t) : null;
}
const aMinutos = (h) => { const m = /^(\d{1,2}):(\d{2})$/.exec(h ?? ''); return m && m[1] <= 24 && m[2] < 60 ? m[1] * 60 + Number(m[2]) : null; };
const entero = (v, d, min, max) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(max, Math.max(min, Math.round(Number(v)))) : d);
const sumarDias = (fecha, n) => new Date(Date.parse(`${fecha}T00:00:00Z`) + n * DIA).toISOString().slice(0, 10);

function tramos(perfil, dia) {
  return lista(perfil?.horario?.[DIAS[dia]]).map((t) => {
    const a = aMinutos(t?.[0]); let b = aMinutos(t?.[1]);
    if (b === 0) b = 1440;
    return a !== null && b !== null && b > a && b <= 1440 ? [a, b] : null;
  }).filter(Boolean);
}
export const tieneHorario = (perfil) => DIAS.some((_, i) => tramos(perfil, i).length);
export function abierto(perfil, zona, ahora) {
  const l = local(ahora, zona), m = aMinutos(l.hora);
  return tramos(perfil, l.dia).some(([a, b]) => m >= a && m < b);
}

const hora12 = (d, zona) => new Intl.DateTimeFormat('en-US', { timeZone: zona, hour: 'numeric', minute: '2-digit' }).format(d).replace(':00', '').replace(/\s/g, ' ');
export const etiquetaDia = (d, zona) => new Intl.DateTimeFormat('en-US', { timeZone: zona, weekday: 'long', month: 'long', day: 'numeric' }).format(d);
export const etiqueta = (inicio, fin, zona) => `${etiquetaDia(inicio, zona)}, between ${hora12(inicio, zona)} and ${hora12(fin, zona)}`;

/** Todas las ventanas posibles, sin mirar ocupación. */
export function ventanas(cliente, ahora) {
  const perfil = cliente.perfil ?? {}, zona = zonaValida(cliente.zona_horaria);
  const dur = entero(perfil.duracion_ventana_min, 120, 30, 480);
  const desde = ahora.getTime() + entero(perfil.antelacion_min, ANTELACION_MIN, 0, 10080) * 60000;
  const hoy = local(ahora, zona).fecha, salida = [];
  for (let n = 0; n <= entero(perfil.dias_antelacion, 14, 1, 60); n++) {
    const fecha = sumarDias(hoy, n);
    for (const [a, b] of tramos(perfil, new Date(`${fecha}T00:00:00Z`).getUTCDay())) {
      for (let m = a; m + dur <= b; m += dur) {
        const inicio = aInstante(fecha, m, zona), fin = aInstante(fecha, m + dur, zona);
        if (!inicio || !fin || fin - inicio !== dur * 60000 || inicio.getTime() < desde) continue;
        salida.push({ id: `${fecha}T${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, fecha, inicio, fin });
      }
    }
  }
  return salida;
}

const capacidad = (cliente) => entero(cliente.perfil?.citas_por_ventana, 1, 1, 50);

/** Lo que dijo quien llama ("tomorrow", "Friday", "2027-01-04") a fecha local. null = sin preferencia. */
export function interpretarDia(texto, zona, ahora) {
  const t = String(texto ?? '').toLowerCase().trim(), hoy = local(ahora, zona);
  const iso = /\d{4}-\d{2}-\d{2}/.exec(t); if (iso) return iso[0];
  if (/\b(tomorrow|mañana)\b/.test(t)) return sumarDias(hoy.fecha, 1);
  if (/\b(today|tonight|hoy)\b/.test(t)) return hoy.fecha;
  const d = DAYS.findIndex((x) => t.includes(x));
  return d < 0 ? null : sumarDias(hoy.fecha, (d - hoy.dia + 7) % 7);
}

export async function huecos(ctx, cliente, { dia = null, franja = null, limite = 3 } = {}) {
  const ahora = ctx.ahora(), zona = zonaValida(cliente.zona_horaria), todas = ventanas(cliente, ahora);
  if (!todas.length) return [];
  const citas = await ctx.db.filas(`select inicio, fin from citas where cliente_id=$1 and estado<>'cancelada' and fin > $2`, [cliente.id, ahora]);
  const libres = todas.filter((v) => citas.filter((c) => c.inicio < v.fin && c.fin > v.inicio).length < capacidad(cliente));
  const enFranja = (v) => { const h = Number(local(v.inicio, zona).hora.slice(0, 2)); return franja === 'morning' ? h < 12 : franja === 'afternoon' ? h >= 12 : true; };
  const fecha = interpretarDia(dia, zona, ahora);
  // Primero lo pedido; si no hay, lo más cercano desde ese día.
  const orden = (v) => (fecha && v.fecha < fecha ? 4 : fecha && v.fecha !== fecha ? 2 : 0) + (enFranja(v) ? 0 : 1);
  return libres.sort((a, b) => orden(a) - orden(b) || a.inicio - b.inicio).slice(0, limite)
    .map((v) => ({ ...v, etiqueta: etiqueta(v.inicio, v.fin, zona), pedida: orden(v) === 0 }));
}

/** Reserva con bloqueo sobre el cliente: dos llamadas a la vez no pueden superar la capacidad. */
export function reservarCita(ctx, clienteId, { id, ventanaId, llamadaId, nombre, telefono, direccion, servicio, notas }) {
  return ctx.db.tx(async (t) => {
    const cliente = await t.una('select * from clientes where id=$1 for update', [clienteId]);
    const zona = zonaValida(cliente.zona_horaria);
    const conEtiqueta = (cita, extra) => ({ cita, etiqueta: etiqueta(cita.inicio, cita.fin, zona), ...extra });
    const previa = await t.una('select * from citas where id=$1', [id]);
    if (previa) return conEtiqueta(previa, { repetida: true });
    const v = ventanas(cliente, ctx.ahora()).find((x) => x.id === ventanaId);
    if (!v) return { motivo: 'window_not_available' };
    const activas = await t.filas(`select * from citas where cliente_id=$1 and estado<>'cancelada' and fin > $2`, [clienteId, ctx.ahora()]);
    const misma = activas.find((c) => c.telefono === telefono && +c.inicio === +v.inicio);
    if (misma) return conEtiqueta(misma, { repetida: true });
    if (activas.filter((c) => c.telefono === telefono || (llamadaId && c.llamada_id === llamadaId)).length >= 3) return { motivo: 'too_many_requests' };
    if (activas.filter((c) => c.inicio < v.fin && c.fin > v.inicio).length >= capacidad(cliente)) return { motivo: 'window_just_taken' };
    const cita = await t.una(
      `insert into citas (id, cliente_id, llamada_id, nombre, telefono, direccion, servicio, notas, inicio, fin, estado, creado)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning *`,
      [id, clienteId, llamadaId, nombre, telefono, direccion, servicio, notas, v.inicio, v.fin,
        cliente.perfil?.modo_agenda === 'confirmada' ? 'confirmada' : 'solicitada', ctx.ahora()]);
    return conEtiqueta(cita, {});
  });
}

// Horario en palabras para el prompt y el conocimiento.
export function horarioTexto(perfil) {
  const h = (m) => `${m % 720 < 60 ? 12 : Math.floor((m % 720) / 60)}${m % 60 ? `:${String(m % 60).padStart(2, '0')}` : ''} ${m % 1440 < 720 ? 'AM' : 'PM'}`;
  if (!tieneHorario(perfil)) return null;
  return [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const t = tramos(perfil, d);
    return `${DAYS[d][0].toUpperCase()}${DAYS[d].slice(1)}: ${t.length ? t.map(([a, b]) => `${h(a)} to ${h(b)}`).join(' and ') : 'closed'}`;
  }).join('; ');
}
