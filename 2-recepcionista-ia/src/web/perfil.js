// Datos del negocio: se piden igual en el alta y en los ajustes del panel.
import { escapar as e } from '../nucleo/util.js';
import { campo, casilla, selector } from './plantilla.js';

export const SERVICIOS = {
  Plumbing: ['Drain cleaning', 'Leak repair', 'Water heaters', 'Toilets and faucets', 'Sewer lines', 'Repiping'],
  'Heating and cooling': ['AC repair', 'Heating repair', 'System replacement', 'Maintenance tune-ups', 'Thermostats', 'Ductwork'],
};
const TODOS = Object.values(SERVICIOS).flat();
export const URGENCIAS = ['Burst pipe or active flooding', 'Sewer backup', 'No water', 'Leaking water heater', 'No heat in freezing weather', 'No cooling in extreme heat'];
export const DIAS = [['lun', 'Monday'], ['mar', 'Tuesday'], ['mie', 'Wednesday'], ['jue', 'Thursday'], ['vie', 'Friday'], ['sab', 'Saturday'], ['dom', 'Sunday']];
export const HORARIO_TIPICO = { lun: [['08:00', '17:00']], mar: [['08:00', '17:00']], mie: [['08:00', '17:00']], jue: [['08:00', '17:00']], vie: [['08:00', '17:00']], sab: [], dom: [] };

