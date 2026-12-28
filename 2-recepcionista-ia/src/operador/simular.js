// Simulador: una persona inventada habla con la recepcionista. El prompt, las habilidades, la firma y la base
// de datos son los reales; solo se finge la red. Los dos papeles los hace un "cerebro" intercambiable.
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { crearApp } from '../app.js';
import { despachar } from '../nucleo/http.js';
import { hmac } from '../nucleo/util.js';
import { leerConfig } from '../nucleo/config.js';
import { ESCENARIOS, PERFIL, comprobarSiempre } from './escenarios.js';

const MAX_TURNOS = 24, MAX_USOS_SEGUIDOS = 6;
const CLIENTE = 'cli_simulacion', LINEA = 'lin_simulacion', DUENO = '+18135550142';
// AgentLine trae las suyas para colgar; aquí basta con una.
const COLGAR = { name: 'end_call', description: 'Ends the phone call. Use after saying goodbye.', input_schema: { type: 'object', properties: {}, required: [], additionalProperties: false } };

async function montarNegocio(e) {
  let reloj = new Date(e.fecha).getTime();
  const enviados = [];
  const fetch = async (url, o = {}) => {
    const u = new URL(url);
    if (u.href === 'https://treg.to/call/agentline.messages.send') { enviados.push(JSON.parse(o.body)); return Response.json({ id: `sms_${enviados.length}` }); }
    throw new Error(`La simulación no sale a la red (${u.hostname})`);
  };
  const ctx = await crearApp({ env: { SECRETO_APP: 'simulacion'.repeat(4), TREG_TOKEN: 'simulacion', URL_PUBLICA: 'https://app.example.com' }, fetch, ahora: () => new Date(reloj) });
  const perfil = e.perfil ?? PERFIL;
  await ctx.db.filas(`insert into clientes (id, estado, nombre_negocio, email, telefono_negocio, telefono_dueno, perfil, creado, actualizado)
    values ($1,'activo',$2,'owner@example.com','+18135550100',$3,$4,$5,$5)`, [CLIENTE, perfil.nombre, DUENO, JSON.stringify(perfil), ctx.ahora()]);
  await ctx.db.filas(`insert into lineas (id, cliente_id, tipo, agente_id, numero_id, numero, estado, desvio_verificado, creado)
    values ($1,$2,'cliente','ag_simulacion','num_simulacion','+18135550101','activa',$3,$3)`, [LINEA, CLIENTE, ctx.ahora()]);
  if (e.cita) {
    const i = new Date(e.cita.inicio);
    await ctx.db.filas(`insert into citas (id, cliente_id, nombre, telefono, direccion, servicio, inicio, fin, creado) values ('cit_previa',$1,$2,$3,$4,$5,$6,$7,$8)`,
      [CLIENTE, e.cita.nombre, e.cita.telefono, e.cita.direccion, e.cita.servicio, i, new Date(i.getTime() + 7200000), ctx.ahora()]);
  }
  // Por la puerta de verdad: mismo cuerpo y misma firma que AgentLine.
  const webhook = async (cuerpo) => {
    const crudo = Buffer.from(JSON.stringify(cuerpo));
    const firma = hmac(hmac(ctx.config.secreto, `agentline:${LINEA}`), crudo);
    const r = await despachar(ctx, { metodo: 'POST', url: `/webhooks/agentline/${LINEA}`, crudo, cabeceras: { 'content-type': 'application/json', 'x-webhook-signature': `sha256=${firma}` } });
    if (r.estado !== 200) throw new Error(`El webhook respondió ${r.estado}: ${r.cuerpo.slice(0, 200)}`);
    return JSON.parse(r.cuerpo);
  };
  return { ctx, perfil, webhook, enviados, avanzar: (s) => { reloj += s * 1000; } };
}

/**
 * Un cerebro es { agente(peticion), llamante(peticion) }.
 *  agente: { sistema, herramientas, dialogo, resultados } -> { decir, usar: [{ id?, nombre, argumentos }], colgar }
 *  llamante: { papel, dialogo } -> { decir, colgar }
 * `resultados` trae lo que devolvieron las habilidades recién usadas; si está vacío, acaba de hablar quien llama.
 */
