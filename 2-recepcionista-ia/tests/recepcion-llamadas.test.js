import test from 'node:test';
import assert from 'node:assert/strict';
import { montarLinea, PERFIL } from './recepcion-ayuda.js';
import { tick } from '../src/nucleo/rutinas.js';
import { reservar, completar } from '../src/nucleo/ia.js';
import * as captacion from '../src/captacion/index.js';

const evento = (event_type, payload, event_id = `evt_${event_type}_${payload.call_id ?? payload.body}`) => ({ event_type, event_id, agent_id: 'a', created_at: '2026-12-28T18:00:00Z', payload });
const TURNOS = [{ role: 'assistant', text: 'Hi' }, { role: 'human', text: 'My pipe burst' }];

test('webhook: firma, línea desconocida y repetidos', async () => {
  const p = await montarLinea(); const { id } = await p.crearLinea(), otra = await p.crearLinea();
  const e = evento('call.received', { call_id: 'c1', from_number: '+18135550150' });
  assert.equal((await p.enviar(id, e, { firma: 'f'.repeat(64) })).estado, 401);
  assert.equal((await p.enviar(id, e, { firma: '' })).estado, 401);
  assert.equal((await p.enviar('lin_no', e)).estado, 404);
  assert.equal((await p.sql('select * from eventos_externos')).length, 0);
  assert.equal((await p.enviar(id, e, { prefijo: 'sha256=' })).estado, 200);
  assert.equal(JSON.parse((await p.enviar(id, e)).cuerpo).duplicate, true);
  assert.equal((await p.sql('select * from llamadas')).length, 1);
  assert.equal(p.f.correos.length, 1); // primera llamada: el dueño lo sabe una vez
  await p.enviar(id, evento('call.received', { call_id: 'c2', from_number: '+18135550151' }));
  assert.equal(p.f.correos.length, 1);
  const { hmac } = await import('../src/nucleo/util.js'), { secretoLinea } = await import('../src/recepcion/comun.js');
  assert.equal((await p.enviar(id, e, { firma: hmac(secretoLinea(p.ctx, otra.id), JSON.stringify(e)) })).estado, 401); // el secreto de otra línea no vale
  await p.cerrar();
});

test('webhook: si procesar falla no se pierde y la rutina lo repite', async () => {
  const p = await montarLinea(); const { id } = await p.crearLinea();
  const encargar = p.ctx.encargar; p.ctx.encargar = async () => { throw new Error('caída'); };
  assert.equal((await p.enviar(id, evento('call.completed', { call_id: 'c1', from_number: '+18135550150', duration_seconds: 65, transcript: TURNOS }))).estado, 200);
  assert.equal((await p.sql('select estado from eventos_externos'))[0].estado, 'error');
  p.ctx.encargar = encargar; p.avanzar(3);
  await tick(p.ctx, { solo: 'procesar-eventos' });
  assert.equal((await p.sql('select estado from eventos_externos'))[0].estado, 'procesado');
  assert.equal((await p.sql('select * from tareas_agente')).length, 1);
  await p.cerrar();
});

