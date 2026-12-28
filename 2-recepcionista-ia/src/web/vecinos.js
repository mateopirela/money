// Única puerta a los otros módulos. Se resuelve al llamar, y las pruebas pueden sustituir cada función.
import * as recepcion from '../recepcion/index.js';
import * as captacion from '../captacion/index.js';

const falta = (n) => { throw new Error(`Falta ${n} en su módulo`); };
export const vecinos = {
  aprovisionarCliente: (...a) => (recepcion.aprovisionarCliente ?? (() => falta('aprovisionarCliente')))(...a),
  sincronizarPerfil: (...a) => (recepcion.sincronizarPerfil ?? (() => falta('sincronizarPerfil')))(...a),
  liberarCliente: (...a) => (recepcion.liberarCliente ?? (() => falta('liberarCliente')))(...a),
  numeroDemo: async (...a) => (await recepcion.numeroDemo?.(...a)) ?? null,
  operadoras: (n) => recepcion.operadoras?.(n) ?? [],
  leadPorToken: async (...a) => (await captacion.leadPorToken?.(...a)) ?? null,
  registrarInteres: (...a) => (captacion.registrarInteres ?? (() => falta('registrarInteres')))(...a),
  rutasSeo: (config) => captacion.rutasSeo?.(config) ?? [],
};
