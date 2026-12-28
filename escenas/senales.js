// Lista semanal: la maqueta de un centro de oficinas. Se marcan las torres que acaban de publicar una vacante y, al final, la ciudad se convierte en la lista.
import { T, Lote, mate, azar, tramo, mezcla, coche } from './kit.js';
import { viaje } from './motor.js';

const FONDO = '#e6e2d9', MARCA = '#ffd90f', TINTA = '#171612', PASO = 6.4;
const TONOS = [['#fdfcf8', '#bdb7aa'], ['#f4f1ea', '#aea798'], ['#eae6dc', '#a8a192'], ['#fbf9f3', '#c9c3b6']];
// Las ocho primeras acaban en la lista, en este orden; las tres últimas se marcan y luego se descartan. Son empresas inventadas, las mismas del ejemplo de la página.
const ELEGIDAS = [
  { b: [1, 1], w: 2.7, d: 2.7, h: 8.6, n: 'Tallgrass Pay', r: 'Customer Support Team Lead', l: 'Austin, TX' },
  { b: [-2, 0], w: 2.6, d: 2.4, h: 10.8, n: 'Fernhill Dental Supply', r: 'Customer Care Specialist', l: 'Columbus, OH' },
  { b: [0, -2], w: 2.8, d: 2.3, h: 12.6, n: 'Brightwater Rentals', r: 'Support Operations Manager', l: 'Tampa, FL' },
  { b: [-1, 2], w: 2.6, d: 2.6, h: 5.2, n: 'Pinebox Meals', r: 'Customer Service Representative', l: 'Chicago, IL' },
  { b: [5, -2], w: 2.7, d: 2.4, h: 9.6, n: 'Cobalt Fleet', r: 'Customer Support Specialist', l: 'Phoenix, AZ' },
  { b: [3, 1], w: 2.4, d: 2.6, h: 6.4, n: 'Larkmoor Health', r: 'Member Support Associate', l: 'Denver, CO' },
  { b: [3, -1], w: 2.5, d: 2.5, h: 11.6, n: 'Oakline Software', r: 'Technical Support Engineer', l: 'Remote, US' },
  { b: [2, -3], w: 2.5, d: 2.5, h: 10, n: 'Sundial Learning', r: 'Head of Customer Support', l: 'Remote, US' },
  { b: [2, 0], w: 2.4, d: 2.4, h: 7.6 }, { b: [-3, -2], w: 2.6, d: 2.6, h: 9 }, { b: [4, -3], w: 2.4, d: 2.4, h: 8 },
];
const HOJA = { x: 6, z: 1, w: 21, h: 22.4, fila: 2.28 };

/** Una torre de maqueta: núcleo oscuro y forjados claros, como cartón cortado a láser. */
function torre(l, x, z, w, d, h, tipo, [claro, nucleo], y = 0) {
  const op = { r: 0 };
  if (tipo === 0) { // forjados
    l.caja(nucleo, x, y, z, w - 0.22, h, d - 0.22, op);
    for (let k = 0; k <= h - 0.1; k += 0.42) l.caja(claro, x, y + k, z, w, 0.24, d, op);
    l.caja(claro, x, y + h - 0.12, z, w, 0.3, d, op);
  } else if (tipo === 1) { // costillas verticales
    l.caja(nucleo, x, y, z, w - 0.2, h, d - 0.2, op).caja(claro, x, y, z, w, 0.5, d, op).caja(claro, x, y + h - 0.35, z, w, 0.4, d, op);
    const nx = Math.round(w / 0.36), nz = Math.round(d / 0.36);
    for (let i = 0; i <= nx; i++) l.caja(claro, x - w / 2 + 0.07 + i * (w - 0.14) / nx, y, z, 0.14, h, d, op);
    for (let i = 1; i < nz; i++) l.caja(claro, x, y, z - d / 2 + 0.07 + i * (d - 0.14) / nz, w, h, 0.14, op);
  } else { // retícula
    l.caja(nucleo, x, y, z, w - 0.24, h, d - 0.24, op);
    for (let k = 0; k <= h - 0.2; k += 0.62) l.caja(claro, x, y + k, z, w, 0.2, d, op);
    for (const i of [-1, -0.34, 0.34, 1]) l.caja(claro, x + i * (w / 2 - 0.09), y, z, 0.18, h, d, op).caja(claro, x, y, z + i * (d / 2 - 0.09), w, h, 0.18, op);
    l.caja(claro, x, y + h - 0.1, z, w, 0.26, d, op);
  }
}
const azotea = (l, x, y, z, w, d, claro, nucleo) => l.caja(nucleo, x + w * 0.12, y, z - d * 0.1, w * 0.42, 0.5, d * 0.4, { r: 0 }).caja(claro, x - w * 0.27, y, z + d * 0.22, w * 0.2, 0.26, d * 0.26, { r: 0 });