test('urgencia: responde a tiempo aunque el SMS se cuelgue, y la bandeja lo reintenta', async () => {
  const p = await montarLinea(); const { id } = await p.crearLinea();
  p.f.smsFalla = () => new Promise(() => {});
  const t0 = Date.now();
  const args = { problem: 'Burst pipe in kitchen', name: 'Jane', phone: '813 555 0160', address: '12 Oak St' };
  const r = await p.usar(id, 'report_emergency', args, { inv: 'x1' });
  assert.ok(Date.now() - t0 < 2500);
  assert.deepEqual([r.ok, r.data.saved, r.data.alert_status, r.data.transfer_available], [true, true, 'queued', true]);
  assert.deepEqual(await p.usar(id, 'report_emergency', args, { inv: 'x1' }), r); // misma invocación, mismo resultado
  assert.equal((await p.sql('select * from recados')).length, 1);
  assert.match(p.f.correos[0].subject, /^URGENT: Burst pipe/);
  p.f.smsFalla = null; p.avanzar(4);
  await tick(p.ctx, { solo: 'enviar-avisos' });
  assert.equal(p.f.sms.length, 1); assert.equal(p.f.sms[0].to_number, '+18135550101');
  assert.match(p.f.sms[0].body, /URGENT: Burst pipe.*\nJane, \+18135550160\n12 Oak St\nReply 1/);
  p.f.smsFalla = () => ({ estado: 500 });
  assert.equal((await p.usar(id, 'report_emergency', { problem: 'Sewage' })).data.saved, true); // con datos mínimos también vale
  const [ultimo] = await p.sql(`select telefono from recados where motivo='Sewage'`);
  assert.equal(ultimo.telefono, '+18135550150');
  await p.cerrar();
});

test('cita: consentimiento para el SMS, estado honesto y cancelación solo desde su número', async () => {
  const p = await montarLinea(); const { id, clienteId } = await p.crearLinea();
  const v = (await p.usar(id, 'find_appointment_windows', { preferred_day: 'tomorrow' })).data;
  assert.equal(v.today, 'Monday, December 28'); assert.equal(v.windows[0].when, 'Tuesday, December 29, between 8 AM and 10 AM');
  const base = { window_id: v.windows[0].window_id, name: 'Jane', phone: '8135550160', address: '12 Oak St, Tampa 33602', service: 'Clogged drain' };
  assert.equal((await p.usar(id, 'request_appointment', { ...base, phone: '12' })).data.reason, 'phone_not_valid_ask_again');
  const r = await p.usar(id, 'request_appointment', base);
  assert.equal(r.data.status, 'requested_office_will_confirm');
  assert.ok(p.f.sms.every((m) => m.to_number === '+18135550101')); // sin consentimiento, solo al dueño
  assert.equal((await p.usar(id, 'request_appointment', { ...base, phone: '8135550161' }, { call: 'c9' })).data.reason, 'window_just_taken');
  await p.usar(id, 'request_appointment', { ...base, window_id: v.windows[1].window_id, text_consent: true }, { call: 'c2' });
  assert.equal(p.f.sms.filter((m) => m.to_number === '+18135550160').length, 1);
  assert.match(p.f.sms.find((m) => m.to_number === '+18135550160').body, /office will confirm.*STOP/);

  assert.equal((await p.usar(id, 'find_my_appointment', {}, { de: '+18135550199' })).data.found, false);
  assert.equal((await p.usar(id, 'find_my_appointment', {}, { de: '+18135550100' })).data.reason, 'caller_number_not_available'); // número del negocio por el desvío
  const mias = (await p.usar(id, 'find_my_appointment', {}, { de: '+18135550160' })).data.appointments;
  assert.equal(mias.length, 2); assert.equal(mias[0].address, undefined);
  assert.equal((await p.usar(id, 'cancel_my_appointment', { appointment_id: mias[0].appointment_id }, { de: '+18135550199' })).data.cancelled, false);
  assert.equal((await p.usar(id, 'cancel_my_appointment', { appointment_id: mias[0].appointment_id }, { de: '+18135550160' })).data.cancelled, true);
  assert.equal((await p.sql(`select * from citas where cliente_id=$1 and estado='cancelada'`, [clienteId])).length, 1);
  assert.equal((await p.usar(id, 'check_service_area', { zip: '33602' })).data.status, 'listed');
  assert.equal((await p.usar(id, 'check_service_area', { city: 'Miami' })).data.status, 'not_listed');
  assert.equal((await p.usar(id, 'no_existe')).error.code, 'not_found');
  await p.cerrar();
});

