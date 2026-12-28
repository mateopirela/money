import { build } from 'esbuild';
import { existsSync } from 'node:fs';
const SALIDAS = {
  'visibilidad.js': '../1-informe-visibilidad-ia/src/web/assets/scene.js',
  'noche.js': '../2-recepcionista-ia/src/web/escena.js',
  'anuncios.js': '../3-anuncios-shopify/src/shop/public/scene.js',
  'senales.js': '../4-lista-semanal-empresas/src/web/public/scene.js',
  'rivales.js': '../5-vigilancia-competidores/public/scene.js',
};
for (const [de, a] of Object.entries(SALIDAS)) {
  if (!existsSync(de) || (process.argv[2] && !process.argv.includes(de))) continue;
  const r = await build({ entryPoints: [de], outfile: a, bundle: true, minify: true, format: 'iife', target: 'es2022', metafile: true, legalComments: 'none', banner: { js: '/* Generado desde escenas/ con npm run build. Incluye three.js (MIT, threejs.org). No editar a mano. */' } });
  console.log(a, Math.round(Object.values(r.metafile.outputs)[0].bytes / 1024) + ' KB');
}
