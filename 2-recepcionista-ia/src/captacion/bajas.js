import { escapar } from '../nucleo/util.js';
import { pagina } from '../web/plantilla.js'; // no desde index.js: web importa captación y el ciclo falla según quién cargue primero
import { leerTokenBaja, suprimir, suprimirEmpresa } from './comun.js';

const cabeceras = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' };
const hoja = (ctx, titulo, cuerpo, estado = 200) => ({ estado, cabeceras, html: pagina({ titulo, descripcion: '', indexar: false, ruta: '/unsubscribe', config: ctx.config,
  cuerpo: `<div class="ancho angosto hueco"><h1>${escapar(titulo)}</h1>${cuerpo}</div>` }) });
const invalida = (ctx) => hoja(ctx, 'This link is not valid', '<p>Reply “unsubscribe” to any of our emails and we will stop writing to you.</p>', 404);

// Abrir el enlace no da de baja: los antivirus abren enlaces solos. El botón, y el botón del propio Gmail (POST), sí.
export const verBaja = async (ctx, req) => (leerTokenBaja(ctx, req.params.token)
  ? hoja(ctx, 'Stop emails from us', `<p>Press the button and we will not write to you or your company again.</p><form method="post" action="/unsubscribe/${escapar(req.params.token)}"><button class="boton" type="submit">Unsubscribe</button></form>`)
  : invalida(ctx));

export async function hacerBaja(ctx, req) {
  const id = leerTokenBaja(ctx, req.params.token);
  if (!id) return invalida(ctx);
  const l = await ctx.db.una('select email, dominio from leads where id=$1', [id]);
  if (l?.email) await suprimirEmpresa(ctx, l.email, 'baja_en_un_clic');
  if (l?.dominio) await suprimir(ctx, l.dominio, 'baja_en_un_clic');
  return hoja(ctx, 'You are unsubscribed', '<p>Done. We will not write to you or your company again.</p>');
}