test('sondeo: ejecuta consultas y nunca efectos', async () => {
  const p = await montarLinea(); const { id } = await p.crearLinea();
  const sonda = async (ability, runs_handler) => JSON.parse((await p.enviar(id, { event_type: 'ability.probe', invocation_id: 'p', ability, runs_handler, arguments: { problem: 'x' } })).cuerpo);
  assert.equal((await sonda('find_appointment_windows', true)).data.windows.length, 3);
  assert.deepEqual(await sonda('report_emergency', true), { ok: true, data: {} });
  assert.equal((await sonda('otra', false)).ok, false);
  assert.equal((await p.sql('select 1 as x from recados union all select 1 from eventos_externos')).length, 0);
  await p.cerrar();
});

test('SMS entrantes: el dueño cierra con 1, STOP y START, y un cliente que escribe', async () => {
  const p = await montarLinea(); const { id } = await p.crearLinea();
  await p.usar(id, 'report_emergency', { problem: 'Leak', name: 'Ann' });
  const texto = (body, de, n) => p.enviar(id, evento('sms.received', { from_number: de, to_number: '+18135551001', body }, `s${n}`));
  await texto('1', '+18135550101', 1); await texto('1', '+18135550101', 1);
  assert.equal((await p.sql('select atendido from recados'))[0].atendido, true);
  assert.match(p.f.sms.at(-1).body, /Marked as handled: Ann/);
  await texto('STOP', '+18135550160', 2);
  assert.equal((await p.sql('select motivo from supresion'))[0].motivo, 'sms_stop');
  await texto('start', '+18135550160', 3);
  assert.equal((await p.sql('select * from supresion')).length, 0);
  await texto('Running late', '+18135550160', 4);
  assert.match(p.f.correos.at(-1).text, /Running late/);
  await p.cerrar();
});

test('cierre: transcripción por rutina, auditoría y urgencia perdida que llega al dueño', async () => {
  const p = await montarLinea(); const { id } = await p.crearLinea();
  await p.enviar(id, evento('call.completed', { call_id: 'c1', from_number: '+18135550150', duration_seconds: 65 }));
  assert.equal((await p.sql('select * from tareas_agente')).length, 0);
  p.f.transcripciones.c1 = { status: 'completed', duration: 65, transcript: TURNOS }; p.avanzar(5);
  await tick(p.ctx, { solo: 'cerrar-llamadas' });
  const [ll] = await p.sql('select * from llamadas');
  assert.deepEqual(ll.transcripcion[1], { quien: 'caller', texto: 'My pipe burst' }); assert.equal(ll.resultado, 'sin_datos');
  const [t] = await reservar(p.ctx, { rol: 'auditor_llamadas' });
  assert.equal(t.entrada.transcripcion.length, 2); assert.match(t.entrada.datos_publicados.rates, /\$89/);
  const r = { resumen: 'Burst pipe, nobody alerted.', resultado: 'urgencia', emergencia_perdida: true, pendiente: 'Burst pipe, call back', preguntas_sugeridas: ['Do you work weekends?'],
    banderas: [{ tipo: 'missed_emergency', gravedad: 'alta', detalle: '"my pipe burst"' }] };
  await completar(p.ctx, t.id, r, 'prueba');
  await p.ctx.roles.auditor_llamadas.aplicar(p.ctx, t, r); // repetir no duplica
  assert.equal(p.f.sms.filter((m) => /^URGENT/.test(m.body)).length, 1);
  assert.equal((await p.ctx.ajuste('alertas_calidad')).length, 1);
  assert.equal((await p.sql('select resumen from llamadas'))[0].resumen, 'Burst pipe, nobody alerted.');
  p.f.listaLlamadas = [{ id: 'c7', direction: 'inbound', status: 'completed', from_number: '+18135550151', duration: 30, started_at: '2026-12-28T17:00:00Z' }, { id: 'c8', direction: 'outbound', status: 'completed' }];
  await tick(p.ctx, { solo: 'conciliar-llamadas' });
  assert.deepEqual((await p.sql('select id from llamadas order by id')).map((x) => x.id), ['c1', 'c7']); // aviso perdido, recuperado
  await p.cerrar();
});

