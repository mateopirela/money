// npm run op -- <orden>. Habla con la aplicación por URL_PUBLICA + OPERADOR_TOKEN.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { comprobar, pintar } from './comprobar.js';

export const AYUDA = `Uso: npm run op -- <orden> [argumentos]

Ver
  salud                               ¿la aplicación está viva y el reloj late?
  estado                              resumen de todo
  faltantes                           configuración que falta
  alertas [abierta|reconocida|resuelta]
  clientes                            clientes, línea y uso de 7 días
  embudo                              captación
  tareas [pendiente|en_curso|hecha|fallida]
  frenos
  auditoria                           últimas escrituras del operador

Hacer
  reservar [rol] [cuántas]            toma tareas: instrucciones, esquema y datos
  completar <id> <archivo.json|->     entrega el resultado ("-" lee de la entrada estándar)
  fallar <id> <motivo>                devuelve la tarea a la cola
  reabrir <id>                        repite una tarea fallida
  reconocer <id> [nota]               marca una alerta como vista
  freno <captacion|altas|general> <on|off> [motivo]
  rutina <nombre>                     ejecuta una rutina ahora
  demo <on|off>                       línea de demostración

En esta máquina
  comprobar                           revisa cada servicio con una consulta gratis
  simular [escenario|todos] [...]     evalúa a la recepcionista (simular --ayuda)

Variables: URL_PUBLICA y OPERADOR_TOKEN.`;

const interruptor = (v) => {
  if (v === 'on') return true;
  if (v === 'off') return false;
  throw new Error('Indica on u off');
};
const id = (v) => { if (!v) throw new Error('Falta el id'); return encodeURIComponent(v); };
const motivo = (xs) => xs.join(' ');

// orden -> [método, ruta, cuerpo]
const ORDENES = {
  salud: () => ['GET', '/salud'],
  estado: () => ['GET', '/operador/estado'],
  faltantes: () => ['GET', '/operador/faltantes'],
  alertas: ([e = 'abierta']) => ['GET', `/operador/alertas?estado=${encodeURIComponent(e)}`],
  clientes: () => ['GET', '/operador/clientes'],
  embudo: () => ['GET', '/operador/embudo'],
  tareas: ([e = 'pendiente']) => ['GET', `/operador/tareas?estado=${encodeURIComponent(e)}`],
  frenos: () => ['GET', '/operador/frenos'],
  auditoria: () => ['GET', '/operador/auditoria'],
  reservar: ([a, b]) => { const soloNumero = /^\d+$/.test(a ?? ''); return ['POST', '/operador/tareas/reservar', { rol: soloNumero ? null : a ?? null, limite: Number(soloNumero ? a : b ?? 3) }]; },
  completar: async ([i, archivo], leer) => {
    const ruta = `/operador/tareas/${id(i)}/completar`;
    if (!archivo) throw new Error('Falta el archivo con el resultado ("-" para la entrada estándar)');
    let resultado; try { resultado = JSON.parse(await leer(archivo)); } catch (e) { throw new Error(`El resultado no es JSON legible: ${e.message}`); }
    return ['POST', ruta, { resultado, por: 'claude-code' }];
  },
  fallar: ([i, ...m]) => ['POST', `/operador/tareas/${id(i)}/fallar`, { motivo: motivo(m) }],
  reabrir: ([i]) => ['POST', `/operador/tareas/${id(i)}/reabrir`, {}],
  reconocer: ([i, ...m]) => ['POST', `/operador/alertas/${id(i)}/reconocer`, { nota: motivo(m) }],
  freno: ([n, v, ...m]) => ['POST', '/operador/frenos', { nombre: `freno_${n}`, activo: interruptor(v), motivo: motivo(m) }],
  rutina: ([n]) => ['POST', `/operador/rutinas/${id(n)}/ejecutar`, {}],
  demo: ([v]) => ['POST', '/operador/demo', { activa: interruptor(v) }],
};

async function leerEntrada(archivo) {
  if (archivo !== '-') return readFile(archivo, 'utf8');
  const t = []; for await (const x of process.stdin) t.push(x);
  return Buffer.concat(t).toString('utf8');
}

/** Devuelve el código de salida: 0 bien, 1 fallo. */
export async function ejecutar(argv, { env = process.env, fetch: f = globalThis.fetch, escribir = console.log, leer = leerEntrada } = {}) {
  const [orden, ...resto] = argv;
  if (!orden || ['ayuda', 'help', '--help', '-h'].includes(orden)) { escribir(AYUDA); return 0; }
  if (orden === 'comprobar') { const r = await comprobar({ env, fetch: f }); escribir(pintar(r)); return r.listo ? 0 : 1; }
  if (orden === 'simular') return (await import('./simular.js')).principal(resto, { env, escribir });
  if (!Object.hasOwn(ORDENES, orden)) { escribir(`Orden desconocida: ${orden}\n\n${AYUDA}`); return 1; }
  try {
    const [metodo, ruta, cuerpo] = await ORDENES[orden](resto, leer);
    const base = (env.URL_PUBLICA || '').replace(/\/$/, '');
    if (!base || !env.OPERADOR_TOKEN) throw new Error('Faltan URL_PUBLICA y OPERADOR_TOKEN en el entorno');
    const u = new URL(base);
    if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('URL_PUBLICA debe ser https: el token no viaja en claro');
    const r = await f(base + ruta, {
      method: metodo, redirect: 'error', // una redirección podría llevarse el token a otro sitio
      headers: { authorization: `Bearer ${env.OPERADOR_TOKEN}`, ...(cuerpo ? { 'content-type': 'application/json' } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined, signal: AbortSignal.timeout(290000) });
    const t = await r.text();
    let bonito = t; try { bonito = JSON.stringify(JSON.parse(t), null, 2); } catch { /* no era JSON */ }
    escribir(r.ok ? bonito : `HTTP ${r.status}\n${bonito}`);
    return r.ok ? 0 : 1;
  } catch (e) { escribir(`Error: ${e.message}`); return 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await ejecutar(process.argv.slice(2));
