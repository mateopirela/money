import test from 'node:test';
import assert from 'node:assert/strict';
import { montar } from './ayuda.js';
import { e164 } from '../src/nucleo/util.js';
import { validar, reservar, completar } from '../src/nucleo/ia.js';
import { tick } from '../src/nucleo/rutinas.js';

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
