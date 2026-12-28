// Copia las medidas comunes dentro de la hoja de cada producto. Cada uno se despliega solo, así que lleva su copia.
import { readFileSync, writeFileSync } from 'node:fs';
import { WEBS, BLOQUE } from './webs.mjs';

const medidas = readFileSync(new URL('./medidas.css', import.meta.url), 'utf8').trim();
for (const [web, archivo] of Object.entries(WEBS)) {
  const css = readFileSync(archivo, 'utf8');
  if (!BLOQUE.test(css)) throw new Error(`${web}: falta el bloque del sistema en ${archivo}`);
  const nuevo = css.replace(BLOQUE, () => medidas);
  if (nuevo !== css) writeFileSync(archivo, nuevo);
  console.log(web, nuevo === css ? 'al día' : 'actualizada');
}
