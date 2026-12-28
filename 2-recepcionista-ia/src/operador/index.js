import { rutas } from './rutas.js';
import { vigilar } from './vigilar.js';
import { informeDiario } from './informe.js';
import { limpiar } from './retencion.js';

export { rutas };
export const rutinas = [
  { nombre: 'vigilar', cadaMin: 5, ejecutar: vigilar },
  { nombre: 'informe-diario', cadaMin: 60, ejecutar: informeDiario },
  { nombre: 'retencion', cadaMin: 1440, ejecutar: limpiar },
];
export const roles = {};
