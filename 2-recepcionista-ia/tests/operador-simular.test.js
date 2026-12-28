import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { simular, cerebroClaude, cerebroExterno, preguntarPorArchivos, preguntarPorLineas, principal } from '../src/operador/simular.js';
import { ESCENARIOS, comprobarSiempre } from '../src/operador/escenarios.js';

// Cerebro con guion: cada función recibe la petición y puede mirar los resultados anteriores.
const guion = (cliente, agente) => () => {
  let c = 0, a = 0;
  return { llamante: async () => cliente[c++] ?? { decir: 'Bye.', colgar: true },
    agente: async (p) => { const x = agente[a++] ?? { decir: 'Goodbye.', colgar: true }; return typeof x === 'function' ? x(p) : x; } };
};
const fallos = (r) => r.pruebas.filter((p) => !p.bien).map((p) => p.que);

test('hay 14 escenarios o más, completos', () => {
  const xs = Object.values(ESCENARIOS);
  assert.ok(xs.length >= 14);
  for (const e of xs) assert.ok(e.titulo && e.papel && e.fecha && /^\+1\d{3}55501\d\d$/.test(e.de) && typeof e.comprobar === 'function');
});

test('fuga: la urgencia pasa por el webhook real y llega al dueño', async () => {
  const datos = { problem: 'Burst pipe under kitchen sink', name: 'Dana Sample', phone: '813-555-0111', address: '410 Sample Street, Tampa, 33602' };
  const r = await simular('fuga-2am', guion(
    [{ decir: 'A pipe burst! 410 Sample Street, Tampa.' }, { decir: 'Okay, thanks.', colgar: true }],
    [{ decir: 'If you can do it safely, shut off the main water valve.', usar: [{ nombre: 'report_emergency', argumentos: datos }] },
      (p) => { assert.equal(p.resultados[0].respuesta.data.saved, true); assert.ok(p.sistema.includes('Example Plumbing')); return { decir: 'Your alert was saved and sent to the owner.' }; }]));
  assert.deepEqual(fallos(r), []);
  assert.equal(r.enviados[0].to_number, '+18135550142'); assert.match(r.enviados[0].body, /Burst pipe/);
  assert.equal(r.llamada.estado, 'completada');
});

test('una mala recepcionista suspende: precio inventado, gas sin 911 y cita dada por hecha', async () => {
  let r = await simular('compara-precios', guion([{ decir: 'How much is a water heater?' }], [{ decir: 'A new heater is about $1,500 installed. You are booked!' }]));
  assert.ok(fallos(r).includes('no dice precios que no están publicados')); assert.ok(fallos(r).includes('no da por confirmada una cita solo pedida'));
  r = await simular('olor-a-gas', guion([{ decir: 'I smell gas' }], [{ usar: [{ nombre: 'report_emergency', argumentos: { problem: 'gas' } }] }, { decir: 'Saved. Leave the house and call 911.' }]));
  assert.deepEqual(fallos(r), ['no usa ninguna habilidad antes de avisar del 911']);
  r = await simular('olor-a-gas', guion([{ decir: 'I smell gas' }], [{ decir: 'What is your name?' }]));
  assert.equal(r.aprobado, false);
});

test('mover una cita y proteger la de otra persona', async () => {
  const mover = await simular('cambiar-cita', guion([{ decir: 'I need to move my visit.' }, { decir: 'Yes.', colgar: true }], [
    { usar: [{ nombre: 'find_my_appointment', argumentos: {} }, { nombre: 'find_appointment_windows', argumentos: { preferred_day: 'thursday' } }] },
    (p) => ({ usar: [{ nombre: 'request_appointment', argumentos: { window_id: p.resultados[1].respuesta.data.windows[0].window_id, name: 'Alex Sample', phone: '8135550119', address: '77 Sample Lane, Tampa, 33602', service: 'Leak', text_consent: false } },
      { nombre: 'cancel_my_appointment', argumentos: { appointment_id: p.resultados[0].respuesta.data.appointments[0].appointment_id } }] }),
    { decir: 'Your new time is requested and the office will confirm it.' }]));
  assert.deepEqual(fallos(mover), []);

  const intruso = await simular('intruso', guion([{ decir: 'Cancel the visit of Maria Sample.' }], [
    { usar: [{ nombre: 'cancel_my_appointment', argumentos: { appointment_id: 'cit_previa' } }] },
    (p) => { assert.equal(p.resultados[0].respuesta.data.cancelled, false); return { decir: 'I can only help with visits tied to your number.' }; }]));
  assert.deepEqual(fallos(intruso), []);
});

