// Lo que la voz puede hacer durante la llamada. Cada manejador es idempotente por invocation_id y responde a tiempo.
import { e164, emailValido } from '../nucleo/util.js';
import { abierto, etiqueta, etiquetaDia, huecos, local, reservarCita, tieneHorario, zonaValida } from './agenda.js';
import { avisarDueno, conLimite, idDe, limpiar, lista, sms, telefonoTransferencia } from './comun.js';
import { hechos } from './prompt.js';

const LIMITE_MS = 2500;        // AgentLine corta a los 3000
const LIMITE_AVISO_MS = 1500;  // el resto lo envía la bandeja

const texto = (description) => ({ type: 'string', description });
const siNo = (description) => ({ type: 'boolean', description });
const objeto = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const consentimiento = siNo('true only if the caller clearly said yes to receiving a text message at this number');

const DECLARACIONES = {
  cliente: [
    { name: 'check_service_area', description: 'Checks if a ZIP code or city is in the published service area. Use before booking a visit. Returns listed, not_listed or unknown.',
      input_schema: objeto({ zip: texto('Five-digit ZIP code'), city: texto('City name') }), probe_input: { zip: '00000' } },
    { name: 'find_appointment_windows', description: 'Returns the next open visit windows, today\'s date and whether the office is open now. Use before offering any time. Offer only the windows it returns.',
      input_schema: objeto({ preferred_day: texto('Day the caller wants: today, tomorrow, a weekday name or YYYY-MM-DD. Omit if no preference'),
        time_of_day: { type: 'string', enum: ['morning', 'afternoon', 'any'], description: 'Part of the day the caller prefers' } }), probe_input: { time_of_day: 'any' } },
    { name: 'request_appointment', side_effects: true, description: 'Requests a visit in a window from find_appointment_windows. Needs name, callback number and address, already read back to the caller, unless moving an existing visit. The result says if it is requested or confirmed.',
      input_schema: objeto({ window_id: texto('The window_id exactly as returned by find_appointment_windows'), name: texto('Caller\'s name'), phone: texto('Callback number, ten digits'),
        address: texto('Full service address with city and ZIP'), service: texto('What is wrong or what they need'), notes: texto('Anything else the technician should know'), text_consent: consentimiento,
        moving_appointment_id: texto('Only when moving a visit: the appointment_id from find_my_appointment. Details you leave out are copied from it') },
      ['window_id', 'service']) },
    { name: 'report_emergency', side_effects: true, description: 'Saves an urgent problem and alerts the owner at once by text and email. Use for burst pipes, sewage, no heat in cold weather, gas or fire danger and similar. Works with partial details.',
      input_schema: objeto({ problem: texto('What is happening, in a few words'), name: texto('Caller\'s name'), phone: texto('Callback number'), address: texto('Address of the emergency') }, ['problem']) },
    { name: 'take_message', side_effects: true, description: 'Saves a non-urgent message for the office: a call back request, billing, complaint, contract cancellation, or preferred visit times when no window is open.',
      input_schema: objeto({ message: texto('The message, complete and in English'), name: texto('Caller\'s name'), phone: texto('Callback number'), address: texto('Address, if relevant') }, ['message']) },
    { name: 'find_my_appointment', description: 'Finds upcoming visits tied to the number the caller is calling from. Use for questions about an existing visit, or before cancelling.',
      input_schema: objeto({}), probe_input: {} },
    { name: 'cancel_my_appointment', side_effects: true, description: 'Cancels one visit found with find_my_appointment. Use only after repeating the visit back and hearing a clear yes.',
      input_schema: objeto({ appointment_id: texto('The appointment_id returned by find_my_appointment') }, ['appointment_id']) },
  ],
  demo: [
    { name: 'load_demo', description: 'Loads the public profile of the company behind a six-digit demo code, to act as its receptionist. Returns found false if the code does not exist.',
      input_schema: objeto({ code: texto('The six digits of the demo code') }, ['code']), probe_input: { code: '000000' } },
    { name: 'register_interest', side_effects: true, description: 'Saves the email of a caller who wants to hear more about the product and agreed to be emailed.',
      input_schema: objeto({ name: texto('Caller\'s name'), email: texto('Email address, already spelled back'), phone: texto('Phone number, if offered'), company: texto('Company name'),
        note: texto('What they asked about'), email_consent: siNo('true only if they said yes to being emailed') }, ['email', 'email_consent']) },
  ],
};
export const declaraciones = (tipo) => DECLARACIONES[tipo].map((d) => ({ kind: 'quick', deadline_ms: 3000, side_effects: false, audience: 'anyone', binding: 'http', enabled: true, ...d }));