test('demo: sin citas, códigos limitados y ningún SMS', async () => {
  const p = await montarLinea(); const { id } = await p.crearLinea({ tipo: 'demo' });
  assert.equal((await p.usar(id, 'request_appointment')).error.code, 'not_found');
  assert.equal((await p.usar(id, 'load_demo', { code: '12' })).data.reason, 'code_must_have_six_digits');
  if (captacion.leadPorCodigo && captacion.registrarInteres) {
    await p.sql(`insert into leads (id, clave, empresa, codigo_demo, estado, perfil_demo, email) values ('lead_1','a','Sample HVAC','123456','calificado',$1,'secret@example.com')`, [JSON.stringify({ ...PERFIL, nombre: 'Sample HVAC' })]);
    const r = await p.usar(id, 'load_demo', { code: '123-456' }, { call: 'd1' });
    assert.equal(r.data.found, true); assert.match(r.data.business, /Sample HVAC/); assert.doesNotMatch(JSON.stringify(r), /secret@/);
    assert.equal((await p.usar(id, 'register_interest', { email: 'a@example.com', email_consent: false }, { call: 'd1' })).data.saved, false);
    assert.equal((await p.usar(id, 'register_interest', { email: 'a@example.com', email_consent: true }, { call: 'd1' })).ok, true);
  }
  let ultimo; for (let i = 0; i < 7; i++) ultimo = await p.usar(id, 'load_demo', { code: `00000${i}` }, { call: 'd2' });
  assert.equal(ultimo.data.reason, 'too_many_attempts');
  assert.equal(p.f.sms.length, 0);
  await p.cerrar();
});

test('llamadas sin transcripción no tapan a las demás', async () => {
  const p = await montarLinea(), l = await p.crearLinea();
  await p.sql(`insert into llamadas (id,linea_id,cliente_id,duracion_s,estado,creado,inicio) select 'v'||g,$1,$2,8,'completada',$3,$3 from generate_series(1,40) g`, [l.id, l.clienteId, p.ctx.ahora()]);
  p.avanzar(5); await p.enviar(l.id, { event_type: 'call.completed', event_id: 'z', payload: { call_id: 'buena', from_number: '+18135550150', duration_seconds: 90, status: 'completed' } });
  p.f.transcripciones.buena = { status: 'completed', duration_seconds: 90, transcript: [{ role: 'user', text: 'burst pipe' }] };
  for (let i = 0; i < 2; i++) { p.avanzar(5); await tick(p.ctx, { solo: 'cerrar-llamadas', forzar: true }); }
  assert.ok((await p.sql(`select transcripcion from llamadas where id='buena'`))[0].transcripcion);
  await p.cerrar();
});

test('mover una cita copia los datos de la anterior', async () => {
  const p = await montarLinea(), l = await p.crearLinea(), de = '+18135550150';
  const usar = async (n, a) => { const r = await p.usar(l.id, n, a, { de }); return r.data ?? r; };
  const v = (await usar('find_appointment_windows', {})).windows;
  await usar('request_appointment', { window_id: v[0].window_id, name: 'Alex', phone: de, address: '1 Main St, Tampa', service: 'Leak' });
  const { appointments: [a], today } = await usar('find_my_appointment', {});
  assert.ok(today);
  assert.equal((await usar('request_appointment', { window_id: v[1].window_id, service: 'Leak', moving_appointment_id: a.appointment_id })).saved, true);
  assert.deepEqual((await p.sql('select nombre, direccion from citas')).map((x) => x.direccion), ['1 Main St, Tampa', '1 Main St, Tampa']);
  assert.equal((await usar('request_appointment', { window_id: v[1].window_id, service: 'x' })).saved, false);
  await p.cerrar();
});
