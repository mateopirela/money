// Entrada para Vercel: una sola función sirve toda la aplicación.
import { appUnica } from '../src/app.js';
import { manejadorNode } from '../src/nucleo/http.js';
export const config = { api: { bodyParser: false } }; // las firmas se calculan sobre el cuerpo crudo
export default manejadorNode(appUnica);