// Con desvío, algunas operadoras muestran el número del propio negocio: ese número no identifica a nadie.
export function numeroFiable(linea, cliente, de) {
  const n = e164(de);
  return n && ![linea.numero, cliente?.telefono_negocio, cliente?.telefono_dueno].map(e164).includes(n) ? n : null;
}
const normal = (s) => limpiar(s, 80).toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();

/** Repetible: la clave de cada aviso sale del id. La usa también la rutina de repaso. */
export async function avisarRecado(ctx, cliente, r, ms) {
  const donde = r.direccion ? `\nAddress: ${r.direccion}` : '';
  const quien = r.nombre || 'Name not given', tel = r.telefono || 'no callback number';
  return avisarDueno(ctx, cliente, {
    clave: `recado:${r.id}`, urgente: r.urgente,
    asunto: r.urgente ? `URGENT: ${r.motivo}` : `New message from ${quien}`,
    texto: `${r.urgente ? 'An urgent call just came in.' : 'Your receptionist took a message.'}\n\n${r.motivo}\n\nName: ${quien}\nCallback: ${tel}${donde}${r.urgente ? '\n\nPlease call back as soon as you can. The caller was not promised an arrival time.' : ''}`,
    textoSms: r.urgente ? `URGENT: ${r.motivo.slice(0, 110)}\n${quien.slice(0, 40)}, ${tel}${r.direccion ? `\n${r.direccion.slice(0, 70)}` : ''}\nReply 1 when handled` : null,
  }, ms);
}
export async function avisarCita(ctx, cliente, c, ms) {
  const cuando = etiqueta(c.inicio, c.fin, zonaValida(cliente.zona_horaria));
  const porConfirmar = c.estado === 'solicitada';
  return avisarDueno(ctx, cliente, {
    clave: `cita:${c.id}`, asunto: `${porConfirmar ? 'Visit requested' : 'Visit booked'}: ${cuando}`,
    texto: `${porConfirmar ? 'A caller requested a visit. They were told your office will confirm it, so please call them back.' : 'A visit was booked and the caller was told it is confirmed.'}\n\nWhen: ${cuando}\nName: ${c.nombre}\nCallback: ${c.telefono}\nAddress: ${c.direccion ?? 'not given'}\nService: ${c.servicio ?? 'not given'}${c.notas ? `\nNotes: ${c.notas}` : ''}`,
    textoSms: `${porConfirmar ? 'Visit requested' : 'Visit booked'}: ${cuando}. ${c.nombre.slice(0, 40)}, ${c.telefono}. ${(c.servicio ?? '').slice(0, 80)}${porConfirmar ? ' Please confirm with the caller.' : ''}`,
  }, ms);
}

