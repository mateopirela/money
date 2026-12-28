// Informe de visibilidad: una ciudad de costa en maqueta. Cada ficha verde es una respuesta que nombra a esa clínica.
import { T, Lote, mate, azar, tramo, coche } from './kit.js';
import { viaje } from './motor.js';

const FONDO = '#cfe6e3', TIERRA = '#e9e3d4', ACERA = '#f4efe4', CALLE = '#aebbb8';
const CLINICAS = { b: [12, -8], c: [20, 0], a: [4, 0] }, CASA = [12, 8];

function diente() {
  const s = new T.Shape();
  s.moveTo(0, 0.42); s.bezierCurveTo(0.2, 0.62, 0.6, 0.56, 0.56, 0.12); s.bezierCurveTo(0.53, -0.2, 0.42, -0.72, 0.28, -0.72); s.bezierCurveTo(0.14, -0.72, 0.18, -0.24, 0, -0.24);
  s.bezierCurveTo(-0.18, -0.24, -0.14, -0.72, -0.28, -0.72); s.bezierCurveTo(-0.42, -0.72, -0.53, -0.2, -0.56, 0.12); s.bezierCurveTo(-0.6, 0.56, -0.2, 0.62, 0, 0.42); return s;
}
function clinica(l, x, z, pared, toldo) {
  l.caja('#d9d4c6', x, 0.1, z, 6, 0.08, 6, { r: 0.04 });
  l.caja(pared, x, 0.16, z - 0.5, 4.6, 2, 3.4, { r: 0.12 }).caja('#ffffff', x, 2.12, z - 0.5, 4.8, 0.16, 3.6, { r: 0.05 });
  l.caja('#7fa9b0', x - 1.25, 0.6, z + 1.2, 1.5, 0.95, 0.08, { r: 0.03 }).caja('#7fa9b0', x + 1.25, 0.6, z + 1.2, 1.5, 0.95, 0.08, { r: 0.03 }).caja('#4b6b70', x, 0.16, z + 1.2, 0.7, 1.4, 0.1, { r: 0.03 });
  for (let i = 0; i < 9; i++) l.geom(new T.BoxGeometry(0.52, 0.07, 0.9), i % 2 ? '#ffffff' : toldo, x - 2.08 + i * 0.52, 1.72, z + 1.55, 0, 0.36);
  l.caja(toldo, x, 2.26, z + 1.02, 1.7, 0.14, 0.3).plano(diente(), '#ffffff', x, 3.12, z + 0.94, 0.2);
  l.caja('#6f9f78', x - 2.4, 0.16, z + 2.1, 0.5, 0.4, 0.5, { r: 0.18 }).caja('#6f9f78', x + 2.4, 0.16, z + 2.1, 0.5, 0.4, 0.5, { r: 0.18 }).caja('#d9d4c6', x, 0.14, z + 2.1, 1.1, 0.04, 1.8, { r: 0.01 });
}
function casa(l, x, z, pared, techo, giro = 0, s = 1) {
  const cs = Math.cos(giro), sn = Math.sin(giro), en = (a, b) => [x + a * cs + b * sn, z - a * sn + b * cs];
  l.caja(pared, x, 0.12, z, 2 * s, 1.15 * s, 1.6 * s, { r: 0.05, ry: giro }).tejado(techo, x, 0.12 + 1.15 * s, z, 2.15 * s, 0.75 * s, 1.95 * s, giro);
  let [a, b] = en(0.4 * s, 0.81 * s); l.caja('#7fa9b0', a, 0.12 + 0.45 * s, b, 0.5 * s, 0.42 * s, 0.05, { r: 0.02, ry: giro });
  [a, b] = en(-0.45 * s, 0.81 * s); l.caja('#6b5a4c', a, 0.12, b, 0.4 * s, 0.78 * s, 0.06, { r: 0.02, ry: giro });
}