function lona(w, h, pinta) {
  const c = document.createElement('canvas'), k = 1024 / Math.max(w, h); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
  const dibuja = () => { pinta(c.getContext('2d'), c.width, c.height, k); t.needsUpdate = true; }; dibuja();
  document.fonts?.load('700 40px "Schibsted Grotesk"').then(dibuja, () => {});
  return t;
}
const LETRA = '"Schibsted Grotesk","Helvetica Neue",Arial,sans-serif';

function crear({ escena, r }) {
  const movil = innerWidth / innerHeight < 0.95;
  r.localClippingEnabled = true;
  escena.background = new T.Color(FONDO); escena.fog = new T.Fog(FONDO, 52, 118);
  escena.add(new T.HemisphereLight('#ffffff', '#d8d1c2', 2));
  const sol = new T.DirectionalLight('#fff6e6', 3); sol.position.set(-30, 34, 16); sol.castShadow = true;
  Object.assign(sol.shadow.camera, { left: -46, right: 46, top: 36, bottom: -36, near: 1, far: 110 }); sol.shadow.mapSize.setScalar(movil ? 2048 : 4096); sol.shadow.bias = -0.0006; sol.shadow.normalBias = 0.04; escena.add(sol, sol.target);

  const rnd = azar(29), suelo = new Lote(), l = new Lote(), ocupadas = new Set(ELEGIDAS.map((e) => e.b.join()));
  suelo.caja('#d3cdc0', 0, -0.4, 0, 170, 0.4, 130, { r: 0 });
  for (let i = -9; i <= 9; i++) for (let j = -7; j <= 4; j++) {
    const x = i * PASO, z = j * PASO, lejos = Math.hypot(i * 0.8, j) > 6.4;
    suelo.caja('#efece4', x, 0, z, PASO - 1.7, 0.12, PASO - 1.7, { r: 0.05 });
    if (i === 0 && j === 0) continue;
    if (ocupadas.has(`${i},${j}`)) { // la torre elegida va sola en su manzana, con unos árboles
      for (const [a, b] of [[-1.9, 1.9], [1.9, 1.9], [-1.9, -1.9], [1.9, -1.9]]) l.arbol(x + a, z + b, 0.62, '#dcd7ca', 0.1);
      continue;
    }
    const centro = Math.max(0, 1 - Math.hypot(i - 1, j + 1) / 8), bajo = Math.abs(i - 1.5) < 2.6 && j > 0, alto = () => (j >= 2 || bajo ? 1.1 + rnd() * (i > 2 ? 2.2 : 1.1) : 2 + centro * 6.5 * (0.45 + rnd() * 0.8) + rnd() * 2), tono = () => TONOS[Math.floor(rnd() * 4)];
    if (rnd() < 0.42 || lejos) { const t = tono(), h = alto(), w = 3 + rnd() * 1.2, d = 3 + rnd() * 1.2; torre(l, x, z, w, d, h, lejos ? 0 : Math.floor(rnd() * 3), t, 0.12); if (rnd() < 0.5 && h > 4) { torre(l, x, z, w * 0.66, d * 0.66, h * 0.35, 0, t, 0.12 + h); azotea(l, x, 0.12 + h * 1.35, z, w * 0.66, d * 0.66, ...t); } else azotea(l, x, 0.2 + h, z, w, d, ...t); }
    else for (const [a, b] of [[-1.12, -1.12], [1.12, -1.12], [-1.12, 1.12], [1.12, 1.12]]) {
      if (rnd() < 0.14) { l.arbol(x + a, z + b, 0.8, '#d6d0c2', 0.1); l.arbol(x + a + 0.6, z + b - 0.4, 0.62, '#dcd7ca', 0.1); continue; }
      const t = tono(), h = alto() * (0.6 + rnd() * 0.5); torre(l, x + a, z + b, 1.95, 1.95, h, Math.floor(rnd() * 3), t, 0.12); azotea(l, x + a, 0.2 + h, z + b, 1.95, 1.95, ...t);
    }
  }
  // La plaza
  for (let k = 0; k < 16; k++) { const a = k * Math.PI / 8; l.arbol(Math.cos(a) * 1.85, Math.sin(a) * 1.85, 0.66, k % 2 ? '#d6d0c2' : '#dfdacd', 0.1); }
  l.cilindro('#fdfcf8', 0, 0.12, 0, 0.85, 0.95, 0.16, 32).cilindro('#c3bdaf', 0, 0.28, 0, 0.72, 0.72, 0.03, 32).cilindro('#fdfcf8', 0, 0.28, 0, 0.14, 0.2, 0.6, 16);
  const base = suelo.malla(); escena.add(base);

  const grises = new Lote(), torres = ELEGIDAS.map((e, i) => {
    const x = e.b[0] * PASO, z = e.b[1] * PASO, tipo = [2, 0, 1][i % 3], g = new Lote(), t = TONOS[i % 4];
    torre(grises, x, z, e.w, e.d, e.h, tipo, t, 0.12); azotea(grises, x, 0.2 + e.h, z, e.w, e.d, ...t);
    torre(g, 0, 0, e.w + 0.03, e.d + 0.03, e.h, tipo, [MARCA, '#8a6a00']); azotea(g, 0, e.h + 0.08, 0, e.w + 0.03, e.d + 0.03, MARCA, '#e0b800');
    const corte = new T.Plane(new T.Vector3(0, -1, 0), 0), mat = mate({ clippingPlanes: [corte], emissive: '#ffc800', emissiveIntensity: 0.3 });
    const m = g.malla(mat); m.castShadow = false; m.position.set(x, 0.13, z); escena.add(m);
    return { ...e, i, x, z, m, corte, v: -1 };
  });
  l.partes.push(...grises.partes);
  const ciudad = l.malla(); escena.add(ciudad);

  // El cartel de la vacante, en la torre protagonista
  const T0 = torres[0], cartel = new T.Mesh(new T.PlaneGeometry(2.3, 3.5), new T.MeshBasicMaterial({ map: lona(2.3, 3.5, (g, W, H) => { g.fillStyle = TINTA; g.fillRect(0, 0, W, H); g.fillStyle = MARCA; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.font = `800 ${W * 0.29}px ${LETRA}`; g.fillText('We’re', W * 0.09, H * 0.27); g.fillText('hiring', W * 0.09, H * 0.46); g.fillStyle = '#fff'; g.font = `600 ${W * 0.108}px ${LETRA}`; g.fillText('Customer', W * 0.1, H * 0.73); g.fillText('Support', W * 0.1, H * 0.81); g.fillText('Team Lead', W * 0.1, H * 0.89); }), transparent: true }));
  cartel.position.set(T0.x, 5.1, T0.z + T0.d / 2 + 0.12); escena.add(cartel);

  // La hoja
  const hoja = new T.Mesh(new T.PlaneGeometry(HOJA.w, HOJA.h), new T.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, toneMapped: false, map: lona(HOJA.w, HOJA.h, (g, W, H, k) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H); g.fillStyle = TINTA; g.textBaseline = 'alphabetic';
    g.font = `800 ${1.15 * k}px ${LETRA}`; g.fillText('Customer support', 1.2 * k, 2.1 * k); g.font = `500 ${0.62 * k}px ${LETRA}`; g.fillStyle = '#5d594f'; g.textAlign = 'right'; g.fillText('Example issue', W - 1.2 * k, 2.05 * k); g.textAlign = 'left';
    ELEGIDAS.slice(0, 8).forEach((e, i) => { const y = (3.1 + i * HOJA.fila) * k; g.fillStyle = '#d9d4c8'; g.fillRect(1.2 * k, y, W - 2.4 * k, 0.05 * k); g.fillStyle = TINTA; g.font = `700 ${0.86 * k}px ${LETRA}`; g.fillText(e.n, 5.6 * k, y + 1.08 * k); g.fillStyle = '#5d594f'; g.font = `500 ${0.66 * k}px ${LETRA}`; g.fillText(e.r, 5.6 * k, y + 1.84 * k); });
  }) }));
  hoja.rotation.x = -Math.PI / 2; hoja.position.set(HOJA.x, 0.42, HOJA.z); hoja.renderOrder = 1; escena.add(hoja);
  const sombraHoja = new T.Mesh(new T.PlaneGeometry(HOJA.w + 0.9, HOJA.h + 0.9), new T.MeshBasicMaterial({ color: '#8d8675', transparent: true, opacity: 0, depthWrite: false })); sombraHoja.rotation.x = -Math.PI / 2; sombraHoja.position.set(HOJA.x + 0.45, 0.3, HOJA.z + 0.45); escena.add(sombraHoja);

  // La lectura: una franja de luz que recorre la ciudad y marca al pasar
  const barrido = new T.Mesh(new T.PlaneGeometry(0.5, 72), new T.MeshBasicMaterial({ color: MARCA, transparent: true, opacity: 0, depthWrite: false })); barrido.rotation.x = -Math.PI / 2; barrido.position.set(0, 0.16, -9); escena.add(barrido);
  const estelaG = new T.PlaneGeometry(9, 72); { const n = estelaG.attributes.position, c = new Float32Array(n.count * 4); for (let i = 0; i < n.count; i++) c.set([1, 0.85, 0.06, n.getX(i) > 0 ? 0.42 : 0], i * 4); estelaG.setAttribute('color', new T.BufferAttribute(c, 4)); }
  const estela = new T.Mesh(estelaG, new T.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false })); estela.rotation.x = -Math.PI / 2; escena.add(estela);

  const coches = [[0, 2.5, 3.1, 1], [9, 2.5, 2.4, 1], [4, 0.5, 2.8, -1], [-12, 1.5, 3.3, 1], [15, 1.5, 2.7, -1], [-7, -0.5, 3, -1]].map(([x0, j, v, s], i) => { const c = coche(i % 3 ? '#fdfcf8' : '#33312b'); c.traverse((o) => { o.castShadow = false; }); if (s < 0) c.rotation.y = Math.PI; c.scale.setScalar(1.05); escena.add(c); return { c, x0, z: j * PASO + s * 0.36, v: v * s }; });

  let sucia = true, plano = -1;
  const an = (x, y, z, o = {}) => ({ p: new T.Vector3(x, y, z), v: 0, ...o }), sobre = (i, o) => an(torres[i].x, torres[i].h + 1.1, torres[i].z, o);
  const anclas = { vacante: an(T0.x + 1.5, T0.h + 1.6, T0.z + 1.3, { ox: movil ? 0.6 : 0.1 }), uno: sobre(2), dos: sobre(6), tres: sobre(0), entra: an(T0.x, T0.h + 1.1, T0.z, { ox: 0.5 }), fuera: an(torres[8].x, torres[8].h + 1.1, torres[8].z, { ox: 0.3 }) };
  return {
    anclas,
    claves: [
      { p: [-9, 15, 45], a: [5, 7, -2], fov: 32, dx: 0.13, dy: -0.235, movil: 1.12, dyMovil: -0.08, corto: [0.12, 0.09], salto: 2 },
      { p: [T0.x - 6.5, 6.6, T0.z + 20], a: [T0.x + 0.3, 5, T0.z], fov: 32, dx: 0.21, movil: 1.75, dyMovil: 0.08, salto: 3 },
      { p: [3, 44, 31], a: [6.5, 2, -4.5], fov: 32, dx: 0.17, dy: -0.05, movil: 1.5, dyMovil: 0.14, salto: 4 },
      { p: [T0.x + 1, 9.5, T0.z + 25.5], a: [T0.x + 3.4, 5.4, T0.z - 2], fov: 32, dx: 0.21, movil: 1.75, dyMovil: 0.12, salto: 4 },
      { p: [HOJA.x, 43, HOJA.z + 12], a: [HOJA.x, 0, HOJA.z], fov: 32, dx: 0.2, movil: 1.78, dyMovil: 0.17, salto: 5 },
    ],
    sombras: () => { const x = sucia; sucia = false; return x; },
    paso(s, t, dt, estrecho) {
      const aire = estrecho ? 1.6 : 1; escena.fog.near = 52 * aire; escena.fog.far = 118 * aire;
      const k = tramo(s, 3.15, 3.62), en = tramo(s, 1.3, 1.95), linea = mezcla(-34, 40, (s < 1.3 ? 0 : Math.min(1, (s - 1.3) / 0.62)));
      if (k !== plano) { plano = k; sucia = true; ciudad.scale.y = Math.max(0.001, 1 - k); ciudad.visible = k < 0.995; }
      const o = tramo(s, 3.58, 3.86); hoja.material.opacity = o; sombraHoja.material.opacity = o * 0.35; hoja.visible = sombraHoja.visible = o > 0.001;
      const vb = en > 0 && en < 1 ? Math.sin(Math.PI * en) : 0; barrido.material.opacity = vb; estela.material.opacity = vb; barrido.visible = estela.visible = vb > 0.01; barrido.position.x = linea; estela.position.set(linea - 4.5, 0.15, -9);
      for (const o of torres) {
        const fuera = o.i > 7; let v = fuera ? 0 : 1 - tramo(s, 0.15 + (o.i % 4) * 0.08, 0.6 + (o.i % 4) * 0.05);
        if (o.i === 0) v = Math.max(v, tramo(s, 0.62, 0.98)); else v = Math.max(v, tramo(linea, o.x - 1, o.x + 7));
        if (fuera) v *= 1 - tramo(s, 2.55 + (o.i - 8) * 0.05, 2.92 + (o.i - 8) * 0.03);
        const c = tramo(s, 3.34 + (o.i % 8) * 0.03, 3.76 + (o.i % 8) * 0.028);
        if (v !== o.v) { o.v = v; o.m.visible = v > 0.002; o.corte.constant = 0.12 + (o.h + 1.2) * v; }
        if (fuera) continue;
        if (c > 0) { // la torre se tumba y cae en su fila
          o.corte.constant = 99; const fz = HOJA.z - HOJA.h / 2 + 3.1 + o.i * HOJA.fila + HOJA.fila / 2, e = mezcla(1, 1.35 / o.w, c);
          o.m.position.set(mezcla(o.x, HOJA.x - HOJA.w / 2 + 1.35, c), mezcla(0.13, 1.1, c) + Math.sin(Math.PI * c) * 5, mezcla(o.z, fz, c)); o.m.rotation.z = -Math.PI / 2 * tramo(c, 0.15, 0.95); o.m.scale.set(e, mezcla(1, 3.1 / (o.h + 0.6), c), e);
        } else if (o.m.scale.x !== 1 || o.m.rotation.z) { o.m.position.set(o.x, 0.13, o.z); o.m.rotation.z = 0; o.m.scale.set(1, 1, 1); o.corte.constant = 0.12 + (o.h + 1.2) * v; }
      }
      const vc = tramo(s, 0.72, 0.92) * (1 - tramo(s, 1.35, 1.6)); cartel.material.opacity = vc; cartel.visible = vc > 0.01;
      for (const { c, x0, z, v } of coches) { c.position.set(((x0 + v * t * 0.8 + 900 * 60) % 60) - 30, 0, z); c.visible = k < 0.05; }
      anclas.vacante.v = tramo(s, 0.72, 0.97) * (1 - tramo(s, 1.1, 1.35));
      for (const [n, a] of [['uno', 1.72], ['tres', 1.8], ['dos', 1.88]]) anclas[n].v = estrecho && n === 'dos' ? 0 : tramo(s, a, a + 0.1) * (1 - tramo(s, 2.15, 2.4));
      anclas.entra.v = tramo(s, 2.72, 2.95) * (1 - tramo(s, 3.08, 3.25)); anclas.fuera.v = tramo(s, 2.78, 2.98) * (1 - tramo(s, 3.08, 3.25));
    },
  };
}
viaje(crear);