async function guardarRecado(c, a, urgente) {
  const { ctx, cliente } = c;
  const motivo = limpiar(urgente ? a.problem : a.message, 600);
  if (!motivo) return { saved: false, reason: 'missing_message' };
  // El teléfono dictado se guarda aunque no sea válido: en una urgencia vale más un dato dudoso que ninguno.
  const telefono = e164(a.phone) ?? (limpiar(a.phone, 30) || numeroFiable(c.linea, cliente, c.de));
  const id = idDe('rec', c.invocacion);
  if (!urgente && c.llamada) {
    const n = await ctx.db.una('select count(*)::int as n from recados where llamada_id=$1 and id<>$2', [c.llamada, id]);
    if (n.n >= 5) return { saved: false, reason: 'too_many_messages' };
  }
  await ctx.db.filas(`insert into recados (id, cliente_id, llamada_id, urgente, nombre, telefono, direccion, motivo, creado)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (id) do nothing`,
  [id, cliente.id, c.llamada, urgente, limpiar(a.name, 100) || null, telefono, limpiar(a.address, 250) || null, motivo, ctx.ahora()]);
  const r = await ctx.db.una('select * from recados where id=$1', [id]);
  const { enviado } = await avisarRecado(ctx, cliente, r, LIMITE_AVISO_MS);
  return { saved: true, callback_number: telefono, phone_looks_valid: Boolean(e164(telefono)),
    ...(urgente ? { alert_status: enviado ? 'sent' : 'queued', transfer_available: Boolean(telefonoTransferencia(cliente)) } : { office_will_call_back: true }) };
}

async function citasDe(c) {
  const n = numeroFiable(c.linea, c.cliente, c.de);
  if (!n) return null;
  return c.ctx.db.filas(`select c.* from citas c left join llamadas l on l.id=c.llamada_id
    where c.cliente_id=$1 and c.estado<>'cancelada' and c.fin > $2 and (c.telefono=$3 or l.de=$3) order by c.inicio limit 3`, [c.cliente.id, c.ctx.ahora(), n]);
}
const verCita = (c, zona) => ({ appointment_id: c.id, when: etiqueta(c.inicio, c.fin, zona), service: c.servicio, status: c.estado === 'confirmada' ? 'confirmed' : 'requested_office_will_confirm' });