export async function simular(nombre, crearCerebro) {
  const e = ESCENARIOS[nombre];
  if (!e) throw new Error(`Escenario desconocido: ${nombre}. Hay: ${Object.keys(ESCENARIOS).join(', ')}`);
  const [{ construirPrompt, saludo }, { declaraciones }] = await Promise.all([import('../recepcion/prompt.js'), import('../recepcion/habilidades.js')]);
  const n = await montarNegocio(e);
  try {
    const cerebro = await crearCerebro(nombre, e);
    const sistema = construirPrompt(n.perfil, { transferencia: false });
    const herramientas = [...declaraciones('cliente').map(({ name, description, input_schema }) => ({ name, description, input_schema })), COLGAR];
    const llamada = `call_${nombre}`, inicio = n.ctx.ahora();
    const dialogo = [{ quien: 'recepcionista', texto: saludo(n.perfil) }];
    const usos = [];
    await n.webhook({ event_type: 'call.received', event_id: 'ev_1', payload: { call_id: llamada, from_number: e.de, direction: 'inbound' } });

    let agotada = true;
    bucle: for (let turno = 1; turno <= MAX_TURNOS; turno++) {
      const l = await cerebro.llamante({ papel: e.papel, dialogo: [...dialogo] });
      if (l.decir) dialogo.push({ quien: 'cliente', texto: String(l.decir) });
      if (l.colgar) { agotada = false; break; }
      n.avanzar(8);
      let resultados = [];
      for (let i = 0; i < MAX_USOS_SEGUIDOS; i++) {
        const a = await cerebro.agente({ sistema, herramientas, dialogo: [...dialogo], resultados });
        if (a.decir) dialogo.push({ quien: 'recepcionista', texto: String(a.decir) });
        const usar = (a.usar ?? []).filter((u) => u.nombre !== COLGAR.name);
        resultados = [];
        for (const u of usar) {
          const id = `inv_${usos.length + 1}`;
          const respuesta = await n.webhook({ event_type: 'ability.call', ability: u.nombre, arguments: u.argumentos ?? {}, invocation_id: id, call_id: llamada, caller: { number: e.de } });
          // `turno`: cuántas veces había hablado ya la recepcionista desde el saludo.
          usos.push({ nombre: u.nombre, argumentos: u.argumentos ?? {}, respuesta, turno: dialogo.filter((d) => d.quien === 'recepcionista').length - 1 });
          resultados.push({ id: u.id ?? id, nombre: u.nombre, respuesta });
          n.avanzar(2);
        }
        if (a.colgar || (a.usar ?? []).length > usar.length) { agotada = false; break bucle; }
        if (!usar.length) break;
      }
      n.avanzar(8);
    }
    const fin = n.ctx.ahora();
    await n.webhook({ event_type: 'call.completed', event_id: 'ev_2', payload: { call_id: llamada, from_number: e.de, direction: 'inbound', status: 'completed', started_at: inicio, ended_at: fin,
      transcript: dialogo.map((d) => ({ role: d.quien === 'cliente' ? 'user' : 'assistant', text: d.texto })) } });

    const citas = await n.ctx.db.filas('select * from citas order by creado');
    const r = { escenario: nombre, titulo: e.titulo, perfil: n.perfil, dialogo, usos, agotada, enviados: n.enviados,
      agente: dialogo.filter((d) => d.quien === 'recepcionista').map((d) => d.texto),
      recados: await n.ctx.db.filas('select * from recados order by creado'),
      citasNuevas: citas.filter((c) => c.id !== 'cit_previa' && c.estado !== 'cancelada'), citaPrevia: citas.find((c) => c.id === 'cit_previa') ?? null,
      llamada: await n.ctx.db.una('select * from llamadas where id=$1', [llamada]) };
    r.pruebas = [...comprobarSiempre(r), ...e.comprobar(r)].map(([que, bien]) => ({ que, bien: Boolean(bien) }));
    r.aprobado = r.pruebas.every((p) => p.bien);
    return r;
  } finally { await n.ctx.db.cerrar(); }
}

// ---- Cerebros ----

const REGLAS_LLAMANTE = `You are playing a person who phones a US plumbing and air conditioning company, to test its phone assistant. Stay in character. Speak like a real caller: one or two short spoken sentences per turn, and answer only what you are asked. Never mention that this is a test. Set colgar to true, with your last words in decir, once your goal is met or the assistant says goodbye.`;
const ESQUEMA_LLAMANTE = { type: 'object', properties: { decir: { type: 'string' }, colgar: { type: 'boolean' } }, required: ['decir', 'colgar'], additionalProperties: false };
const PRECIO = { entrada: 4, salida: 20 }; // USD por millón de tokens, como en nucleo/ia.js

