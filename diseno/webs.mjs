import { fileURLToPath } from 'node:url';

const raiz = new URL('../', import.meta.url);
/** Hoja de estilos de cada producto. */
export const WEBS = Object.fromEntries(Object.entries({
  visibilidad: '1-informe-visibilidad-ia/src/web/assets/site.css',
  recepcionista: '2-recepcionista-ia/src/web/estilo.css',
  anuncios: '3-anuncios-shopify/src/shop/public/site.css',
  lista: '4-lista-semanal-empresas/src/growth/style.mjs',
  rivales: '5-vigilancia-competidores/public/style.css',
}).map(([k, f]) => [k, fileURLToPath(new URL(f, raiz))]));
export const BLOQUE = /\/\* sistema:inicio[\s\S]*?\/\* sistema:fin \*\//;
