// Comprueba que las cinco webs usan las medidas del sistema. Sale con error y dice la línea de lo que se salga.
import { readFileSync } from 'node:fs';
import { WEBS, BLOQUE } from './webs.mjs';

const medidas = readFileSync(new URL('./medidas.css', import.meta.url), 'utf8').trim();
const ESPACIO = /^(padding|margin|gap|row-gap|column-gap)(-(top|right|bottom|left|block|inline)(-(start|end))?)?$/;
const BORDE = /^(border|outline)(-(top|right|bottom|left|block|inline))?(-width)?$/;
const largo = /(?<![\w-])-?(?:\d*\.)?\d+(?:px|rem)\b/g;
const cero = (v) => parseFloat(v) === 0;

export function fallos(css) {
  const lista = [];
  if (css.match(BLOQUE)?.[0] !== medidas) lista.push([0, 'las medidas comunes no están o no son las de diseno/medidas.css; ejecuta node diseno/aplicar.mjs']);
  const limpio = css.replace(BLOQUE, (x) => x.replace(/[^\n]/g, ' ')).replace(/\/\*[\s\S]*?\*\//g, (x) => x.replace(/[^\n]/g, ' '));
  for (const m of limpio.matchAll(/(?<=[{;\s])([a-z-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
    const [, prop, valor] = m, fuera = (valor.match(largo) ?? []).filter((v) => !cero(v)), di = (que) => lista.push([limpio.slice(0, m.index).split('\n').length, `${prop}: ${valor.trim()} (${que})`]);
    if (ESPACIO.test(prop) && fuera.length) di('usa un espacio --e2 a --e128, --lado o --seccion');
    else if (BORDE.test(prop) && fuera.length) di('usa --linea para separar, --trazo para lo que se pulsa o está elegido, --foco para el foco');
    else if ((prop === 'font-size' || (prop === 'font' && fuera.length)) && !/^(?:.*\s)?(?:min\()?var\(--t[1-8]\)|^inherit$/.test(valor.trim())) di('usa un tamaño --t1 a --t8');
    else if (/^border(-[a-z]+)*-radius$/.test(prop) && fuera.length) di('usa --radio o --radio-l');
  }
  return lista;
}

let total = 0;
for (const [web, archivo] of Object.entries(WEBS)) {
  const lista = fallos(readFileSync(archivo, 'utf8')); total += lista.length;
  console.log(`${web}: ${lista.length ? `${lista.length} fuera del sistema` : 'bien'}`);
  for (const [linea, texto] of lista) console.log(`  ${archivo}:${linea}  ${texto}`);
}
process.exitCode = total ? 1 : 0;
