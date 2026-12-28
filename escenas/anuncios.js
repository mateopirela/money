// Anuncios: un plató rosa. La bolsa del producto, las reseñas que llegan volando, el anuncio que se monta con ellas,
// el que se tira por no tener fuente y la pared con los ocho terminados (son los ejemplos reales de la web).
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { T, Lote, mate, azar, tramo, mezcla } from './kit.js';
import { viaje } from './motor.js';

const ROSA = '#ff8dbb', TINTA = '#1b0c13', AMARILLO = '#ffdf3d', ROJO = '#f23c22', BLANCO = '#fffaf4', LETRA = '"Archivo", "Helvetica Neue", Arial, sans-serif';
const MONTAJE = 20, CRIBA = 48, PARED = 78;
const VERDE = '#1f4d3a';

const imagen = (url) => new Promise((ok, mal) => new T.TextureLoader().load(url, (t) => { t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; ok(t); }, undefined, mal));

function lienzo(w, h, pinta) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; pinta(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8; return t;
}
/** Texto con saltos de línea; entre [corchetes] va subrayado con rotulador. */
function parrafo(g, texto, x, y, ancho, alto) {
  let X = x, dentro = false;
  for (const palabra of texto.split(' ')) {
    if (palabra[0] === '[') dentro = true;
    const limpia = palabra.replace(/[[\]]/g, ''), w = g.measureText(`${limpia} `).width;
    if (X + g.measureText(limpia).width > x + ancho) { X = x; y += alto; }
    if (dentro) { g.fillStyle = AMARILLO; g.fillRect(X - 6, y - alto * 0.76, w + 6, alto * 0.98); }
    g.fillStyle = TINTA; g.fillText(limpia, X, y); X += w;
    if (palabra.endsWith(']')) dentro = false;
  }
  return y;
}
function estrella(g, x, y, r) { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * 0.42 : r; g.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q); } g.closePath(); g.fill(); }
const resena = (texto, n) => lienzo(780, 440, (g, w, h) => {
  g.fillStyle = BLANCO; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 5; i++) { g.fillStyle = i < n ? ROJO : '#e7d9d6'; estrella(g, 66 + i * 50, 68, 23); }
  g.font = `600 48px ${LETRA}`; parrafo(g, texto, 44, 164, w - 84, 62);
  g.font = `500 28px ${LETRA}`; g.fillStyle = '#69505a'; g.fillText('Verified buyer', 44, h - 36);
});

/** Lámina con canto: la imagen (o un trozo) delante. `trozo` = [x0, y0, x1, y1] de 0 a 1 desde arriba a la izquierda. */
function lamina(textura, w, h, { trozo, canto = '#fff', fondo = 0.07 } = {}) {
  const g = new T.BoxGeometry(w, h, fondo);
  if (trozo) { const uv = g.attributes.uv, [a, b, c, d] = trozo; for (let i = 16; i < 20; i++) uv.setXY(i, mezcla(a, c, uv.getX(i)), 1 - mezcla(d, b, uv.getY(i))); }
  const m = new T.MeshStandardMaterial({ color: canto, roughness: 0.8 }), f = textura ? new T.MeshBasicMaterial({ map: textura, toneMapped: false }) : m; // el papel se ve con su color exacto
  const o = new T.Mesh(g, [m, m, m, m, f, m]); o.castShadow = o.receiveShadow = true; return o;
}

/** Bolsa con cierre: dos caras abombadas que siguen el contorno del dibujo de la etiqueta. */
function bolsa(textura, alto = 4.4) {
  const ancho = alto * 676 / 972, NX = 28, NY = 44, g = new T.Group();
  const borde = (v) => (v < 0.13 ? 0.045 : mezcla(0.047, 0.019, tramo(v, 0.12, 0.7))) + 0.05 * tramo(v, 0.965, 1) ** 2;
  for (const cara of [1, -1]) {
    const pos = [], uvs = [], idx = [];
    for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) {
      const u = i / NX, v = j / NY, l = borde(v), x = mezcla(l, 1 - l, u), k = 2 * u - 1;
      const panza = 0.6 * (1 - k ** 4) ** 0.8 * tramo(v, 0.08, 0.62) * (1 - 0.35 * tramo(v, 0.86, 1)), arruga = 0.018 * Math.sin(v * 21 + u * 5) * Math.abs(k) ** 3 * tramo(v, 0.15, 0.3);
      pos.push((x - 0.5) * ancho, (1 - v) * alto, cara * (panza + 0.025 + arruga)); uvs.push(x, 1 - mezcla(0.004, 0.99, v));
    }
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const a = j * (NX + 1) + i, b = a + NX + 1; idx.push(...(cara > 0 ? [a, b, a + 1, b, b + 1, a + 1] : [a, a + 1, b, b, a + 1, b + 1])); }
    const q = new T.BufferGeometry(); q.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); q.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2)); q.setIndex(idx); q.computeVertexNormals();
    const o = new T.Mesh(q, new T.MeshStandardMaterial({ map: cara > 0 ? textura : null, color: cara > 0 ? '#fff' : VERDE, roughness: 0.42, metalness: 0.05, side: T.DoubleSide })); o.castShadow = true; g.add(o);
  }
  return g;
}