function crear({ escena, camara, rotulos }) {
  escena.background = new T.Color(FONDO); escena.fog = new T.Fog(FONDO, 58, 118);
  escena.add(new T.HemisphereLight('#ffffff', '#b9c9b6', 2.1));
  const sol = new T.DirectionalLight('#fff1d6', 3.1); sol.position.set(-22, 34, 20); sol.target.position.set(12, 0, -4); sol.castShadow = true;
  Object.assign(sol.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 1, far: 110 }); sol.shadow.mapSize.set(2048, 2048); sol.shadow.bias = -0.0006; sol.shadow.normalBias = 0.04; sol.shadow.radius = 3;
  escena.add(sol, sol.target);
  const rnd = azar(77), l = new Lote(), ocupado = new Set(['12,-8', '20,0', '4,0', '12,8', '4,8', '20,-8']);

  l.caja('#f3e7cc', 27, -0.55, -20, 59, 0.6, 96, { r: 0.3 }).caja(CALLE, 28.6, -0.4, -20, 57, 0.5, 95, { r: 0.1 });
  const claros = ['#fbf6ec', '#f7dfcf', '#f3ead8', '#dfe9e6', '#f6e3b8', '#e8d6cd'], techos = ['#c9694c', '#b85b44', '#6f8f95', '#d58a5c', '#8c6a5c'];
  for (let i = 0; i < 7; i++) for (let j = -7; j < 3; j++) {
    const x = 4 + i * 8, z = j * 8, id = `${x},${z}`; l.caja(ACERA, x, 0, z, 6.5, 0.12, 6.5, { r: 0.05 });
    if (ocupado.has(id)) continue;
    const centro = Math.hypot(x - 32, z + 32);
    if (centro < 21) {
      const n = rnd() < 0.5 ? 1 : 2;
      for (let k = 0; k < n; k++) {
        const h = (4 + rnd() * 9) * (1.25 - centro / 40), w = n === 1 ? 4.4 : 2.6, X = x + (n === 1 ? 0 : k * 3 - 1.5), Z = z + (n === 1 ? 0 : rnd() * 2 - 1), col = claros[Math.floor(rnd() * 4)];
        l.caja(col, X, 0.1, Z, w, h, w, { r: 0.12 }).caja(col, X, h, Z, w * 0.55, 0.7, w * 0.55, { r: 0.08 });
        for (let y = 0.9; y < h - 0.5; y += 0.85) l.caja('#93b7bb', X, y, Z, w + 0.05, 0.36, w + 0.05, { r: 0 });
      }
    } else if (rnd() < 0.24) {
      l.caja('#a9cba4', x, 0.1, z, 5.9, 0.08, 5.9, { r: 0.03 });
      for (let k = 0; k < 7; k++) l.arbol(x - 2.4 + rnd() * 4.8, z - 2.4 + rnd() * 4.8, 0.9 + rnd() * 0.7, ['#5f9c6b', '#7bb07a', '#4d8a63'][k % 3], 0.15);
    } else {
      l.caja('#bfd8b2', x, 0.1, z, 6, 0.05, 6, { r: 0.02 });
      for (const [a, b] of [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.6], [1.5, 1.6]]) {
        if (rnd() < 0.12) { l.arbol(x + a, z + b, 1.5, '#5f9c6b', 0.12); continue; }
        casa(l, x + a, z + b, claros[Math.floor(rnd() * 6)], techos[Math.floor(rnd() * 5)], rnd() < 0.5 ? 0 : Math.PI / 2, 0.95 + rnd() * 0.2);
        if (rnd() < 0.7) l.arbol(x + a + 1.3, z + b + 0.9, 0.7 + rnd() * 0.4, rnd() < 0.5 ? '#6faa74' : '#4d8a63', 0.12);
      }
    }
  }
  for (let z = -52; z < 24; z += 2.6) if (rnd() < 0.8) l.palmera(-1 + rnd() * 0.7, z, 1 + rnd() * 0.5, rnd() * 6);
  // Parque delante de tu clínica, para que la cámara llegue despejada.
  l.caja('#a9cba4', 4, 0.1, 8, 6, 0.06, 6, { r: 0.03 }).cilindro('#f4efe4', 4, 0.12, 8, 1.3, 1.35, 0.16, 28).cilindro('#8cc7cc', 4, 0.2, 8, 1.1, 1.1, 0.1, 28);
  for (const [a, b] of [[1.6, 10.3], [1.5, 6]]) l.arbol(a, b, 1, '#6faa74', 0.12);
  clinica(l, ...CLINICAS.a, '#fffaf0', '#f2a93b'); clinica(l, ...CLINICAS.b, '#dfeaf0', '#4f86a8'); clinica(l, ...CLINICAS.c, '#f8e3da', '#cf6a58');
  // La casa del paciente
  l.caja('#bfd8b2', CASA[0], 0.1, CASA[1], 6, 0.05, 6, { r: 0.02 }); casa(l, CASA[0], CASA[1] - 0.3, '#fffaf0', '#0f7a5c', 0, 1.7);
  l.arbol(9.8, 6.4, 1.5, '#6faa74', 0.12).arbol(14.4, 10.2, 1, '#5f9c6b', 0.12).caja('#d9d4c6', 11.2, 0.12, 10, 0.7, 0.04, 1.8, { r: 0.01 });
  casa(l, 18.5, -9.5, '#f6e3b8', '#6f8f95', 0, 1.1); casa(l, 21.5, -9.5, '#fbf6ec', '#c9694c', 0, 1.1); l.arbol(20, -6.4, 1.3, '#6faa74', 0.12);
  l.caja('#c9a983', -3.6, -0.1, 14, 4.6, 0.14, 0.9, { r: 0.03 });
  escena.add(l.malla());

  const agua = new T.Mesh(new T.PlaneGeometry(400, 400), new T.MeshStandardMaterial({ color: '#b5dcdb', roughness: 0.55 })); agua.rotation.x = -Math.PI / 2; agua.position.y = -0.42; escena.add(agua);
  const espuma = new T.Mesh(new T.PlaneGeometry(0.5, 96), new T.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.75 })); espuma.rotation.x = -Math.PI / 2; espuma.position.set(-2.8, -0.4, -20); escena.add(espuma);

  const barcos = [[-9, 2, 1.2], [-15, -17, 1.5], [-7, 19, 0.9]].map(([x, z, s]) => {
    const b = new Lote(); b.caja('#ffffff', 0, 0, 0, 1.7, 0.34, 0.62, { r: 0.16 }).caja('#d58a5c', 0, 0.3, 0, 1.2, 0.06, 0.4).cilindro('#8a6a4f', 0.1, 0.3, 0, 0.03, 0.03, 2, 6);
    const v = new T.Shape([new T.Vector2(0, 0), new T.Vector2(-0.85, 0), new T.Vector2(0, 1.6)]); b.plano(v, '#fff6e6', 0.05, 0.5, 0, 0.03); const w = new T.Shape([new T.Vector2(0, 0), new T.Vector2(0.55, 0), new T.Vector2(0, 1.3)]); b.plano(w, '#f2a93b', 0.18, 0.5, 0, 0.03);
    const o = b.malla(); o.scale.setScalar(s); o.position.set(x, -0.45, z); o.rotation.y = 0.5; escena.add(o); return { o, x, z };
  });
  const colores = ['#f2a93b', '#ffffff', '#cf6a58', '#4f86a8', '#0f7a5c', '#f6e3b8'];
  const coches = Array.from({ length: 14 }, (_, i) => {
    const o = coche(colores[i % 6]), enX = i % 2 === 0, carril = enX ? [-4, 4, -12, 12, -20, -28, -36][(i / 2) % 7 | 0] : [0, 8, 16, 24, 32, 40, 16][(i / 2) % 7 | 0], sent = i % 4 < 2 ? 1 : -1;
    o.castShadow = false; escena.add(o); return { o, enX, carril: carril + sent * 0.38, sent, v: 1.6 + rnd() * 1.4, f: rnd() * 60 };
  });
  const nubes = [[-10, 13, -26, 1.5], [30, 15, -44, 2], [6, 14, -58, 1.8]].map(([x, y, z, s]) => { const n = new Lote(); n.bola('#ffffff', 0, 0, 0, 1.2, 0.6).bola('#ffffff', 1.2, -0.1, 0.2, 0.9, 0.6).bola('#ffffff', -1.2, -0.15, 0, 0.8, 0.6); const o = n.malla(mate({ emissive: '#dfeeee', emissiveIntensity: 0.35 }), false); o.scale.setScalar(s); o.position.set(x, y, z); escena.add(o); return { o, x }; });

  // Fichas: el número sale del rótulo, que lo escribe el servidor.
  const n = Object.fromEntries(['b', 'c', 'a'].map((k) => [k, Number(rotulos[k]?.dataset.n || 0)]));
  const fichas = [], POR = 9, geo = new Lote(); geo.caja('#ffffff', 0, 0, 0, 0.56, 0.2, 0.56, { r: 0.08 });
  for (const k of ['b', 'c', 'a']) for (let i = 0; i < n[k]; i++) {
    const [x, z] = CLINICAS[k], kk = i % POR;
    fichas.push({ k, x: x - 0.64 + (kk % 3) * 0.64, y: 2.3 + Math.floor(i / POR) * 0.225, z: z - 1.2 + Math.floor(kk / 3) * 0.64, u: (i / Math.max(n.b, 1)) * 0.68 + rnd() * 0.04, g: rnd() * 0.16 - 0.08 });
  }
  const fmat = new T.MeshStandardMaterial({ roughness: 0.6 }), im = new T.InstancedMesh(geo.malla().geometry, fmat, Math.max(1, fichas.length)); im.castShadow = im.receiveShadow = true; im.frustumCulled = false;
  const verde = new T.Color('#0f8f69'), ambar = new T.Color('#f2a93b'); fichas.forEach((f, i) => im.setColorAt(i, f.k === 'a' ? ambar : verde)); escena.add(im);
  const M = new T.Matrix4(), Q = new T.Quaternion(), P = new T.Vector3(), S = new T.Vector3(), E = new T.Euler(); let ultimo = -1, tocado = false;
  function repartir(u) {
    if (u === ultimo) return; ultimo = u; tocado = true;
    fichas.forEach((f, i) => {
      const t = tramo(u, f.u, f.u + 0.28), h = Math.sin(Math.PI * t);
      P.set(CASA[0] + (f.x - CASA[0]) * t, 3.4 + (f.y - 3.4) * t + h * 5, CASA[1] - 0.3 + (f.z - CASA[1] + 0.3) * t);
      Q.setFromEuler(E.set(h * 2.2, f.g + h * 2, h * 1.4)); S.setScalar(t <= 0 ? 0 : Math.min(1, t * 6)); im.setMatrixAt(i, M.compose(P, Q, S));
    });
    im.instanceMatrix.needsUpdate = true;
  }
  const an = (x, y, z, o = {}) => ({ p: new T.Vector3(x, y, z), v: 0, ...o });
  const alto = (k) => 2.5 + Math.ceil(n[k] / POR) * 0.225;
  const anclas = { pregunta: an(12, 4, 7.6, { ox: 0.5 }), a: an(4, alto('a') + 0.5, -0.5), b: an(12, alto('b') + 0.2, -8.5), c: an(20, alto('c') + 0.2, -0.5), arreglo: an(5.6, 2, 1.6, { ox: 0.1, oy: 0.3 }) };
  return {
    anclas,
    claves: [
      { p: [30, 23, 38], a: [13, 1, -5], fov: 32, dx: 0.215, movil: 1.45, dyMovil: 0.16 },
      { p: [20, 7.5, 23], a: [12, 2.6, 7], fov: 30, dx: 0.23, movil: 1.75, dyMovil: 0.16, salto: 1 },
      { p: [27, 15, 28], a: [12, 3, -3], fov: 34, dx: 0.25, movil: 1.75, dyMovil: 0.16 },
      { p: [-3, 7, 18], a: [6, 2.7, -1.6], fov: 34, dx: 0.23, movil: 1.7, dyMovil: 0.16 },
      { p: [8.6, 3.2, 14], a: [4.2, 1.9, 0], fov: 30, dx: 0.23, movil: 1.3, dyMovil: 0.12, salto: 0.4 },
    ],
    sombras: () => { const x = tocado; tocado = false; return x; },
    paso(s, t) {
      repartir(tramo(s, 1.12, 1.95) * 0.999);
      for (const k of coches) { const u = ((k.f + t * k.v) % 62) * k.sent, w = k.sent > 0 ? u : 62 + u; if (k.enX) { k.o.position.set(w - 1, 0.1, k.carril); k.o.rotation.y = k.sent > 0 ? 0 : Math.PI; } else { k.o.position.set(k.carril, 0.1, w - 44); k.o.rotation.y = k.sent > 0 ? -Math.PI / 2 : Math.PI / 2; } }
      for (const b of barcos) { b.o.position.z = b.z + Math.sin(t * 0.12 + b.x) * 3; b.o.position.y = -0.45 + Math.sin(t * 1.1 + b.z) * 0.05; b.o.rotation.z = Math.sin(t * 0.9 + b.x) * 0.04; }
      for (const k of nubes) k.o.position.x = k.x + Math.sin(t * 0.05 + k.x) * 4;
      espuma.scale.x = 1 + Math.sin(t * 0.8) * 0.35;
      anclas.pregunta.v = tramo(s, 0.6, 0.92) * (1 - tramo(s, 1.15, 1.4));
      const ver = tramo(s, 1.7, 1.95); anclas.b.v = anclas.c.v = ver * (1 - tramo(s, 2.5, 2.8)); anclas.a.v = ver * (1 - tramo(s, 3.2, 3.5)); anclas.arreglo.v = tramo(s, 3.65, 3.95);
    },
  };
}
viaje(crear);
