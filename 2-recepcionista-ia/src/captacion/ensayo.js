// Ensayo completo sin red: node src/captacion/ensayo.js. Empresas inventadas; los textos del "modelo" son fijos, así que enseña
// el recorrido y el mensaje final tal como saldría, no la calidad de lo que escribirá Claude.
import { crearApp } from '../app.js';
import { buzonSimulado, ENV_ENSAYO, respuestasTreg, trabajar } from './ensayo-datos.js';
import { buscar, investigar, contactar } from './fuente.js';
import { redactar, enviar } from './secuencia.js';
import { embudo } from './metricas.js';
import { fileURLToPath } from 'node:url';

export async function ensayar({ escribir = console.log } = {}) {
  let reloj = new Date('2026-12-28T18:00:00Z');
  const correos = [], fijas = respuestasTreg();
  const fetch = async (url, o = {}) => {
    const u = new URL(url), cuerpo = o.body ? JSON.parse(o.body) : null;
    const r = fijas[decodeURIComponent(u.pathname.replace('/call/', ''))];
    if (u.hostname !== 'treg.to' || !r) throw new Error(`El ensayo no sale a la red: ${u.hostname}${u.pathname}`);
    const x = typeof r === 'function' ? r({ cuerpo }) : r;
    return new Response(JSON.stringify(x.json), { headers: { 'x-treg-cost-micro': String(Math.round((x.coste ?? 0) * 1e6)), 'x-treg-call-id': 'ensayo' } });
  };
  const ctx = await crearApp({ env: ENV_ENSAYO, fetch, buzon: buzonSimulado(correos, () => new Date(reloj)), ahora: () => new Date(reloj) });
  const paso = async (nombre, fn) => escribir(`${nombre}: ${JSON.stringify(await fn(ctx))}`);
  await paso('buscar', buscar);
  await paso('investigar', investigar);
  await paso('calificar y perfilar (tareas)', trabajar);
  await paso('contactar', contactar);
  for (const dias of [0, 3]) {
    reloj = new Date(reloj.getTime() + dias * 86400000);
    await paso('redactar', redactar);
    await paso('escribir y revisar (tareas)', trabajar);
    await paso('enviar', enviar);
  }
  for (const m of correos) escribir(`\n${'='.repeat(70)}\n${m.cuando.toISOString()}\nDe: ${m.from}\nPara: ${m.to}\nAsunto: ${m.subject}\n${Object.entries(m.headers).map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${m.text}`);
  const e = await embudo(ctx);
  escribir(`\n${'='.repeat(70)}\nEmbudo: ${JSON.stringify(e.total)}\nDescartes: ${JSON.stringify(e.descartes)}\nGasto: $${e.gastoUsd.total}`);
  await ctx.db.cerrar();
  return { correos, embudo: e };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await ensayar();
