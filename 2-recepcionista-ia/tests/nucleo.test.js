import test from 'node:test';
import assert from 'node:assert/strict';
import { montar } from './ayuda.js';
import { e164 } from '../src/nucleo/util.js';
import { encargar, resolverConClaude, validar, reservar, completar } from '../src/nucleo/ia.js';
import { tick } from '../src/nucleo/rutinas.js';
import { avisar, enviarPendientes } from '../src/nucleo/avisos.js';

test('treg: tope, idempotencia, etiqueta y registro de gasto', async () => {
  const p = await montar({ env: { TREG_TOPE_DIARIO_USD: '4' }, respuestas: { 'agentline.numbers.buy': { json: { id: 'num_1' }, coste: 3 } } });
  const o = { metodo: 'POST', datos: {}, maxUsd: 3, clienteId: 'cli_1', idem: 'k1' };
  await assert.rejects(p.ctx.treg.llamar('agentline.numbers.buy', { ...o, idem: undefined }), { codigo: 'sin_idem' });
  assert.equal((await p.ctx.treg.llamar('agentline.numbers.buy', o)).costeUsd, 3);
  const c = p.peticiones[0].cabeceras;
  assert.equal(c['X-Treg-Route-Max-Cost'], '3'); assert.equal(c['Idempotency-Key'], 'k1'); assert.match(c['X-Treg-Meta'], /customer=cli_1/);
  await assert.rejects(p.ctx.treg.llamar('agentline.numbers.buy', { ...o, idem: 'k2' }), { codigo: 'tope_diario' });
  assert.equal(p.peticiones.length, 1);
  await p.cerrar();
});

test('treg: la IA no puede iniciar llamadas', async () => {
  const p = await montar();
  await assert.rejects(p.ctx.treg.llamar('agentline.calls.create', { metodo: 'POST' }), { codigo: 'prohibida' });
  assert.equal(p.peticiones.length, 0);
  await p.cerrar();
});

test('avisos: no duplica y reintenta tras un fallo temporal', async () => {
  let n = 0;
  const p = await montar({ respuestas: { 'POST api.resend.com/emails': () => (++n === 1 ? { estado: 500 } : { json: { id: 'e1' } }) } });
  const a = { clave: 'x', canal: 'email', para: 'a@b.com', asunto: 'A', texto: 'T' };
  assert.equal((await p.ctx.avisar(a)).enviado, false);
  assert.deepEqual(await p.ctx.avisar(a), { repetido: true });
  p.avanzar(5);
  assert.equal((await tick(p.ctx, { solo: 'enviar-avisos' }))['enviar-avisos'].enviados, 1);
  assert.equal(n, 2);
  await p.cerrar();
});

test('tareas: una reserva cada una, valida el resultado y lo aplica una vez', async () => {
  const p = await montar(); let aplicadas = 0;
  p.ctx.roles.prueba = { esquema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false }, aplicar: async () => { aplicadas++; } };
  const id = await p.ctx.encargar({ rol: 'prueba', clave: 'a', entrada: {} });
  assert.equal(await p.ctx.encargar({ rol: 'prueba', clave: 'a', entrada: {} }), null);
  assert.equal((await reservar(p.ctx)).length, 1);
  assert.equal((await reservar(p.ctx)).length, 0);
  await assert.rejects(completar(p.ctx, id, { ok: 'sí' }, 'yo'), /no válido/);
  await completar(p.ctx, id, { ok: true }, 'yo');
  await completar(p.ctx, id, { ok: true }, 'yo');
  assert.equal(aplicadas, 1);
  await p.cerrar();
});

test('utilidades', () => {
  assert.equal(e164('(813) 555-0142'), '+18135550142');
  assert.equal(e164('123'), null);
  assert.equal(validar({ type: 'integer' }, 1.5) !== null, true);
});

test('SMS: el 409 de un número nuevo se espera, no agota los intentos', async () => {
  let n = 0;
  const p = await montar({ respuestas: { 'agentline.messages.send': () => (++n < 9 ? { estado: 409, json: { error: 'new_number' } } : { json: { id: 'm1' } }) } });
  await p.ctx.db.filas(`insert into clientes (id, nombre_negocio, email, estado) values ('cli_9','A','a@example.com','activo')`);
  await p.ctx.db.filas(`insert into lineas (id, tipo, cliente_id, estado, agente_id, numero) values ('lin_9','cliente','cli_9','activa','ag_9','+18135550100')`);
  await avisar(p.ctx, { clave: 'u1', canal: 'sms', para: '+18135550111', texto: 'x', clienteId: 'cli_9', urgente: true });
  for (let i = 0; i < 9; i++) { p.avanzar(11); await enviarPendientes(p.ctx); }
  assert.equal((await p.ctx.db.una(`select estado from avisos where clave='u1'`)).estado, 'enviado');
  await p.cerrar();
});

test('una caída de Claude no gasta los intentos de la tarea', async () => {
  const p = await montar({ claude: { beta: { messages: { create: async () => { throw Object.assign(new Error('overloaded'), { status: 529 }); } } } } });
  await encargar(p.ctx, { rol: 'auditor_llamadas', clave: 'x', entrada: {} });
  for (let i = 0; i < 6; i++) await assert.rejects(resolverConClaude(p.ctx), /Claude no disponible/);
  assert.deepEqual((await p.ctx.db.filas('select estado, intentos from tareas_agente')), [{ estado: 'pendiente', intentos: 0 }]);
  await p.cerrar();
});

test('treg: el crédito y la renovación de quien paga no gastan el tope diario', async () => {
  const p = await montar({ env: { TREG_TOPE_DIARIO_USD: '4' }, respuestas: { 'agentline.numbers.inbound_credit.add': { json: {}, coste: 5 }, 'agentline.numbers.renew': { json: {}, coste: 3 }, 'agentline.numbers.buy': { json: {}, coste: 3 } } });
  const pagar = (h, o) => p.ctx.treg.llamar(h, { metodo: 'POST', maxUsd: 5, clienteId: 'cli_1', datos: {}, ...o });
  await pagar('agentline.numbers.inbound_credit.add', { idem: 'a', esencial: true });
  await pagar('agentline.numbers.renew', { idem: 'b', maxUsd: 3, critico: true });
  await pagar('agentline.numbers.buy', { idem: 'c', maxUsd: 3 });
  await assert.rejects(pagar('agentline.numbers.buy', { idem: 'd', maxUsd: 3 }), { codigo: 'tope_diario' });
  await p.cerrar();
});