function ciclorama(x0, x1) {
  const perfil = [[34, 0], [-4, 0]]; for (let i = 1; i <= 14; i++) { const a = i / 14 * Math.PI / 2; perfil.push([-4 - Math.sin(a) * 6, 6 - Math.cos(a) * 6]); } perfil.push([-10, 40]);
  const pos = [], idx = []; for (const [z, y] of perfil) pos.push(x0, y, z, x1, y, z);
  for (let i = 0; i < perfil.length - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  const o = new T.Mesh(g, new T.MeshLambertMaterial({ color: ROSA, side: T.DoubleSide })); o.receiveShadow = true; return o;
}
function foco(luz, x, z, alto, haciaX) {
  const ry = Math.atan2(haciaX - x, 5 - z + 0.01), l = new Lote(), todo = new T.Group();
  l.cilindro('#2b1c22', 0, 0, 0, 0.05, 0.05, alto, 8); for (let i = 0; i < 3; i++) { const a = i * 2.1; l.geom(new T.CylinderGeometry(0.03, 0.03, 1.5, 6), '#2b1c22', Math.cos(a) * 0.45, 0.45, Math.sin(a) * 0.45, -a, 0, 0.95); }
  const caja = new T.Group(), c = new Lote(); c.geom(new T.CylinderGeometry(1.55, 0.45, 0.95, 4, 1).rotateY(Math.PI / 4).rotateX(Math.PI / 2), '#2b1c22', 0, 0, 0); caja.add(c.malla());
  const cara = new T.Mesh(new T.PlaneGeometry(2.1, 2.1), luz); cara.position.z = 0.49; caja.add(cara); caja.position.y = alto; caja.rotation.set(0.28, ry, 0, 'YXZ'); todo.add(caja, l.malla()); todo.position.set(x, 0, z); return todo;
}
function camaraFoto() {
  const l = new Lote();
  l.caja('#2b1c22', 0, -0.32, 0, 1.05, 0.72, 0.5, { r: 0.09 }).caja('#2b1c22', 0, 0.36, 0, 0.44, 0.2, 0.36, { r: 0.05 }).geom(new T.CylinderGeometry(0.3, 0.33, 0.55, 28), '#3a2830', 0, 0.02, -0.46, 0, Math.PI / 2).geom(new T.CylinderGeometry(0.33, 0.33, 0.1, 28), ROJO, 0, 0.02, -0.66, 0, Math.PI / 2).caja(ROJO, 0.4, 0.4, 0, 0.16, 0.07, 0.16);
  for (let i = 0; i < 3; i++) { const a = i * Math.PI * 2 / 3 + 0.5; l.geom(new T.CylinderGeometry(0.045, 0.035, 3.1, 8), '#2b1c22', Math.cos(a) * 0.55, -1.75, Math.sin(a) * 0.55, -a, 0, 0.35); }
  return l.malla();
}
const croqueta = (l, x, y, z, ry, s = 1) => l.caja('#b06a38', x, y, z, 0.56 * s, 0.34 * s, 0.46 * s, { r: 0.12, ry });

const RESENAS = [
  ['The chews are soft enough for my senior dog who is missing half his teeth.', 5], ['One chew with breakfast and that is it.', 5], ['I like that I can actually read the ingredient list.', 5], ['Pricey for a bag that lasts one month.', 3],
  ['Ordered Monday, on my porch Thursday. The bag was sealed and fresh.', 5], ['We are on bag number four.', 5], ['My cat stole one. She was fine. The dog was offended.', 5], ['He sniffed it and walked away.', 2],
];

const crear = (tx) => ({ T: _, r, escena, camara }) => {
  escena.background = new T.Color(ROSA); escena.fog = new T.Fog(ROSA, 40, 95);
  const pm = new T.PMREMGenerator(r); escena.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; escena.environmentIntensity = 0.34; r.toneMapping = T.NoToneMapping;
  escena.add(new T.HemisphereLight('#ffffff', '#ffd3e2', 1.12));
  const sol = new T.DirectionalLight('#fff3e4', 1.5); sol.castShadow = true; Object.assign(sol.shadow.camera, { left: -14, right: 14, top: 12, bottom: -10, near: 1, far: 60 }); sol.shadow.mapSize.set(2048, 2048); sol.shadow.bias = -0.0006; sol.shadow.normalBias = 0.04; sol.shadow.radius = 5; escena.add(sol, sol.target);
  escena.add(ciclorama(-60, 150));
  const l = new Lote(), luz = new T.MeshBasicMaterial({ color: '#fffdf6' });

  // Plató de la bolsa
  l.cilindro(BLANCO, 0, 0, 0, 2.7, 2.7, 0.5, 72).cilindro(ROJO, 0, 0.5, 0, 1.95, 1.95, 0.7, 64);
  l.caja(AMARILLO, -3.5, 0, -2.4, 1.7, 3, 1.7, { r: 0.05 }).cilindro(AMARILLO, 3.2, 0, -2.9, 0.9, 0.9, 1.5, 40).geom(new T.SphereGeometry(0.72, 40, 28), ROJO, 3.2, 2.2, -2.9);
  for (const [x, y, z, a] of [[-1.7, 0.5, 1.7, 0.4], [-1.15, 0.5, 2.05, -0.5], [-1.45, 0.84, 1.85, 0.9], [1.75, 0.5, 1.6, 0.2], [2.7, 0, 2.6, 0.7], [-3.1, 0, 2.3, 1.2]]) croqueta(l, x, y, z, a);
  const focos = [foco(luz, -7.9, -1.9, 6.2, 0), foco(luz, 8, -2.1, 6.4, 0), foco(luz, MONTAJE - 4.9, -2.6, 7.4, MONTAJE)]; escena.add(...focos);
  const pouch = bolsa(tx.bolsa); pouch.position.set(0, 1.2, 0); escena.add(pouch);
  const foto = camaraFoto(); foto.position.set(MONTAJE + 3.75, 2.62, 1.2); foto.scale.setScalar(0.85); foto.rotation.y = 0.85; escena.add(foto);

  // En la portada, cuatro anuncios de pie a los lados
  const alza = [[0, -6.3, 2.35, -1.7, 0.36], [4, -4.7, 0, 0.5, 0.42], [7, 6.0, 3.3, -1.7, -0.3]].map(([i, x, y, z, ry], k) => { const o = lamina(tx.ej[i], 2.6, 3.25); o.position.set(x, y + 1.63, z); o.rotation.set(-0.05, ry, 0); o.userData = { x, y: y + 1.63, k }; escena.add(o); return o; });
  l.caja(BLANCO, -6.3, 0, -1.8, 3, 2.33, 1.3, { r: 0.05 }).caja(BLANCO, 6.0, 0, -1.8, 3, 3.28, 1.3, { r: 0.05 });

  // Reseñas: salen de los lados y se quedan alrededor de la bolsa
  const rnd = azar(12), sitio = [[-4.3, 5.7, -1.6], [-4.5, 3.5, 0.4], [3.95, 6.1, -1.4], [4.1, 3.95, 0.2], [-1.6, 7.7, -2.6], [2.0, 8.0, -2.6], [-4.4, 1.35, 1.8], [-4.9, 7.6, -3]];
  const cartas = RESENAS.map(([t, n], i) => { const o = lamina(resena(t, n), 2.75, 1.55, { canto: BLANCO }); o.userData = { p: new T.Vector3(...sitio[i]), d: new T.Vector3((i % 2 ? 1 : -1) * (16 + rnd() * 8), 6 + rnd() * 10, 8 + rnd() * 6), g: (rnd() - 0.5) * 0.24, i }; escena.add(o); return o; });
  const clave = lamina(resena('My picky beagle spits out everything. [She takes these like a treat,] no cheese needed.', 5), 3.9, 2.2, { canto: BLANCO }); escena.add(clave);

  // El anuncio se monta con trozos del ejemplo 01: titular, cita, estrellas y foto
  const AW = 5, AH = 6.25, AY = 4.1, corte = 400.5 / 720, trozos = [];
  l.caja(AMARILLO, MONTAJE, 0, -0.5, 6.2, 0.7, 2.6, { r: 0.05 }).caja('#2b1c22', MONTAJE, 0.7, -0.62, 0.2, 6.6, 0.16).caja('#2b1c22', MONTAJE, 0.72, -0.3, AW + 0.4, 0.16, 0.6);
  const base = lamina(null, AW, AH); base.position.set(MONTAJE, AY, -0.25); escena.add(base);
  const crema = new T.Mesh(new T.PlaneGeometry(AW * corte, AH), new T.MeshStandardMaterial({ color: '#faf7ed', roughness: 0.8 })); crema.position.set(MONTAJE - AW / 2 + AW * corte / 2, AY, -0.205); escena.add(crema);
  for (const [nombre, a, b, c, d] of [['titular', 0, 0, corte, 0.445], ['cita', 0, 0.445, corte, 0.785], ['firma', 0, 0.785, corte, 1], ['foto', corte, 0, 1, 1]]) {
    const o = lamina(tx.ej[0], (c - a) * AW, (d - b) * AH, { trozo: [a, b, c, d], canto: nombre === 'foto' ? '#fff' : '#faf7ed' });
    o.userData = { nombre, fin: new T.Vector3(MONTAJE - AW / 2 + (a + c) / 2 * AW, AY + AH / 2 - (b + d) / 2 * AH, -0.16) }; escena.add(o); trozos.push(o);
  }
  const salida = { titular: [new T.Vector3(MONTAJE - 6, 9, 5), 0.5], cita: [new T.Vector3(MONTAJE - 7, 3.4, 6), 0.9], firma: [new T.Vector3(MONTAJE - 5, 0.9, 6), 0.7], foto: [new T.Vector3(MONTAJE + 4.6, 4.2, 4.5), -0.9] };

  // La criba: cuatro anuncios en la balda; el que no tiene fuente se cae a la papelera
  l.caja(ROJO, CRIBA + 0.2, 0, -0.9, 12.6, 2.1, 1.7, { r: 0.05 });
  const buenos = [[1, -4.7], [3, -1.55], [5, 4.8]].map(([i, x]) => { const o = lamina(tx.ej[i], 2.8, 3.5); o.position.set(CRIBA + x, 2.1 + 1.75, -0.7); o.rotation.x = -0.09; escena.add(o); return o; });
  const malo = new T.Group(), carton = lamina(lienzo(720, 900, (g) => {
    g.fillStyle = '#f7c948'; g.fillRect(0, 0, 720, 900); g.fillStyle = '#fff'; g.fillRect(0, 470, 720, 430);
    g.fillStyle = TINTA; g.font = `800 112px ${LETRA}`; ['The #1', 'dog chew in', 'America'].forEach((t, i) => g.fillText(t, 40, 140 + i * 118, 640));
    g.drawImage(tx.bolsa.image, 240, 505, 240, 345); g.font = `700 28px ${LETRA}`; g.fillText('NorthPaw', 40, 860);
  }), 2.8, 3.5); carton.position.y = 1.75; malo.add(carton); escena.add(malo);
  const cubo = new Lote(), CX = CRIBA + 1.6, CZ = 2.7; cubo.geom(new T.CylinderGeometry(1.75, 1.4, 2.1, 48, 1, true), '#2b1c22', 0, 1.05, 0).geom(new T.CylinderGeometry(1.4, 1.4, 0.05, 40), '#2b1c22', 0, 0.03, 0).geom(new T.TorusGeometry(1.75, 0.07, 10, 56), '#2b1c22', 0, 2.1, 0, 0, Math.PI / 2);
  const papelera = cubo.malla(mate({ side: T.DoubleSide })); papelera.position.set(CX, 0, CZ); escena.add(papelera);

  // La pared de terminados
  const pared = new Lote(); pared.caja(ROJO, PARED, 0, -3.6, 15.4, 9.6, 0.4, { r: 0.05 }); croqueta(pared, PARED - 7.4, 0, -1.6, 0.4, 1.3); croqueta(pared, PARED - 6.5, 0, -1.1, -0.3, 1.3); escena.add(pared.malla());
  const finales = tx.ej.map((t, i) => { const o = lamina(t, 3.3, 4.125); o.position.set(PARED - 5.4 + (i % 4) * 3.6, i < 4 ? 7.05 : 2.6, -3.3); o.userData = { z: -3.3, i }; escena.add(o); return o; });
  // Entre plató y plató: atrezo bajo y un raíl con focos, para que el vuelo no pase por el vacío
  const rail = new Lote(); rail.caja('#2b1c22', 40.5, 9.7, -3, 55, 0.14, 0.14, { r: 0.03 });
  for (let x = 15; x < 67; x += 4.6) rail.cilindro('#2b1c22', x, 9.05, -3, 0.04, 0.04, 0.7, 6).geom(new T.CylinderGeometry(0.26, 0.4, 0.8, 20), '#2b1c22', x, 8.75, -2.85, 0, -0.5).geom(new T.CylinderGeometry(0.34, 0.34, 0.05, 20), BLANCO, x, 8.38, -2.64, 0, -0.5);
  escena.add(rail.malla(mate(), false));
  for (const x of [26.4, 61.5]) {
    if (x > 40) l.geom(new T.CylinderGeometry(0.42, 0.42, 4.4, 32), AMARILLO, x, 0.42, -2.6, 0.12, 0, Math.PI / 2).geom(new T.CylinderGeometry(0.16, 0.16, 4.44, 20), '#2b1c22', x, 0.42, -2.6, 0.12, 0, Math.PI / 2);
    croqueta(l, x + 1.2, 0, 1.4, x, 1.4); croqueta(l, x - 1.6, 0, 0.6, x * 2, 1.4);
  }
  for (const [x, c, h] of [[26.3, ROJO, 1.4], [27.8, AMARILLO, 0.8], [65, AMARILLO, 1.5], [66.7, ROJO, 0.8]]) l.caja(c, x, 0, -3.4, 1.4, h, 1.4, { r: 0.05, ry: 0.2 });
  escena.add(l.malla());

  const flash = new T.PointLight('#ffffff', 0, 30, 1.2); flash.position.set(MONTAJE + 4, 4.6, 4); escena.add(flash);
  let antes = -1, sucia = true; const aux = new T.Vector3(), aux2 = new T.Vector3();
  const an = (x, y, z, o = {}) => ({ p: new T.Vector3(x, y, z), v: 0, ...o });
  const anclas = { fuente: an(MONTAJE - AW / 2 + 0.1, 3.4, 0.1, { ox: 1 }), foto: an(MONTAJE + 1.35, 6.15, 0.1, { ox: 0.32 }), sin: an(CX, 5.2, CZ, { ox: 0.5 }) };
  return {
    anclas,
    claves: [
      { p: [0, 4.6, 21.5], a: [0, 3.35, 0], fov: 32, dx: 0, dy: -0.02, movil: 1.12, dyMovil: 0.045, corto: [0.34, -0.085] },
      { p: [2.6, 5.2, 21.5], a: [0.1, 4.35, 0], fov: 31, dx: 0.215, movil: 1.18, dyMovil: 0.17 },
      { p: [MONTAJE - 2.2, 4.9, 18.5], a: [MONTAJE + 0.1, 4.0, 0], fov: 31, dx: -0.2, movil: 1.25, dyMovil: 0.18, salto: 0.6 },
      { p: [CRIBA + 3, 5.9, 24.5], a: [CRIBA + 0.5, 3.0, 0], fov: 32, dx: 0.19, movil: 1.35, dyMovil: 0.17, salto: 0.6 },
      { p: [PARED - 2.6, 5.2, 24.5], a: [PARED + 0.3, 4.75, -3], fov: 32, dx: 0.18, movil: 1.2, dyMovil: 0.17, salto: 0.6 },
    ],
    sombras: () => { const x = sucia; sucia = false; return x; },
    paso(s, t, dt, estrecho) {
      if (Math.abs(s - antes) > 0.0005) { sucia = true; antes = s; }
      const xs = [0, 0, MONTAJE, CRIBA, PARED], i = Math.min(3, Math.floor(s)), cx = mezcla(xs[i], xs[i + 1], s - i); sol.target.position.set(cx, 2, 0); sol.position.set(cx - 9, 17, 15);
      pouch.rotation.y = Math.sin(t * 0.55) * 0.22 + tramo(s, 0, 1) * 0.12;
alza.forEach((o, k) => { const { x, y } = o.userData, v = 1 - tramo(s, 0.05 + k * 0.05, 0.5 + k * 0.05); o.position.set(x * (estrecho ? 0.47 : 1), (estrecho ? 3.4 : y) + (1 - v) * 11, o.position.z); if (estrecho) o.position.z = -1.95; o.visible = v > 0.01 && !(estrecho && k === 1); });
      focos[0].position.x = -7.9 - tramo(s, 0, 0.7) * 13;
      for (const o of cartas) {
        const { p, d, g, i: n } = o.userData, v = tramo(s, 0.15 + n * 0.055, 0.6 + n * 0.045), fuera = tramo(s, 1.15 + n * 0.02, 1.65 + n * 0.02);
        aux.copy(d).lerp(p, v); aux.y += Math.sin(t * 0.8 + n * 1.7) * 0.1 + fuera * 13; if (estrecho) aux.x *= mezcla(1, 0.62, v); o.position.copy(aux); o.rotation.set(0, (1 - v) * 2.4 * (n % 2 ? 1 : -1) - p.x * 0.05 + 0.12, g + (1 - v) * 0.8); o.visible = s > 0.1 && fuera < 0.99;
      }
      // La reseña clave: primero delante de la bolsa y luego viaja al anuncio
      const llega = tramo(s, 0.3, 0.95), va = tramo(s, 1.15, 1.75);
      aux.set(-12, 9, 10).lerp(aux2.set(estrecho ? 0.2 : 1.3, 2.05, 3.6), llega); aux.lerp(aux2.set(MONTAJE - 1.6, 3.0, 2.2), va); aux.y += Math.sin(Math.PI * va) * 2.2; clave.position.copy(aux);
      clave.rotation.set(0, (1 - llega) * -2 + 0.12, -0.05 * (1 - va)); clave.scale.setScalar(Math.max(0.001, 1 - tramo(s, 1.62, 1.82))); clave.visible = s > 0.25 && s < 1.83;
      for (const [k, o] of trozos.entries()) {
        const { nombre, fin } = o.userData, [de, giro] = salida[nombre], v = nombre === 'cita' ? tramo(s, 1.6, 1.86) : tramo(s, 1.3 + k * 0.07, 1.72 + k * 0.05);
        if (nombre === 'cita') { o.position.set(MONTAJE - 1.6, 3.0, 2.0).lerp(fin, v); o.rotation.y = 0; o.scale.setScalar(Math.max(0.001, tramo(s, 1.58, 1.72))); } else { o.position.copy(de).lerp(fin, v); o.rotation.y = giro * (1 - v); o.rotation.z = (1 - v) * 0.3; o.scale.setScalar(Math.max(0.001, tramo(s, 1.15, 1.35))); }
        o.visible = s > 1.12;
      }
      if (estrecho) { anclas.fuente.ox = 0.06; anclas.fuente.oy = 0; anclas.fuente.p.y = 1.75; }
      const dis = tramo(s, 1.66, 1.72) * (1 - tramo(s, 1.72, 1.86)); flash.intensity = dis * 34;
      anclas.fuente.v = anclas.foto.v = tramo(s, 1.84, 1.98) * (1 - tramo(s, 2.12, 2.35));
      // Cae hacia delante, da la vuelta en el aire y entra en la papelera
      const cae = tramo(s, 2.62, 2.98); malo.position.set(CRIBA + 1.6, mezcla(2.1, 0.5, cae ** 2) + Math.sin(Math.PI * cae) * 1.7, mezcla(-0.7, CZ - 0.1, cae)); malo.rotation.set(-0.09 - Math.sin(Math.PI * cae) * 0.5 - cae * 0.12, 0, -0.26 * cae);
      anclas.sin.v = tramo(s, 2.86, 3) * (1 - tramo(s, 3.15, 3.35));
      finales.forEach((o) => { const v = tramo(s, 3.28 + o.userData.i * 0.055, 3.6 + o.userData.i * 0.055); o.position.z = o.userData.z + (1 - v) * 9; o.position.y = (o.userData.i < 4 ? 7.05 : 2.6) + (1 - v) * 7; o.rotation.set((1 - v) * 0.9, (1 - v) * 0.6, 0); o.visible = v > 0.01; });
    },
  };
};

const cargar = (n) => imagen(`/examples/0${n}.webp`);
if (document.querySelector('[data-viaje]')) {
  Promise.all([imagen('/assets/pouch.webp'), Promise.all([1, 2, 3, 4, 5, 6, 7, 8].map(cargar)), ...['500', '600', '700', '800'].map((p) => document.fonts.load(`${p} 40px Archivo`))])
    .then(([bolsaTx, ej]) => viaje(crear({ bolsa: bolsaTx, ej }))).catch((err) => console.warn('3D scene unavailable', err?.message));
}
