// El viaje: la página baja con su scroll normal y la cámara va de un capítulo al siguiente.
// Sin WebGL, o si algo falla, se queda la imagen fija que ya venía en la página y el texto se lee igual.
import { T, tramo, mezcla } from './kit.js';

export function viaje(crear) {
  const raiz = document.querySelector('[data-viaje]');
  if (!raiz) return;
  try { montar(raiz, crear); } catch (err) { raiz.classList.remove('vivo'); console.warn('3D scene unavailable', err.message); }
}

function montar(raiz, crear) {
  const lienzo = raiz.querySelector('canvas'), caps = [...raiz.querySelectorAll('[data-capitulo]')];
  const rotulos = Object.fromEntries([...raiz.querySelectorAll('[data-rotulo]')].map((el) => [el.dataset.rotulo, { el, v: -1 }]));
  const quieto = matchMedia('(prefers-reduced-motion: reduce)');
  const r = new T.WebGLRenderer({ canvas: lienzo, antialias: true, powerPreference: 'high-performance' });
  r.shadowMap.enabled = true; r.shadowMap.type = T.PCFShadowMap;
  r.toneMapping = T.NeutralToneMapping;
  const escena = new T.Scene(), camara = new T.PerspectiveCamera(30, 1, 0.5, 260);
  const mundo = crear({ T, r, raiz, escena, camara, rotulos: Object.fromEntries(Object.entries(rotulos).map(([k, x]) => [k, x.el])) });
  const claves = mundo.claves.map((k) => ({ ...k, p: new T.Vector3(...k.p), a: new T.Vector3(...k.a) }));
  r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = true;

  let W = 1, H = 1, estrecho = false, dpr = Math.min(devicePixelRatio, 1.75), centros = [], destino = 0, s = null, visible = true, perdido = false, pendiente = true;
  const medir = () => {
    W = lienzo.clientWidth; H = lienzo.clientHeight; estrecho = W / H < 0.95;
    r.setPixelRatio(estrecho ? Math.min(dpr, 1.5) : dpr); r.setSize(W, H, false);
    const y0 = scrollY; centros = caps.map((x) => { const b = x.getBoundingClientRect(); return b.top + y0 + b.height / 2; });
    centros[0] = raiz.getBoundingClientRect().top + y0 + innerHeight / 2;
    leer(); pendiente = true;
  };
  const leer = () => {
    const y = scrollY + innerHeight / 2; let i = 0;
    while (i < centros.length - 1 && y > centros[i + 1]) i++;
    const f = i >= centros.length - 1 ? 0 : (y - centros[i]) / (centros[i + 1] - centros[i]);
    destino = i + tramo(f, 0.12, 0.88); if (quieto.matches) destino = Math.round(destino);
    pendiente = true;
  };
  const p = new T.Vector3(), a = new T.Vector3(), aux = new T.Vector3();
  function dibujar(t, dt) {
    const i = Math.min(claves.length - 1, Math.floor(s)), j = Math.min(claves.length - 1, i + 1), f = s - i, A = claves[i], B = claves[j];
    p.lerpVectors(A.p, B.p, f); a.lerpVectors(A.a, B.a, f);
    // En mitad del vuelo la cámara sube un poco, para no atravesar nada.
    p.y += Math.sin(Math.PI * f) * mezcla(A.salto ?? 1.5, B.salto ?? 1.5, f);
    // En un móvil bajo (con las barras del navegador a la vista) el texto ocupa más: la escena se aleja y baja.
    const corto = estrecho ? Math.max(0, Math.min(1, (780 - H) / 120)) : 0, cede = (k) => (k.corto ?? [0, 0]).map((x) => x * corto), cA = cede(A), cB = cede(B);
    const lejos = estrecho ? mezcla(A.movil ?? 1.5, B.movil ?? 1.5, f) * (1 + mezcla(cA[0], cB[0], f)) : Math.max(1, 1.5 / (W / H));
    aux.subVectors(p, a).multiplyScalar(lejos).add(a);
    camara.position.copy(aux); if (!quieto.matches) { camara.position.x += Math.sin(t * 0.23) * 0.12; camara.position.y += Math.sin(t * 0.31) * 0.08; }
    camara.lookAt(a); camara.fov = mezcla(A.fov ?? 30, B.fov ?? 30, f); camara.aspect = W / H;
    // El tema de la escena se aparta del texto: a la derecha en ordenador, arriba en móvil.
    const dx = estrecho ? 0 : mezcla(A.dx ?? 0.2, B.dx ?? 0.2, f), dy = estrecho ? mezcla((A.dyMovil ?? 0.2) - cA[1], (B.dyMovil ?? 0.2) - cB[1], f) : mezcla(A.dy ?? 0, B.dy ?? 0, f);
    camara.setViewOffset(W, H, -dx * W, dy * H, W, H);
    camara.updateProjectionMatrix(); camara.updateMatrixWorld();
    if (estrecho) raiz.style.setProperty('--velo', (1 - tramo(s, 0, 0.5)).toFixed(3));
    mundo.paso(s, quieto.matches ? 0 : t, dt, estrecho, camara);
    for (const [k, x] of Object.entries(rotulos)) {
      const an = mundo.anclas[k]; if (!an) continue;
      const v = Math.max(0, Math.min(1, an.v ?? 0));
      if (v !== x.v) { x.v = v; x.el.style.opacity = v; x.el.style.visibility = v > 0.01 ? 'visible' : 'hidden'; }
      if (v > 0.01) { aux.copy(an.p).project(camara); const bw = x.el.offsetWidth, m = 12; const X = Math.max(m, Math.min(W - bw - m, (aux.x * 0.5 + 0.5) * W - bw * (an.ox ?? 0.5))), Y = Math.max(76, (-aux.y * 0.5 + 0.5) * H - x.el.offsetHeight * (an.oy ?? 1)); x.el.style.transform = `translate(${X.toFixed(1)}px,${Y.toFixed(1)}px)`; }
    }
    if (mundo.sombras?.()) r.shadowMap.needsUpdate = true;
    r.render(escena, camara);
  }
  let antes = performance.now(), lento = 0;
  function bucle(ahora) {
    if (!visible) return;
    requestAnimationFrame(bucle);
    const crudo = (ahora - antes) / 1000, dt = Math.min(0.1, crudo); antes = ahora;
    if (quieto.matches && !pendiente) return;
    pendiente = false;
    s = s === null || quieto.matches || Math.abs(destino - s) < 0.0004 ? destino : s + (destino - s) * (1 - Math.exp(-dt * 5.5));
    dibujar(ahora / 1000, dt);
    if (crudo > 0.034 && crudo < 0.3) { if (++lento === 40 && dpr > 1) { dpr = Math.max(1, dpr * 0.7); lento = 0; medir(); } } else if (lento) lento -= 0.5;
  }
  // Si el teléfono retira la tarjeta gráfica, vuelve la imagen fija y todo el texto queda a la vista.
  lienzo.addEventListener('webglcontextlost', () => { perdido = true; visible = false; raiz.classList.remove('vivo'); raiz.removeAttribute('style'); for (const c of caps) for (const el of c.querySelectorAll('[style]')) el.removeAttribute('style'); });
  new ResizeObserver(medir).observe(lienzo);
  addEventListener('scroll', leer, { passive: true });
  new IntersectionObserver(([x]) => { const era = visible; visible = x.isIntersecting && !perdido; if (visible && !era) { antes = performance.now(); requestAnimationFrame(bucle); } }).observe(raiz);
  medir(); s = destino; dibujar(0, 0.016); raiz.classList.add('vivo');
  // Para sacar la imagen fija y las capturas de revisión.
  raiz.__ir = (x) => { visible = false; s = x; dibujar(3, 5); for (let i = 0; i < 40; i++) mundo.paso(s, 3, 0.1, estrecho, camara); dibujar(3, 0.1); };
  requestAnimationFrame(bucle);
}
