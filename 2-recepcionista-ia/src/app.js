import { crearContexto } from './nucleo/contexto.js';
import { enviarPendientes } from './nucleo/avisos.js';
import { resolverConClaude } from './nucleo/ia.js';
import * as recepcion from './recepcion/index.js';
import * as web from './web/index.js';
import * as captacion from './captacion/index.js';
import * as operador from './operador/index.js';

const nucleo = {
  rutinas: [
    { nombre: 'enviar-avisos', cadaMin: 1, ejecutar: enviarPendientes },
    { nombre: 'resolver-tareas', cadaMin: 1, ejecutar: (ctx) => resolverConClaude(ctx) },
  ],
};
export const MODULOS = [nucleo, recepcion, web, captacion, operador];

export const crearApp = (opciones = {}) => crearContexto({ modulos: MODULOS, ...opciones });

let unico;
export const appUnica = () => (unico ??= crearApp().catch((e) => { unico = undefined; throw e; }));