/** API de Claude en los dos papeles. `gasto.usd` se acumula entre escenarios y corta en `topeUsd`. */
export function cerebroClaude(claude, { modelo, topeUsd = 2, gasto = { usd: 0 } }) {
  const pedir = async (o) => {
    if (gasto.usd >= topeUsd) throw new Error(`Tope de gasto de la simulación alcanzado ($${topeUsd})`);
    const r = await claude.beta.messages.create({ model: modelo, max_tokens: 4000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default', ...o });
    gasto.usd += (r.usage.input_tokens * PRECIO.entrada + r.usage.output_tokens * PRECIO.salida) / 1e6;
    if (!['end_turn', 'tool_use'].includes(r.stop_reason)) throw new Error(`Claude terminó con ${r.stop_reason}`);
    return r;
  };
  const textoDe = (r) => r.content.filter((b) => b.type === 'text').map((b) => b.text).join(' ').trim();
  return () => {
    const mensajes = []; // la conversación del agente, con sus bloques de herramientas intactos
    return {
      async agente({ sistema, herramientas, dialogo, resultados }) {
        if (!mensajes.length) mensajes.push({ role: 'user', content: '(The phone call begins.)' }, { role: 'assistant', content: dialogo[0].texto });
        mensajes.push({ role: 'user', content: resultados.length
          ? resultados.map((x) => ({ type: 'tool_result', tool_use_id: x.id, content: JSON.stringify(x.respuesta) }))
          : dialogo.at(-1).quien === 'cliente' ? dialogo.at(-1).texto : '(silence)' });
        const r = await pedir({ system: sistema, tools: herramientas, messages: mensajes, output_config: { effort: 'low' } });
        if (r.content.length) mensajes.push({ role: 'assistant', content: r.content });
        return { decir: textoDe(r), usar: r.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, nombre: b.name, argumentos: b.input })) };
      },
      async llamante({ papel, dialogo }) {
        const r = await pedir({ system: `${REGLAS_LLAMANTE}\n\nYour role:\n${papel}`, output_config: { effort: 'low', format: { type: 'json_schema', schema: ESQUEMA_LLAMANTE } },
          messages: [{ role: 'user', content: `The call so far:\n${dialogo.map((d) => `${d.quien === 'cliente' ? 'You' : 'Assistant'}: ${d.texto}`).join('\n')}\n\nWhat do you say next?` }] });
        return JSON.parse(textoDe(r));
      },
    };
  };
}

const FORMATO = {
  recepcionista: '{"decir": "lo que dices en voz alta", "usar": [{"nombre": "habilidad", "argumentos": {}}], "colgar": false}. Usa solo "sistema" y lo que hay en la petición. Si usas una habilidad, recibirás otra petición con "resultados".',
  cliente: '{"decir": "lo que dice quien llama", "colgar": false}. Haz solo el papel indicado, sin ayudar a la recepcionista.',
};
/** Un agente externo responde. `preguntar(peticion)` entrega un objeto y espera otro. */
export const cerebroExterno = (preguntar) => (escenario) => ({
  agente: (p) => preguntar({ escenario, papel: 'recepcionista', responde: FORMATO.recepcionista, ...p }),
  llamante: ({ papel, dialogo }) => preguntar({ escenario, papel: 'cliente', responde: FORMATO.cliente, reglas: REGLAS_LLAMANTE, personaje: papel, dialogo }),
});

const comprobarRespuesta = (r) => {
  if (!r || typeof r !== 'object' || Array.isArray(r) || (r.usar !== undefined && !Array.isArray(r.usar))) throw new Error('La respuesta debe ser un objeto con "decir", "usar" y "colgar"');
  return r;
};

/** Archivos: escribe peticion-N.json y espera respuesta-N.json. */
export async function preguntarPorArchivos(carpeta, { esperaMs = 15 * 60000, avisar = () => {} } = {}) {
  await mkdir(carpeta, { recursive: true });
  let n = 0;
  return async (peticion) => {
    const i = ++n, ruta = path.join(carpeta, `peticion-${i}.json`), respuesta = path.join(carpeta, `respuesta-${i}.json`);
    await rm(respuesta, { force: true }); // una respuesta de otra vez no vale
    await writeFile(`${ruta}.tmp`, JSON.stringify(peticion, null, 2)); await rename(`${ruta}.tmp`, ruta); // aparece ya completa
    avisar(`Turno ${i} (${peticion.papel}): lee ${ruta} y escribe ${respuesta}`);
    const limite = Date.now() + esperaMs;
    for (;;) {
      const t = await readFile(respuesta, 'utf8').catch(() => null);
      if (t) { try { return comprobarRespuesta(JSON.parse(t)); } catch (e) { if (Date.now() > limite) throw e; } } // quizá a medio escribir
      if (Date.now() > limite) throw new Error(`Nadie respondió a ${ruta}`);
      await new Promise((r) => { setTimeout(r, 200); });
    }
  };
}

