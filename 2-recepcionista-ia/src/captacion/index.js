import { buscar, investigar, contactar, reverificar } from './fuente.js';
import { redactar, enviar, cerrarSecuencias } from './secuencia.js';
import { webhookResend, repetirEventos, leerBuzon } from './entrantes.js';
import { verBaja, hacerBaja } from './bajas.js';
import { verIndice, verGuia, verSocios, enviarSocios, repasarGuias } from './seo.js';
import { aprender } from './metricas.js';

export { leadPorToken, leadPorCodigo, registrarInteres } from './interes.js';
export { suprimir } from './comun.js';
export { rutasSeo } from './seo.js';
export { faltaParaEnviar } from './guardas.js';
export { embudo } from './metricas.js';
export { roles } from './roles.js';

export const rutas = [
  ['GET', '/unsubscribe/:token', verBaja],
  ['POST', '/unsubscribe/:token', hacerBaja],
  ['POST', '/webhooks/resend', webhookResend],
  ['GET', '/guides', verIndice],
  ['GET', '/guides/:slug', verGuia],
  ['GET', '/partners', verSocios],
  ['POST', '/partners', enviarSocios],
];

const DIARIA = 1440;
export const rutinas = [
  { nombre: 'captacion-eventos', cadaMin: 10, ejecutar: repetirEventos },
  { nombre: 'captacion-buzon', cadaMin: 5, ejecutar: leerBuzon },
  { nombre: 'captacion-enviar', cadaMin: 30, ejecutar: enviar },
  { nombre: 'captacion-redactar', cadaMin: 60, ejecutar: redactar },
  { nombre: 'captacion-contactar', cadaMin: 60, ejecutar: contactar },
  { nombre: 'captacion-investigar', cadaMin: 60, ejecutar: investigar },
  { nombre: 'captacion-buscar', cadaMin: DIARIA, ejecutar: buscar },
  { nombre: 'captacion-reverificar', cadaMin: DIARIA, ejecutar: reverificar },
  { nombre: 'captacion-cerrar', cadaMin: 360, ejecutar: cerrarSecuencias },
  { nombre: 'captacion-aprender', cadaMin: DIARIA, ejecutar: aprender },
  { nombre: 'captacion-guias', cadaMin: DIARIA, ejecutar: repasarGuias },
];