const E = 'America/New_York', C = 'America/Chicago', M = 'America/Denver', P = 'America/Los_Angeles';
export const ZONAS = [[E, 'Eastern'], [C, 'Central'], [M, 'Mountain'], ['America/Phoenix', 'Arizona (no daylight saving)'], [P, 'Pacific'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii']];
export const ESTADOS = Object.entries({
  AL: ['Alabama', C], AK: ['Alaska', 'America/Anchorage'], AZ: ['Arizona', 'America/Phoenix'], AR: ['Arkansas', C], CA: ['California', P], CO: ['Colorado', M],
  CT: ['Connecticut', E], DE: ['Delaware', E], DC: ['District of Columbia', E], FL: ['Florida', E], GA: ['Georgia', E], HI: ['Hawaii', 'Pacific/Honolulu'], ID: ['Idaho', M],
  IL: ['Illinois', C], IN: ['Indiana', E], IA: ['Iowa', C], KS: ['Kansas', C], KY: ['Kentucky', E], LA: ['Louisiana', C], ME: ['Maine', E], MD: ['Maryland', E],
  MA: ['Massachusetts', E], MI: ['Michigan', E], MN: ['Minnesota', C], MS: ['Mississippi', C], MO: ['Missouri', C], MT: ['Montana', M], NE: ['Nebraska', C], NV: ['Nevada', P],
  NH: ['New Hampshire', E], NJ: ['New Jersey', E], NM: ['New Mexico', M], NY: ['New York', E], NC: ['North Carolina', E], ND: ['North Dakota', C], OH: ['Ohio', E],
  OK: ['Oklahoma', C], OR: ['Oregon', P], PA: ['Pennsylvania', E], RI: ['Rhode Island', E], SC: ['South Carolina', E], SD: ['South Dakota', C], TN: ['Tennessee', C],
  TX: ['Texas', C], UT: ['Utah', M], VT: ['Vermont', E], VA: ['Virginia', E], WA: ['Washington', P], WV: ['West Virginia', E], WI: ['Wisconsin', C], WY: ['Wyoming', M],
}).map(([k, [nombre, zona]]) => ({ k, nombre, zona }));
// Zonas de estados partidos, por prefijo de ZIP. Lo demás usa la zona mayoritaria y el cliente la ve y la cambia en el panel.
const PREFIJOS = { 324: C, 325: C, 373: E, 374: E, 376: E, 377: E, 378: E, 379: E, 420: C, 421: C, 422: C, 423: C, 424: C, 463: C, 464: C, 476: C, 477: C, 798: M, 799: M, 835: P, 838: P, 979: M };
export function zonaDe(estado, zips = []) {
  const s = ESTADOS.find((x) => x.k === estado);
  return s && (PREFIJOS[zips[0]?.slice(0, 3)] ?? s.zona);
}

const lineas = (t, max, largo) => String(t ?? '').split(/\r?\n/).map((x) => x.trim().slice(0, largo)).filter(Boolean).slice(0, max);
const trozos = (t, max, largo) => String(t ?? '').split(/[\n,;]/).map((x) => x.trim().slice(0, largo)).filter(Boolean).slice(0, max);

/** Lee los campos del formulario sobre un perfil anterior. Devuelve { perfil, errores }. */
export function leerPerfil(f, previo = {}) {
  const err = {};
  const p = { ...previo };
  if (['plumbing', 'hvac', 'both'].includes(f.oficio)) p.oficio = f.oficio; else err.oficio = 'Choose your trade.';
  p.servicios = [...TODOS.filter((_, i) => f[`s${i}`]), ...lineas(f.otros_servicios, 20, 80)];
  if (!p.servicios.length) err.servicios = 'Pick at least one service, or type your own.';
  const zips = trozos(f.zips, 200, 10);
  if (zips.some((z) => !/^\d{5}$/.test(z))) err.zips = 'Use 5-digit ZIP codes separated by commas.';
  p.zona = { ciudades: trozos(f.ciudades, 60, 60), zips, estado: f.estado_us };
  if (!p.zona.ciudades.length && !zips.length) err.ciudades = 'Add at least one city or ZIP code you serve.';
  if (!ESTADOS.some((x) => x.k === f.estado_us)) err.estado_us = 'Choose your state.';
  p.horario = {};
  for (const [d, nombre] of DIAS) {
    p.horario[d] = [];
    if (!f[`h_${d}`]) continue;
    const a = f[`h_${d}_a`], b = f[`h_${d}_b`];
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(a) && /^([01]\d|2[0-3]):[0-5]\d$/.test(b) && a < b) p.horario[d] = [[a, b]];
    else { p.horario[d] = [[a ?? '', b ?? '']]; err.horario = `Check ${nombre}: closing time must be after opening time.`; }
  }
  const atiende = f.emergencias === 'si';
  p.emergencias = { atiende, tipos: atiende ? URGENCIAS.filter((_, i) => f[`u${i}`]) : [] };
  if (!['si', 'no'].includes(f.emergencias)) err.emergencias = 'Tell us if you take emergency calls.';
  p.tarifas = [];
  for (const l of lineas(f.tarifas, 20, 200)) {
    const i = l.indexOf(':');
    if (i < 1 || !l.slice(i + 1).trim()) { err.tarifas = 'Write one per line, like "Service call: $89".'; p.tarifas.push({ servicio: l, texto: '' }); } // se conserva lo escrito
    else p.tarifas.push({ servicio: l.slice(0, i).trim(), texto: l.slice(i + 1).trim() });
  }
  return { perfil: p, errores: err };
}

const grupo = (titulo, dentro, error, ayuda = '') =>
  `<fieldset class="${error ? 'mal' : ''}"><legend>${titulo}</legend>${ayuda ? `<p class="ayuda">${ayuda}</p>` : ''}${dentro}${error ? `<p class="error">${e(error)}</p>` : ''}</fieldset>`;
const radio = (n, v, et, actual) => `<div class="casilla"><input type="radio" id="${n}-${v}" name="${n}" value="${v}"${actual === v ? ' checked' : ''}><label for="${n}-${v}">${et}</label></div>`;

export function camposPerfil(p = {}, err = {}) {
  const sv = p.servicios ?? [], z = p.zona ?? {}, h = p.horario ?? HORARIO_TIPICO, em = p.emergencias ?? {};
  let i = 0;
  return grupo('Trade', `<div class="fila">${radio('oficio', 'plumbing', 'Plumbing', p.oficio)}${radio('oficio', 'hvac', 'HVAC', p.oficio)}${radio('oficio', 'both', 'Both', p.oficio)}</div>`, err.oficio)
    + grupo('Services you want booked', `<div class="dos">${Object.entries(SERVICIOS).map(([g, l]) => `<div><p class="rotulo">${g}</p>${l.map((s) => casilla({ n: `s${i++}`, et: s, si: sv.includes(s) })).join('')}</div>`).join('')}</div>${
      campo({ n: 'otros_servicios', et: 'Other services, one per line', area: 2, v: sv.filter((s) => !TODOS.includes(s)).join('\n') })}`, err.servicios)
    + grupo('Where you work', `${selector({ n: 'estado_us', et: 'State', v: z.estado, vacio: 'Choose a state', opciones: ESTADOS.map((s) => [s.k, s.nombre]), error: err.estado_us })}${
      campo({ n: 'ciudades', et: 'Cities', v: (z.ciudades ?? []).join(', '), ayuda: 'Separated by commas. Add cities, ZIP codes, or both.', error: err.ciudades })}${
      campo({ n: 'zips', et: 'ZIP codes', v: (z.zips ?? []).join(', '), error: err.zips, extra: 'inputmode="numeric"' })}`)
    + grupo('Office hours', `<div class="horario">${DIAS.map(([d, nombre]) => {
      const t = h[d]?.[0];
      return `<div class="dia"><div class="casilla"><input type="checkbox" id="h_${d}" name="h_${d}" value="1"${t ? ' checked' : ''}><label for="h_${d}">${nombre}</label></div><div class="horas"><input type="time" name="h_${d}_a" value="${e(t?.[0] ?? '08:00')}" aria-label="${nombre} opens"><span>to</span><input type="time" name="h_${d}_b" value="${e(t?.[1] ?? '17:00')}" aria-label="${nombre} closes"></div></div>`;
    }).join('')}</div>`, err.horario, 'Tick the days you are open. Appointments are only offered in these hours.')
    + grupo('Emergencies', `<div class="fila">${radio('emergencias', 'si', 'We take emergency calls', em.atiende === true ? 'si' : null)}${radio('emergencias', 'no', 'No emergency service', em.atiende === false ? 'no' : null)}</div><p class="rotulo">Alert me right away for</p><div class="dos">${
      URGENCIAS.map((u, k) => casilla({ n: `u${k}`, et: u, si: em.tipos ? em.tipos.includes(u) : true })).join('')}</div>`, err.emergencias)
    + campo({ n: 'tarifas', et: 'Prices you publish', area: 3, v: (p.tarifas ?? []).map((t) => (t.texto ? `${t.servicio}: ${t.texto}` : t.servicio)).join('\n'), error: err.tarifas,
      ayuda: 'One per line, like "Service call: $89, waived with repair". Leave it empty and callers are told the office will go over pricing.' });
}