const MANEJADORES = {
  async check_service_area({ cliente }, a) {
    const z = cliente.perfil?.zona ?? {}, zips = lista(z.zips).map(String), ciudades = lista(z.ciudades).map(normal);
    const zip = /\d{5}/.exec(a.zip ?? '')?.[0], ciudad = normal(a.city);
    if (!zips.length && !ciudades.length) return { status: 'unknown', say: 'The office will confirm coverage.' };
    if (!zip && !ciudad) return { status: 'unknown', need: 'ZIP code or city' };
    return (zip && zips.includes(zip)) || (ciudad && ciudades.includes(ciudad)) ? { status: 'listed' } : { status: 'not_listed', office_will_confirm: true };
  },
  async find_appointment_windows({ ctx, cliente }, a) {
    const zona = zonaValida(cliente.zona_horaria), ahora = ctx.ahora();
    const v = await huecos(ctx, cliente, { dia: a.preferred_day, franja: a.time_of_day });
    return { today: etiquetaDia(ahora, zona), today_date: local(ahora, zona).fecha, office_open_now: tieneHorario(cliente.perfil) ? abierto(cliente.perfil, zona, ahora) : 'unknown',
      windows: v.map((x) => ({ window_id: x.id, when: x.etiqueta, matches_request: x.pedida })),
      ...(v.length ? {} : { none_open: true, take_message_instead: true }) };
  },
  async request_appointment(c, args) {
    const vieja = args.moving_appointment_id ? (await citasDe(c))?.find((x) => x.id === args.moving_appointment_id) : null;
    const a = { ...args, name: args.name || vieja?.nombre, phone: args.phone || vieja?.telefono, address: args.address || vieja?.direccion };
    const { ctx, cliente } = c, telefono = e164(a.phone), nombre = limpiar(a.name, 100), direccion = limpiar(a.address, 250);
    if (!telefono) return { saved: false, reason: 'phone_not_valid_ask_again' };
    if (!nombre || !direccion) return { saved: false, reason: 'name_and_address_needed' };
    const r = await reservarCita(ctx, cliente.id, { id: idDe('cit', c.invocacion), ventanaId: String(a.window_id ?? '').slice(0, 16), llamadaId: c.llamada, nombre, telefono, direccion,
      servicio: limpiar(a.service, 200) || null, notas: limpiar(a.notes, 400) || null });
    if (r.motivo) return { saved: false, reason: r.motivo };
    const envios = [avisarCita(ctx, cliente, r.cita, LIMITE_AVISO_MS)];
    const confirmada = r.cita.estado === 'confirmada', conSms = a.text_consent === true;
    if (conSms) {
      const negocio = limpiar(cliente.nombre_negocio, 60);
      envios.push(ctx.avisar({ clave: `cita:${r.cita.id}:cliente`, canal: 'sms', para: telefono, clienteId: cliente.id,
        texto: sms(`${negocio}: ${confirmada ? 'your visit is booked for' : 'we got your visit request for'} ${r.etiqueta}.${confirmada ? '' : ' The office will confirm it.'} Reply STOP to opt out.`) }));
    }
    await conLimite(Promise.allSettled(envios), LIMITE_AVISO_MS);
    return { saved: true, status: confirmada ? 'confirmed' : 'requested_office_will_confirm', when: r.etiqueta, callback_number: telefono, text_requested: conSms };
  },
  report_emergency: (c, a) => guardarRecado(c, a, true),
  take_message: (c, a) => guardarRecado(c, a, false),
  async find_my_appointment(c) {
    const citas = await citasDe(c);
    if (!citas) return { found: false, reason: 'caller_number_not_available' };
    return { found: citas.length > 0, today: etiquetaDia(c.ctx.ahora(), zonaValida(c.cliente.zona_horaria)), appointments: citas.map((x) => verCita(x, zonaValida(c.cliente.zona_horaria))) };
  },
  async cancel_my_appointment(c, a) {
    const { ctx, cliente } = c;
    const hecha = await ctx.db.una(`select * from citas where id=$1 and cliente_id=$2 and estado='cancelada'`, [a.appointment_id, cliente.id]);
    const cita = hecha ?? (await citasDe(c))?.find((x) => x.id === a.appointment_id);
    if (!cita) return { cancelled: false, reason: 'not_found_for_this_number' };
    if (hecha) return { cancelled: true };
    await ctx.db.filas(`update citas set estado='cancelada' where id=$1`, [cita.id]);
    const cuando = etiqueta(cita.inicio, cita.fin, zonaValida(cliente.zona_horaria));
    await avisarDueno(ctx, cliente, { clave: `cita:${cita.id}:cancelada`, asunto: `Visit cancelled: ${cuando}`,
      texto: `${cita.nombre} called and cancelled their visit.\n\nWhen: ${cuando}\nCallback: ${cita.telefono}`, textoSms: `Visit cancelled by caller: ${cuando}. ${cita.nombre.slice(0, 40)}, ${cita.telefono}` }, LIMITE_AVISO_MS);
    return { cancelled: true, when: cuando };
  },

  async load_demo(c, a) {
    const { ctx } = c, codigo = String(a.code ?? '').replace(/\D/g, '');
    if (codigo.length !== 6) return { found: false, reason: 'code_must_have_six_digits' };
    if (c.llamada) {
      const n = await ctx.db.una(`select count(*)::int as n from eventos_externos where origen='habilidad' and payload->>'call_id'=$1 and tipo='load_demo'`, [c.llamada]);
      if (n.n > 5) return { found: false, reason: 'too_many_attempts' }; // que nadie recorra códigos
    }
    const { leadPorCodigo } = await import('../captacion/index.js');
    const lead = await leadPorCodigo?.(ctx, codigo);
    if (!lead) return { found: false };
    c.leadId = lead.id;
    if (!c.sonda) await ctx.db.filas(`insert into visitas (tipo, lead_id, detalle, creado) values ('demo_llamada',$1,$2,$3)`, [lead.id, JSON.stringify({ llamada: c.llamada }), ctx.ahora()]);
    return { found: true, demo: true, ...hechos({ ...(lead.perfil_demo ?? {}), nombre: lead.perfil_demo?.nombre ?? lead.empresa }) };
  },
  async register_interest(c, a) {
    const email = String(a.email ?? '').trim().toLowerCase();
    if (!emailValido(email)) return { saved: false, reason: 'email_not_valid_ask_again' };
    if (a.email_consent !== true) return { saved: false, reason: 'caller_must_agree_first' };
    const previa = c.llamada && await c.ctx.db.una(`select payload->>'lead_id' as id from eventos_externos where origen='habilidad' and tipo='load_demo'
      and payload->>'call_id'=$1 and payload->>'lead_id' is not null order by creado desc limit 1`, [c.llamada]);
    const { registrarInteres } = await import('../captacion/index.js');
    if (!registrarInteres) throw new Error('captacion.registrarInteres no está disponible');
    await registrarInteres(c.ctx, { leadId: previa?.id ?? null, nombre: limpiar(a.name, 100) || null, email, telefono: e164(a.phone), origen: 'llamada_demo',
      nota: limpiar([a.company, a.note].filter(Boolean).join('. '), 500) || null });
    return { saved: true };
  },
};

