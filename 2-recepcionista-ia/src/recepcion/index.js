import { auditor_llamadas } from './auditor.js';
import { recibir } from './webhook.js';
export { aprovisionarCliente, sincronizarPerfil, liberarCliente, asegurarLineaDemo, numeroDemo } from './aprovisionar.js';
export { instruccionesDesvio, operadoras } from './desvio.js';
export { rutinas } from './rutinas.js';
export const rutas = [['POST', '/webhooks/agentline/:lineaId', recibir]];
export const roles = { auditor_llamadas };