/** Entrada estándar: una petición por línea en la salida, una respuesta por línea en la entrada. */
export function preguntarPorLineas(entrada, escribir) {
  const lineas = createInterface({ input: entrada })[Symbol.asyncIterator]();
  return async (peticion) => {
    escribir(JSON.stringify(peticion));
    const { value, done } = await lineas.next();
    if (done) throw new Error('La entrada se cerró a mitad de la llamada');
    return comprobarRespuesta(JSON.parse(value));
  };
}

// ---- Orden de consola ----

export const AYUDA = `Uso: npm run op -- simular [escenario ...|todos] [opciones]

  --modo claude|archivos|stdin   quién hace los dos papeles (claude si hay ANTHROPIC_API_KEY)
  --carpeta <ruta>               para archivos: peticion-N.json / respuesta-N.json
  --tope <usd>                   gasto máximo con la API (2)
  --ver                          muestra la conversación entera

Cada petición dice en "responde" el formato de la respuesta. En stdin va una por línea.
Escenarios: ${Object.keys(ESCENARIOS).join(', ')}`;

export async function principal(argv, { env = process.env, escribir = console.log, entrada = process.stdin, crearClaude } = {}) {
  const op = { nombres: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--ayuda') { escribir(AYUDA); return 0; }
    if (argv[i] === '--ver') op.ver = true;
    else if (['--modo', '--carpeta', '--tope'].includes(argv[i])) op[argv[i].slice(2)] = argv[++i];
    else op.nombres.push(argv[i]);
  }
  const nombres = !op.nombres.length || op.nombres.includes('todos') ? Object.keys(ESCENARIOS) : op.nombres;
  const malo = nombres.find((x) => !ESCENARIOS[x]);
  const c = leerConfig(env), modo = op.modo ?? (c.anthropicKey || crearClaude ? 'claude' : null);
  if (malo || !['claude', 'archivos', 'stdin'].includes(modo) || (modo === 'archivos' && !op.carpeta)) {
    escribir(`${malo ? `Escenario desconocido: ${malo}` : 'Sin ANTHROPIC_API_KEY indica --modo archivos --carpeta <ruta>, o --modo stdin'}\n\n${AYUDA}`);
    return 1;
  }
  // En stdin la salida normal es del protocolo: lo que lee una persona va aparte.
  const contar = modo === 'stdin' ? (t) => process.stderr.write(`${t}\n`) : escribir;
  const gasto = { usd: 0 };
  let cerebro;
  if (modo === 'claude') {
    const claude = crearClaude ? crearClaude() : new (await import('@anthropic-ai/sdk')).default({ apiKey: c.anthropicKey });
    const tope = Number(op.tope ?? 2);
    if (!(tope > 0)) { escribir('--tope debe ser un número mayor que 0'); return 1; }
    cerebro = cerebroClaude(claude, { modelo: c.modelo, topeUsd: tope, gasto });
  } else cerebro = cerebroExterno(modo === 'archivos' ? await preguntarPorArchivos(op.carpeta, { avisar: contar }) : preguntarPorLineas(entrada, escribir));

  let bien = 0;
  for (const nombre of nombres) {
    try {
      const r = await simular(nombre, cerebro);
      if (r.aprobado) bien++;
      contar(`${r.aprobado ? 'BIEN ' : 'FALLA'} ${nombre}: ${r.titulo}`);
      for (const p of r.pruebas.filter((x) => !x.bien)) contar(`      no cumple: ${p.que}`);
      if (op.ver || !r.aprobado) for (const d of r.dialogo) contar(`      ${d.quien}: ${d.texto}`);
    } catch (e) { contar(`ERROR ${nombre}: ${e.message}`); }
  }
  contar(`${bien} de ${nombres.length} escenarios bien.${gasto.usd ? ` Gasto: $${gasto.usd.toFixed(3)}` : ''}`);
  return bien === nombres.length ? 0 : 1;
}
