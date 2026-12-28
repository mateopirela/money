// Imagen fija de una escena: la que se ve mientras carga, o si el navegador no puede con WebGL.
// Uso: node foto.mjs <url> <carpeta> <nombre>   (deja nombre.webp y nombrem.webp). Necesita Playwright y cwebp o Python con Pillow.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const { chromium } = createRequire(import.meta.url)('playwright');
const [url, carpeta, nombre] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await Promise.all([[1600, 1000, ''], [430, 860, 'm']].map(async ([width, height, sufijo]) => {
  const p = await b.newPage({ viewport: { width, height }, deviceScaleFactor: sufijo ? 1.5 : 1 });
  await p.goto(url); await p.waitForSelector('.vivo', { timeout: 60000 });
  await p.evaluate(() => { document.querySelector('[data-viaje]').__ir(0); const l = document.querySelector('[data-viaje] canvas'); document.body.replaceChildren(l); l.style.cssText = 'position:fixed;inset:0;opacity:1;width:100vw;height:100vh'; document.body.dataset.viaje = ''; });
  const png = `/tmp/${nombre}${sufijo}.png`; await p.screenshot({ path: png });
  execFileSync('python3', ['-c', 'import sys;from PIL import Image;Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2],quality=78,method=6)', png, `${carpeta}/${nombre}${sufijo}.webp`]);
}));
await b.close();
