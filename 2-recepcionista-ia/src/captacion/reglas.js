// Reglas fijas de la captación: a quién se escribe, cuánto y cuándo. Todo lo que aquí es código no lo decide un modelo.
export const HORA = 3600000, DIA = 24 * HORA;
export const CLIENTE_GASTO = 'captacion';          // etiqueta de gasto en treg; no es un cliente
export const MAX_TOQUES = 4;
export const ESPERA_DIAS = { 1: 3, 2: 5, 3: 7 };   // tras cada toque; el mínimo legalmente prudente (48 h) lo comprueba la guarda
export const MIN_ENTRE_TOQUES = 48 * HORA;
export const VIGENCIA_VERIFICACION = 30 * DIA;
export const DIAS_OFERTA = 14;
export const RAMPA = [3, 5, 8, 12, 15];            // correos por día en la semana 1, 2, 3...
export const REBOTE_MAX = 0.03;
export const ROLES_CAPTACION = ['calificador', 'perfilador', 'redactor', 'revisor', 'respondedor', 'editor_seo'];

export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

const ZONAS = {
  'America/New_York': 'CT DE DC FL GA IN KY ME MD MA MI NH NJ NY NC OH PA RI SC VT VA WV',
  'America/Chicago': 'AL AR IL IA KS LA MN MS MO NE ND OK SD TN TX WI',
  'America/Denver': 'CO ID MT NM UT WY', 'America/Phoenix': 'AZ', 'America/Los_Angeles': 'CA NV OR WA',
  'America/Anchorage': 'AK', 'Pacific/Honolulu': 'HI',
};
const ZONA_DE = Object.fromEntries(Object.entries(ZONAS).flatMap(([z, e]) => e.split(' ').map((x) => [x, z])));
export const zonaDeEstado = (e) => ZONA_DE[e] ?? null;

const NOMBRES = 'AL:Alabama,AK:Alaska,AZ:Arizona,AR:Arkansas,CA:California,CO:Colorado,CT:Connecticut,DE:Delaware,DC:District of Columbia,FL:Florida,GA:Georgia,HI:Hawaii,ID:Idaho,IL:Illinois,IN:Indiana,IA:Iowa,KS:Kansas,KY:Kentucky,LA:Louisiana,ME:Maine,MD:Maryland,MA:Massachusetts,MI:Michigan,MN:Minnesota,MS:Mississippi,MO:Missouri,MT:Montana,NE:Nebraska,NV:Nevada,NH:New Hampshire,NJ:New Jersey,NM:New Mexico,NY:New York,NC:North Carolina,ND:North Dakota,OH:Ohio,OK:Oklahoma,OR:Oregon,PA:Pennsylvania,RI:Rhode Island,SC:South Carolina,SD:South Dakota,TN:Tennessee,TX:Texas,UT:Utah,VT:Vermont,VA:Virginia,WA:Washington,WV:West Virginia,WI:Wisconsin,WY:Wyoming';
const SIGLA = Object.fromEntries(NOMBRES.split(',').map((x) => x.split(':')).flatMap(([s, n]) => [[s.toLowerCase(), s], [n.toLowerCase(), s]]));
export const siglaEstado = (v) => SIGLA[String(v ?? '').trim().toLowerCase()] ?? null;

/** "Tampa, FL 33602" → { ciudad, estado }. Sin estado de EE. UU. reconocible devuelve null. */
export function lugar(texto) {
  const partes = String(texto ?? '').split(',').map((x) => x.trim()).filter((x) => x && !/^(us|usa|united states)$/i.test(x));
  if (partes.length < 2) return null;
  const estado = siglaEstado(partes.at(-1).replace(/\s*\d{5}(-\d{4})?$/, ''));
  return estado ? { ciudad: partes.at(-2), estado } : null;
}

// Vocabulario visto en la prueba real: la mitad del ruido son fabricantes, distribuidores y selección de personal.
const OFICIO_PLOMERIA = /\b(plumb\w*|drains?|sewer|rooter|water heaters?)\b/i;
const OFICIO_HVAC = /\b(hvac\w*|heating|cooling|air condition\w*|conditioned air|mechanical|furnace|heat pumps?|refrigeration|comfort)\b/i;
const PUESTO = /\b(customer (service|care|experience|support)|client (service|care)|csr|dispatch\w*|receptionist|front desk|call (taker|center)|phone (operator|representative)|service coordinator|scheduler|scheduling coordinator|office (assistant|administrator|coordinator))\b/i;
const PUESTO_NO = /\b(counter|inside sales|sales (associate|rep\w*)|technical support|driver|truck|freight|ambulance|911|police|warehouse|foreman|technician|installer|engineer|director|taxi|car rental)\b/i;
const PERSONAL = /\b(staffing|recruit\w*|talent|employment (agency|services)|personnel|workforce|temps?|headhunt\w*|manpower|adecco|randstad|kelly services|robert half|express employment|aerotek|spherion|peopleready)\b/i;
const NO_CONTRATISTA = /\b(supply|supplies|distribut\w*|wholesale|manufactur\w*|equipment|parts|industries|technologies|university|hospital|school|city of|county|apartments?|property management|insurance)\b/i;
export const CADENAS = ['roto rooter', 'mr rooter', 'mr handyman', 'one hour heating', 'one hour air', 'benjamin franklin plumbing', 'aire serv', 'ars rescue rooter', 'rescue rooter', 'american residential services',
  'service experts', 'neighborly', 'horizon services', 'wrench group', 'apex service partners', 'service champions', 'authority brands', 'rotorooter', 'bluefrog plumbing', 'zoom drain', 'z plumberz', '1 800 plumber', 'mister sparky',
  'goettl', 'home depot', 'lowes', 'sears', 'trane', 'carrier', 'lennox', 'daikin', 'rheem', 'johnson controls', 'a o smith', 'comfort systems usa', 'emcor', 'ferguson', 'watsco'];