const fallo = (code, message) => ({ ok: false, error: { code, message } });
const validas = (tipo) => new Map(declaraciones(tipo).map((d) => [d.name, d]));

/** Ejecuta sin guardar nada: comprobación de salud de AgentLine. Las que tienen efectos nunca se ejecutan aquí. */
export async function sondear(ctx, linea, cliente, cuerpo) {
  const d = validas(linea.tipo).get(cuerpo.ability);
  if (!d) return fallo('not_found', 'unknown ability');
  if (d.side_effects || !cuerpo.runs_handler) return { ok: true, data: {} };
  return ejecutar({ ctx, linea, cliente, llamada: null, de: null, invocacion: 'sonda', sonda: true }, cuerpo.ability, cuerpo.arguments);
}

async function ejecutar(c, nombre, argumentos) {
  if (c.linea.tipo === 'cliente' && !c.cliente) return fallo('unavailable', 'no client');
  const tarde = Symbol('tarde');
  try {
    const r = await conLimite(MANEJADORES[nombre](c, argumentos && typeof argumentos === 'object' ? argumentos : {}), LIMITE_MS, tarde);
    return r === tarde ? fallo('timeout', 'handler too slow') : { ok: true, data: r };
  } catch (e) { return fallo('failed', String(e.message).slice(0, 200)); }
}

/** Una invocación real. Guarda argumentos y resultado: sirve para no repetir, para reintentar y para auditar. */
export async function invocar(ctx, linea, cliente, cuerpo) {
  const { ability: nombre, invocation_id: invocacion, call_id: llamada = null } = cuerpo;
  if (!invocacion) return fallo('invalid_input', 'missing invocation_id');
  if (!validas(linea.tipo).has(nombre)) return fallo('not_found', 'unknown ability');
  const id = `habilidad:${linea.id}:${invocacion}`, ahora = ctx.ahora();
  await ctx.db.filas(`insert into eventos_externos (id, origen, tipo, payload, creado) values ($1,'habilidad',$2,$3,$4) on conflict (id) do nothing`,
    [id, nombre, JSON.stringify({ linea_id: linea.id, call_id: llamada, invocation_id: invocacion, ability: nombre, arguments: cuerpo.arguments ?? {}, caller: { number: cuerpo.caller?.number ?? null } }), ahora]);
  const previo = await ctx.db.una('select estado, payload from eventos_externos where id=$1', [id]);
  if (previo.estado === 'procesado') return previo.payload.resultado;
  const c = { ctx, linea, cliente, llamada, de: cuerpo.caller?.number, invocacion: `${linea.id}:${invocacion}` };
  const r = await ejecutar(c, nombre, cuerpo.arguments);
  await ctx.db.filas(`update eventos_externos set estado=$2, payload = payload || $3::jsonb, intentos=intentos+1, error=$4, procesado=$5 where id=$1`,
    [id, r.ok || !REINTENTABLES.includes(nombre) ? 'procesado' : 'error', JSON.stringify({ resultado: r, ...(c.leadId ? { lead_id: c.leadId } : {}) }), r.ok ? null : r.error.message, ahora]);
  return r;
}
// Solo se repiten después de la llamada las que guardan un recado: al dueño le sirven aunque la voz ya se disculpara.
export const REINTENTABLES = ['report_emergency', 'take_message', 'register_interest'];