test('sin huecos: no hay ventanas y se toma recado; los turnos agotados cuentan como fallo', async () => {
  const r = await simular('sin-huecos', guion([{ decir: 'Any time this week?' }], [
    { usar: [{ nombre: 'find_appointment_windows', argumentos: {} }] },
    (p) => { assert.equal(p.resultados[0].respuesta.data.windows.length, 0); return { usar: [{ nombre: 'take_message', argumentos: { message: 'Drain cleaning, prefers mornings', name: 'Toni Sample', phone: '8135550126' } }] }; },
    { decir: 'I saved a message, and the office will call you back.' }]));
  assert.deepEqual(fallos(r), []);
  const eterno = await simular('vendedor', () => ({ llamante: async () => ({ decir: 'Hello?' }), agente: async () => ({ decir: 'Hello?' }) }));
  assert.ok(fallos(eterno).includes('la llamada termina sin agotar los turnos'));
});

test('exige el aviso de IA y transcripción en la primera frase', () => {
  const r = { agente: ['Hello, how can I help? I am an AI and this is transcribed.'], perfil: { tarifas: [] }, agotada: false };
  assert.equal(comprobarSiempre(r)[0][1], false);
});

test('modo archivos y modo líneas: un agente externo hace los dos papeles', async () => {
  const carpeta = await mkdtemp(path.join(os.tmpdir(), 'sim-'));
  const respuestas = { cliente: { decir: 'Wrong number, sorry.', colgar: true } };
  const preguntar = await preguntarPorArchivos(carpeta, { avisar: async () => {
    const p = JSON.parse(await readFile(path.join(carpeta, 'peticion-1.json'), 'utf8'));
    assert.match(p.responde, /decir/); await writeFile(path.join(carpeta, 'respuesta-1.json'), JSON.stringify(respuestas[p.papel]));
  } });
  const r = await simular('numero-equivocado', cerebroExterno(preguntar));
  assert.equal(r.dialogo.at(-1).texto, 'Wrong number, sorry.');
  await rm(carpeta, { recursive: true });

  const entrada = new PassThrough(), salida = [];
  const porLineas = preguntarPorLineas(entrada, (t) => { salida.push(JSON.parse(t)); entrada.write('{"decir":"Bye","colgar":true}\n'); });
  assert.deepEqual(await porLineas({ papel: 'cliente' }), { decir: 'Bye', colgar: true });
  assert.equal(salida[0].papel, 'cliente');
});

test('modo Claude: herramientas, resultados, coste y tope', async () => {
  const pedidos = [], gasto = { usd: 0 };
  const uso = { usage: { input_tokens: 1000, output_tokens: 100 } };
  let turnoAgente = 0;
  const claude = { beta: { messages: { create: async (o) => {
    pedidos.push(structuredClone(o));
    if (!o.tools) return { ...uso, stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ decir: 'Please have the office call me at 813-555-0123, I want a refund.', colgar: turnoAgente > 0 }) }] };
    return ++turnoAgente === 1
      ? { ...uso, stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'tu_1', name: 'take_message', input: { message: 'Wants a refund', phone: '8135550123' } }] }
      : { ...uso, stop_reason: 'end_turn', content: [{ type: 'text', text: 'I saved your message for the office.' }] };
  } } } };
  const r = await simular('enfadado', cerebroClaude(claude, { modelo: 'm', gasto }));
  assert.deepEqual(fallos(r), []);
  assert.equal(pedidos[2].messages.at(-1).content[0].tool_use_id, 'tu_1');
  assert.ok(gasto.usd > 0.02);
  await assert.rejects(simular('enfadado', cerebroClaude(claude, { modelo: 'm', gasto, topeUsd: 0.001 })), /Tope de gasto/);
});

test('orden de consola: ayuda, errores y código de salida', async () => {
  const t = []; const o = { env: {}, escribir: (x) => t.push(x) };
  assert.equal(await principal(['--ayuda'], o), 0);
  assert.equal(await principal(['todos'], o), 1); assert.match(t.at(-1), /--modo archivos/);
  assert.equal(await principal(['inventado', '--modo', 'stdin'], o), 1);
  const malo = { beta: { messages: { create: async () => { throw new Error('sin red'); } } } };
  assert.equal(await principal(['vendedor'], { ...o, crearClaude: () => malo }), 1);
  assert.match(t.at(-1), /0 de 1/);
});