const FRANQUICIA_WEB = /(independently owned and operated|a neighborly company|franchise (opportunit|owner|location)|own a franchise|franchising,? (llc|inc))/i;
const WEB_AJENA = /(^|\.)(facebook|instagram|linkedin|yelp|google|indeed|angi|homeadvisor|thumbtack|wixsite|godaddysites|business\.site|linktr)\b/i;

export const oficioDe = (texto) => {
  const p = OFICIO_PLOMERIA.test(texto), h = OFICIO_HVAC.test(texto);
  return p && h ? 'both' : p ? 'plumbing' : h ? 'hvac' : null;
};
export const esCadena = (nombre) => { const n = ` ${norm(nombre)} `; return CADENAS.some((c) => n.includes(` ${c} `)); };
export const esFranquiciaWeb = (texto) => FRANQUICIA_WEB.test(String(texto ?? ''));

/** Primer filtro, sin gastar nada. Devuelve { motivo } si se descarta. `dudoso`: decide Google Maps o el calificador. */
export function filtrarOferta(o, ahora) {
  const l = lugar(o.lugar), edad = (ahora - new Date(o.fecha)) / DIA;
  if (!o.empresa || !o.titulo) return { motivo: 'sin_datos' };
  if (PERSONAL.test(o.empresa) || o.agencia) return { motivo: 'agencia_de_personal' };
  if (esCadena(o.empresa)) return { motivo: 'cadena_o_franquicia' };
  if (!l) return { motivo: 'fuera_de_eeuu_o_sin_estado' };
  if (!(edad <= DIAS_OFERTA) || edad < -2) return { motivo: 'oferta_antigua_o_sin_fecha' };
  if (!PUESTO.test(o.titulo) || PUESTO_NO.test(o.titulo)) return { motivo: 'otro_puesto' };
  if (Number(o.empleados) > 200) return { motivo: 'empresa_grande' };
  const enNombre = oficioDe(o.empresa);
  if (NO_CONTRATISTA.test(o.empresa)) return { motivo: 'no_es_contratista' };
  const oficio = enNombre ?? oficioDe(`${o.titulo} ${o.resumen ?? ''}`);
  if (!oficio) return { motivo: 'otro_oficio' };
  return { ...l, oficio, dudoso: !enNombre };
}

const CATEGORIA = /plumb|hvac|heating contractor|air conditioning (contractor|repair)|furnace repair|drainage|septic/i;
/** Segundo filtro con la ficha pública de Google Maps. */
export function filtrarFicha(lead, f) {
  if (!f) return { motivo: 'sin_ficha_en_maps' };
  if (f.cerrado) return { motivo: 'negocio_cerrado' };
  if (f.pais && f.pais !== 'US') return { motivo: 'fuera_de_eeuu_o_sin_estado' };
  if (lead.estado_us && f.estado && f.estado !== lead.estado_us) return { motivo: 'ficha_de_otro_estado' };
  if (!f.categorias.some((c) => CATEGORIA.test(c))) return { motivo: 'otro_oficio' };
  if (/supply|store|wholesal|manufactur/i.test(f.categorias[0] ?? '')) return { motivo: 'no_es_contratista' };
  if (esCadena(f.nombre)) return { motivo: 'cadena_o_franquicia' };
  if (!f.dominio || WEB_AJENA.test(f.dominio)) return { motivo: 'sin_web_propia' };
  if (f.resenas > 5000) return { motivo: 'empresa_grande' };
  // Muchas reseñas o un nombre que no coincide: que lo mire el calificador.
  return { oficio: oficioDe(`${f.nombre} ${f.categorias.join(' ')}`) ?? lead.oficio, dudoso: f.resenas > 2000 || parecido(lead.empresa, f.nombre) < 0.6 };
}

const RELLENO = new Set(['the', 'and', 'llc', 'inc', 'co', 'company', 'corp', 'services', 'service', 'of', 'plumbing', 'heating', 'cooling', 'air', 'conditioning', 'hvac', 'electrical']);
/** 0 a 1: palabras propias del nombre que comparten las dos fichas. */
export function parecido(a, b) {
  const w = (s) => { const t = norm(s).split(' '); const p = t.filter((x) => !RELLENO.has(x)); return new Set(p.length ? p : t); };
  const x = w(a), y = w(b); let n = 0;
  for (const t of x) if (y.has(t)) n++;
  return n / Math.max(1, Math.min(x.size, y.size));
}

export function dominioDe(url) {
  try { return new URL(/^https?:/i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, '') || null; } catch { return null; }
}
export const dominioCorreo = (e) => String(e ?? '').toLowerCase().split('@')[1] ?? '';
const GRATUITOS = new Set('gmail.com yahoo.com hotmail.com outlook.com aol.com icloud.com live.com msn.com comcast.net att.net verizon.net sbcglobal.net bellsouth.net me.com protonmail.com ymail.com cox.net charter.net'.split(' '));
export const esCorreoGratuito = (d) => GRATUITOS.has(d);

/** Lunes a viernes, 9:30 a 16:00 locales: con estados de dos husos, sigue siendo horario de oficina en ambos. */
export function enHorario(fecha, zona) {
  if (!zona) return false;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zona, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(fecha).map((x) => [x.type, x.value]));
  const m = Number(p.hour) * 60 + Number(p.minute);
  return !['Sat', 'Sun'].includes(p.weekday) && m >= 570 && m < 960;
}
export const diaLocal = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(d);
