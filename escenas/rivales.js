// Vigilancia: una calle de tiendas vista de frente, como un cartel. La cámara va de escaparate en escaparate,
// enseña lo que cambia (un precio, un producto, un anuncio, un agotado) y acaba con todo dentro del sobre del lunes.
import { T, Lote, mate, azar, tramo, mezcla, coche, redondeado } from './kit.js';
import { viaje } from './motor.js';

const C = { cielo: '#ffcb45', lejos: '#f9b934', lejos2: '#fcc23c', granate: '#4a1020', tomate: '#e2401f', verde: '#1f6b4a', rosa: '#f3a0a0', crema: '#fff4dc', ladrillo: '#b9482f', azul: '#2f5fa8', acera: '#e9cfa0', calle: '#8c4a3c', latón: '#e0a63c' };
const FOV = 24, ALTO = 2 * Math.tan((FOV / 2) * Math.PI / 180);

/** Encuadre: h son las unidades de mundo que caben en vertical; `pie` es la altura que toca el borde de abajo. */
function toma(x, h, movil, { ay = 2, pie = -0.75, desde = 0, alza = 0.35, dx = 0 } = {}) {
  return { p: [x + desde, ay + alza, h / ALTO], a: [x, ay, 0], fov: FOV, dx, dy: (ay - pie) / h - 0.5, movil, dyMovil: (ay - pie) / (h * movil) - 0.5, salto: 0 };
}

const lienzos = [];
function lamina(w, h, pinta, px = 220) {
  const c = document.createElement('canvas'); c.width = Math.round(w * px); c.height = Math.round(h * px);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
  const hacer = () => { const g = c.getContext('2d'); g.save(); g.scale(px, px); g.textAlign = 'center'; g.textBaseline = 'middle'; pinta(g, w, h); g.restore(); t.needsUpdate = true; };
  hacer(); lienzos.push(hacer); return Object.assign(t, { hacer });
}
const letra = (g, texto, x, y, alto, color, { ancho = 99, peso = 800, estira = 'expanded', al = 'center' } = {}) => { g.font = `${peso} ${alto}px Archivo, "Arial Black", Arial, sans-serif`; if ('fontStretch' in g) g.fontStretch = estira; g.textAlign = al; g.fillStyle = color; g.fillText(texto, x, y, ancho); };
const plancha = (w, h, mapa) => new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: mapa, toneMapped: false }));
const fondo = (g, w, h, color) => { g.fillStyle = color; g.fillRect(0, 0, w, h); };

/** Cartel de dos caras que gira sobre su eje horizontal: 0 enseña el antes, 1 el después. */
function volteo(w, h, antes, despues, borde = C.granate) {
  const o = new T.Group(), l = new Lote(); l.plano(redondeado(w, h, 0.1), borde, 0, 0, -0.04, 0.08);
  o.add(l.malla(mate({ side: T.DoubleSide })));
  const A = plancha(w - 0.12, h - 0.12, lamina(w - 0.12, h - 0.12, antes)), B = plancha(w - 0.12, h - 0.12, lamina(w - 0.12, h - 0.12, despues));
  A.position.z = 0.075; B.position.z = -0.075; B.rotation.x = Math.PI; o.add(A, B); return o;
}
const gira = (u) => { const x = tramo(u, 0, 0.72); return Math.PI * x + Math.sin(tramo(u, 0.6, 1) * Math.PI * 2) * 0.09; };

function hervidor(l, x, y, z, s, c, metal = C.granate) {
  const p = [[0, 0], [0.5, 0], [0.52, 0.06], [0.36, 0.62], [0.3, 0.7], [0, 0.7]].map(([a, b]) => new T.Vector2(a * s, b * s));
  l.geom(new T.LatheGeometry(p, 36), c, x, y, z).geom(new T.CylinderGeometry(0.29 * s, 0.31 * s, 0.06 * s, 28), metal, x, y + 0.72 * s, z).bola(metal, x, y + 0.82 * s, z, 0.075 * s);
  const v = (a, b) => new T.Vector3(a * s, b * s, 0);
  l.geom(new T.TubeGeometry(new T.CatmullRomCurve3([v(-0.42, 0.12), v(-0.72, 0.16), v(-0.74, 0.5), v(-0.82, 0.78), v(-1.02, 0.8)]), 28, 0.045 * s, 10), c, x, y, z);
  l.geom(new T.TubeGeometry(new T.CatmullRomCurve3([v(0.3, 0.68), v(0.62, 0.78), v(0.82, 0.66), v(0.78, 0.3), v(0.72, 0.16)]), 24, 0.055 * s, 10), metal, x, y, z);
}
function gotero(l, x, y, z, s, c) {
  l.geom(new T.LatheGeometry([[0.1, 0], [0.16, 0.02], [0.46, 0.5], [0.5, 0.5], [0.5, 0.54], [0.42, 0.54], [0.1, 0.06]].map(([a, b]) => new T.Vector2(a * s, b * s)), 36), c, x, y + 0.52 * s, z)
    .geom(new T.CylinderGeometry(0.36 * s, 0.36 * s, 0.05 * s, 32), c, x, y + 0.52 * s, z).geom(new T.TorusGeometry(0.15 * s, 0.04 * s, 8, 24), c, x + 0.5 * s, y + 0.78 * s, z)
    .geom(new T.LatheGeometry([[0, 0], [0.34, 0], [0.4, 0.1], [0.36, 0.34], [0.26, 0.46], [0.28, 0.5], [0, 0.5]].map(([a, b]) => new T.Vector2(a * s, b * s)), 32), '#fff', x, y, z);
}
function jarra(l, x, y, z, s, c) {
  l.geom(new T.LatheGeometry([[0, 0], [0.4, 0], [0.46, 0.12], [0.42, 0.44], [0.22, 0.72], [0.22, 0.86], [0.31, 1.02], [0.27, 1.02], [0.17, 0.86], [0, 0.86]].map(([a, b]) => new T.Vector2(a * s, b * s)), 40), c, x, y, z).geom(new T.CylinderGeometry(0.25 * s, 0.25 * s, 0.13 * s, 28), '#a9744a', x, y + 0.8 * s, z);
}
const taza = (l, x, y, z, s, c) => l.cilindro(c, x, y, z, 0.17 * s, 0.13 * s, 0.24 * s, 20).geom(new T.TorusGeometry(0.08 * s, 0.025 * s, 6, 16), c, x + 0.19 * s, y + 0.13 * s, z);
const bolsa = (l, x, y, z, s, c, e) => l.caja(c, x, y, z, 0.4 * s, 0.66 * s, 0.24 * s, { r: 0.04 }).caja(e, x, y + 0.18 * s, z + 0.115 * s, 0.28 * s, 0.26 * s, 0.02, { r: 0 }).caja(c, x, y + 0.64 * s, z, 0.4 * s, 0.09 * s, 0.07 * s, { r: 0.02 });

function toldo(l, x, y, w, a, b, sale = 1.05, cae = 0.5) {
  const n = Math.max(3, Math.round(w / 0.52)) | 1, p = w / n, ang = Math.atan2(cae, sale), largo = Math.hypot(sale, cae);
  for (let i = 0; i < n; i++) {
    const c = i % 2 ? b : a, X = x - w / 2 + p * (i + 0.5);
    l.geom(new T.BoxGeometry(p, 0.06, largo), c, X, y - cae / 2, sale / 2 + 0.1, 0, ang);
    l.geom(new T.CylinderGeometry(p / 2, p / 2, 0.05, 18, 1, false, 0, Math.PI), c, X, y - cae - 0.02, sale + 0.1, 0, Math.PI / 2, 0).caja(c, X, y - cae - 0.04, sale + 0.1, p, 0.09, 0.05, { r: 0 });
  }
}

/** Fachada de frente en z = 0. Los huecos van de izquierda a derecha: ['v', ancho] escaparate, ['p', ancho] puerta. */
function tienda(l, luz, x, huecos, o) {
  const pilar = 0.36, w = huecos.reduce((s, [, a]) => s + a + pilar, pilar), alto = 4.05, hondo = 2.6, y0 = 0.08, base = 0.62, din = 2.72;
  let cur = x - w / 2; const centros = [];
  l.caja(o.pared, cur + pilar / 2, y0, -0.3, pilar, alto, 0.6, { r: 0.03 });
  for (const [tipo, a] of huecos) {
    const cx = cur + pilar + a / 2; centros.push(cx);
    if (tipo === 'v') l.caja(o.zocalo, cx, y0, -0.25, a, base - y0, 0.5, { r: 0 }).caja(o.marco, cx, base - 0.02, 0.02, a + 0.06, 0.09, 0.24, { r: 0.02 }).caja('#f6d9a4', cx, base, -0.85, a, 0.05, 1.3, { r: 0 });
    else l.caja(o.marco, cx, y0, -0.5, a, din - y0, 0.1, { r: 0.02 }).caja('#ffd98c', cx, 1.02, -0.44, a - 0.36, 1.35, 0.04, { r: 0.02 }).cilindro(C.latón, cx + a / 2 - 0.13, 1.0, -0.4, 0.03, 0.03, 0.5, 8).caja('#d9b98a', cx, 0, 0.1, a + 0.2, 0.1, 0.7, { r: 0.02 });
    for (const s of [-1, 1]) l.caja(o.marco, cx + s * (a / 2 - 0.035), tipo === 'v' ? base : y0, 0, 0.07, din - (tipo === 'v' ? base : y0), 0.12, { r: 0 });
    l.caja(o.marco, cx, din - 0.07, 0, a, 0.08, 0.12, { r: 0 }); if (tipo === 'v') l.caja(o.marco, cx, din - 0.42, 0, a, 0.045, 0.08, { r: 0 });
    luz.caja(o.interior ?? '#ffdf9c', cx, y0, -hondo + 0.1, a + pilar, din, 0.05, { r: 0 });
    cur += pilar + a; l.caja(o.pared, cur + pilar / 2, y0, -0.3, pilar, alto, 0.6, { r: 0.03 });
  }
  l.caja(o.zocalo, x, y0, 0.03, w + 0.06, 0.16, 0.1, { r: 0 }).caja(o.pared, x, din, -0.3, w, alto - din + y0, 0.6, { r: 0.03 }).caja('#7a4a38', x, y0 - 0.02, -1.4, w, 0.05, 2.5, { r: 0 }).caja('#8f5a44', x, din + 0.1, -1.5, w - 0.1, 0.08, 2.3, { r: 0 });
  l.caja(o.cornisa, x, alto - 0.02, -0.24, w + 0.24, 0.2, 0.82, { r: 0.04 }).caja(o.cornisa, x, din + 0.12, 0.02, w + 0.1, 0.1, 0.2, { r: 0.02 });
  if (o.remate === 'arco') { const s = new T.Shape(); s.moveTo(-1.7, 0); s.absarc(0, 0, 1.7, Math.PI, 0, true); l.geom(new T.ExtrudeGeometry(s, { depth: 0.4, bevelEnabled: false, curveSegments: 32 }).scale(1, 0.42, 1), o.pared, x, alto + 0.16, -0.5).bola(o.cornisa, x, alto + 0.98, -0.3, 0.13); }
  if (o.remate === 'escalon') l.caja(o.pared, x, alto + 0.16, -0.3, w * 0.46, 0.42, 0.5, { r: 0.03 }).caja(o.cornisa, x, alto + 0.56, -0.28, w * 0.46 + 0.16, 0.12, 0.62, { r: 0.03 });
  if (o.remate === 'bolas') for (const s of [-1, 1]) l.caja(o.cornisa, x + s * (w / 2 - 0.2), alto + 0.14, -0.25, 0.34, 0.24, 0.34, { r: 0.03 }).bola(o.cornisa, x + s * (w / 2 - 0.2), alto + 0.54, -0.25, 0.19);
  toldo(l, x, din + 0.1, w - 0.1, ...o.toldo);
  const sw = Math.min(w - 0.5, o.ancho ?? w - 0.8), r = plancha(sw, 0.72, lamina(sw, 0.72, (g, W, H) => { fondo(g, W, H, o.rotulo[0]); letra(g, o.nombre, W / 2, H * 0.54, 0.44, o.rotulo[1], { ancho: W - 0.4 }); }));
  l.caja(o.rotulo[1], x, 3.0, 0.02, sw + 0.12, 0.84, 0.12, { r: 0.02 }); r.position.set(x, 3.42, 0.095);
  return { centros, r, w };
}

function persona(ropa, piel, pelo, bolso) {
  const l = new Lote(); l.geom(new T.CapsuleGeometry(0.2, 0.52, 6, 16), ropa, 0, 0.92, 0).bola(piel, 0, 1.5, 0, 0.17).geom(new T.SphereGeometry(0.185, 16, 10, 0, 7, 0, 1.7), pelo, 0, 1.53, -0.02);
  for (const s of [-1, 1]) l.cilindro(C.granate, s * 0.09, 0.03, 0, 0.065, 0.055, 0.56, 10).caja(C.granate, s * 0.09, 0, 0.05, 0.12, 0.08, 0.24, { r: 0.03 });
  if (bolso) l.caja(bolso, 0.31, 0.55, 0, 0.14, 0.34, 0.3, { r: 0.02 }).geom(new T.TorusGeometry(0.1, 0.014, 6, 14, Math.PI), C.granate, 0.31, 0.88, 0, Math.PI / 2);
  return l.malla();
}
const maceta = (l, x, z, s, c = C.tomate) => l.cilindro(c, x, 0.05, z, 0.27 * s, 0.2 * s, 0.4 * s, 18).bola(C.verde, x, 0.78 * s, z, 0.38 * s, 1.1).bola('#2c8259', x + 0.13 * s, 0.98 * s, z + 0.1 * s, 0.22 * s);
function farola(l, x) { l.cilindro(C.granate, x, 0, 2.05, 0.05, 0.08, 3.5, 10).cilindro(C.granate, x, 0, 2.05, 0.14, 0.17, 0.3, 12).caja(C.granate, x, 3.3, 2.05, 0.9, 0.06, 0.06, { r: 0.02 }); for (const s of [-1, 1]) l.bola('#fff3cf', x + s * 0.42, 3.14, 2.05, 0.17); }

function crear({ escena, camara }) {
  escena.background = new T.Color(C.cielo);
  escena.add(new T.HemisphereLight('#fff3d8', '#e59a62', 2.1));
  const sol = new T.DirectionalLight('#ffe9c4', 2.7); sol.position.set(-14, 17, 24); sol.castShadow = true; sol.target.position.set(10, 0, 0);
  Object.assign(sol.shadow.camera, { left: -34, right: 34, top: 14, bottom: -14, near: 1, far: 90 }); sol.shadow.mapSize.set(4096, 2048); sol.shadow.bias = -0.0006; sol.shadow.normalBias = 0.03; escena.add(sol, sol.target);
  const l = new Lote(), luz = new Lote(), rnd = azar(7);

  // Suelo y ciudad lejana, en dos tintas
  l.caja(C.acera, 8, -0.42, 0.4, 120, 0.5, 5.4, { r: 0 }).caja('#fff0cb', 8, -0.42, 3.15, 120, 0.51, 0.22, { r: 0 }).caja(C.calle, 8, -0.62, 13, 160, 0.4, 20, { r: 0 });
  for (let x = -50; x < 66; x += 1.6) l.caja('#d8b984', x, 0.07, 0.6, 0.025, 0.02, 5, { r: 0 });
  for (let x = -50; x < 66; x += 3) l.caja('#ffd98c', x, -0.22, 7.6, 1.5, 0.02, 0.16, { r: 0 });
  const bruma = new Lote();
  for (let k = 0; k < 2; k++) for (let x = -56; x < 74;) { const w = 2.4 + rnd() * 3.4, h = (k ? 4.6 : 3.4) + rnd() * 3; bruma.caja(k ? C.lejos2 : C.lejos, x + w / 2, 0, -14 - k * 8, w, h, 1, { r: 0 }); if (rnd() < 0.28) bruma.cilindro(k ? C.lejos2 : C.lejos, x + w / 2, h + 0.5, -14 - k * 8, 0.55, 0.55, 0.9, 12).geom(new T.ConeGeometry(0.62, 0.45, 12), k ? C.lejos2 : C.lejos, x + w / 2, h + 1.6, -14 - k * 8).caja(k ? C.lejos2 : C.lejos, x + w / 2, h, -14 - k * 8, 0.7, 0.5, 0.1, { r: 0 }); x += w + rnd() * 0.8; }
  escena.add(bruma.malla(new T.MeshBasicMaterial({ vertexColors: true }), false));

  const pon = (x, h, o) => { const t = tienda(l, luz, x, h, o); escena.add(t.r); return t; };
  const crema = { marco: C.crema, zocalo: C.granate, cornisa: C.crema };
  pon(-21.2, [['v', 2.6], ['p', 1.1]], { ...crema, pared: C.azul, toldo: [C.crema, C.azul], rotulo: [C.crema, C.azul], interior: '#1d3f78', nombre: 'BOOKS', remate: 'bolas' });
  pon(-15.2, [['p', 1.1], ['v', 3.1]], { ...crema, pared: '#e98a6a', toldo: ['#fff', C.tomate], rotulo: [C.granate, C.crema], interior: '#8c3a22', nombre: 'BAKERY', remate: 'arco' });
  const tw = pon(-6, [['v', 4.3], ['p', 1.25], ['v', 3.5]], { ...crema, pared: C.verde, marco: '#f7e3b6', toldo: [C.crema, C.verde], rotulo: [C.crema, C.verde], interior: '#0f4a34', nombre: 'TIDEWATER KETTLE', remate: 'escalon', ancho: 7.6 });
  const od = pon(12.4, [['v', 4], ['p', 1.25], ['v', 2.4]], { ...crema, pared: C.ladrillo, toldo: [C.rosa, C.granate], rotulo: [C.granate, '#ffd3cb'], interior: '#5e1a22', nombre: 'ODDFELLOW POUR', remate: 'arco', ancho: 7 });
  pon(20.4, [['v', 2.5], ['p', 1.1]], { ...crema, pared: C.rosa, toldo: [C.crema, C.verde], rotulo: [C.verde, C.crema], interior: '#8a3b44', nombre: 'FLOWERS', remate: 'bolas' });
  const tu = pon(28.6, [['v', 3], ['p', 1.3], ['v', 3]], { ...crema, pared: C.crema, marco: C.tomate, cornisa: C.tomate, zocalo: C.tomate, toldo: ['#fff', C.tomate], rotulo: [C.tomate, '#fff'], interior: '#8c2413', nombre: 'YOUR STORE', remate: 'escalon' });
  pon(37.6, [['p', 1.1], ['v', 3.1]], { ...crema, pared: C.verde, toldo: [C.crema, C.verde], rotulo: [C.crema, C.verde], interior: '#0f4a34', nombre: 'SHOES', remate: 'bolas' });

  // Escaparates
  const [v1, , v2] = tw.centros, [w1, , w2] = od.centros, ys = 0.67;
  l.cilindro(C.crema, v1 - 0.8, ys, -0.72, 0.72, 0.76, 0.2, 36); hervidor(l, v1 - 0.75, ys + 0.2, -0.72, 1.32, C.tomate);
  for (const [x, c] of [[v1 + 0.6, '#fff'], [v1 + 1.72, C.rosa]]) taza(l, x, ys, -0.6, 1, c);
  const est = (x, w, y) => l.caja('#c98a4c', x, y, -2.1, w, 0.06, 0.4, { r: 0.01 });
  for (const [x, w] of [[v1, 3.6], [v2, 3], [w1, 3.4], [w2, 1.9]]) for (const y of [1.3, 1.95]) { est(x, w, y); for (let k = -w / 2 + 0.25; k < w / 2 - 0.1; k += 0.5) (rnd() < 0.5 ? taza(l, x + k, y + 0.06, -2.05, 1, [C.tomate, '#fff', C.azul, C.verde][Math.floor(rnd() * 4)]) : bolsa(l, x + k, y + 0.06, -2.05, 0.62, [C.granate, C.azul, C.ladrillo][Math.floor(rnd() * 3)], C.crema)); }
  l.cilindro(C.crema, v2 - 0.7, ys, -0.72, 0.62, 0.66, 0.2, 36);
  const nuevo = new Lote(); gotero(nuevo, 0, 0, 0, 1.12, C.azul); const gote = nuevo.malla(); escena.add(gote);
  bolsa(l, w1 - 1.7, ys, -0.8, 1.2, C.verde, C.crema); l.cilindro(C.crema, w1 - 0.6, ys, -0.72, 0.66, 0.7, 0.2, 36);
  const jl = new Lote(); jarra(jl, 0, 0, 0, 1.12, '#e9e2d3'); const servidor = jl.malla(); escena.add(servidor);
  taza(l, w2 - 0.6, ys, -0.6, 1.3, C.tomate); hervidor(l, w2 + 0.35, ys, -0.8, 0.8, C.azul);
  for (const [i, c] of [[0, C.azul], [2, C.verde]]) { l.cilindro(C.rosa, tu.centros[i], ys, -0.72, 0.5, 0.54, 0.16, 30); hervidor(l, tu.centros[i] + 0.1, ys + 0.16, -0.72, 0.95, c); }
  for (const [x, z, c] of [[-24.6, 0.9, C.tomate], [-18.7, 0.7, C.granate], [-11, 0.75, C.tomate], [7.7, 0.8, C.azul], [17.2, 0.8, C.verde], [24, 0.7, C.tomate]]) maceta(l, x, z, 1.05, c);
  for (const x of [18.8, 19.6, 20.3]) { l.caja('#c98a4c', x, 0.06, 1.15, 0.6, 0.42, 0.5, { r: 0.03 }); for (let k = 0; k < 7; k++) l.bola([C.tomate, '#fff', C.rosa, C.cielo][Math.floor(rnd() * 4)], x - 0.2 + rnd() * 0.4, 0.62 + rnd() * 0.2, 1 + rnd() * 0.3, 0.11); }
  for (const x of [-11.6, -0.72, 16.9, 23.7, 34]) farola(l, x);
  l.arbol(-25, 1.6, 3, C.verde).arbol(41.4, 1.4, 3, C.verde);

  // Solar entre las dos rivales, con la valla del anuncio
  const vx = 3.35; l.caja(C.ladrillo, vx, 0.06, -1.6, 8.6, 1.5, 0.3, { r: 0.02 }).caja(C.crema, vx, 1.54, -1.6, 8.7, 0.12, 0.42, { r: 0.02 });
  for (let k = 0; k < 5; k++) l.bola(['#2c8259', C.verde][k % 2], vx - 3.6 + k * 1.8, 0.4, -1, 0.62, 0.9);
  for (const s of [-1.9, 1.9]) l.caja(C.granate, vx + s, 0.06, -0.3, 0.16, 1.4, 0.16, { r: 0.02 });
  l.caja(C.granate, vx, 0.98, -0.25, 6, 3.05, 0.14, { r: 0.04 }).caja(C.crema, vx, 0.9, 0, 6.1, 0.09, 0.5, { r: 0.02 });
  const anuncio = (g, w, h) => {
    fondo(g, w, h, C.tomate); g.fillStyle = C.cielo; g.beginPath(); g.arc(w * 0.81, h * 0.56, 1.02, 0, 7); g.fill();
    letra(g, 'Boils in', 0.3, 0.62, 0.5, '#fff', { al: 'left' }); letra(g, '3 minutes.', 0.3, 1.16, 0.5, '#fff', { al: 'left' }); letra(g, 'Pours like a pro.', 0.3, 1.8, 0.27, '#fff', { al: 'left', peso: 600 });
    g.save(); g.translate(w * 0.81, h * 0.79); g.scale(0.82, 0.82); g.fillStyle = C.granate; g.beginPath(); g.moveTo(-0.62, 0); g.lineTo(0.62, 0); g.lineTo(0.42, -1); g.lineTo(-0.42, -1); g.fill(); g.lineWidth = 0.11; g.strokeStyle = C.granate; g.lineCap = 'round'; g.beginPath(); g.moveTo(-0.55, -0.2); g.bezierCurveTo(-1.15, -0.2, -0.75, -1, -1.2, -1.12); g.moveTo(0.4, -0.95); g.bezierCurveTo(1.25, -1.2, 1.1, -0.4, 0.75, -0.3); g.stroke(); g.beginPath(); g.arc(0, -1.12, 0.12, 0, 7); g.fill(); g.restore();
  };
  const mapaAd = lamina(5.7, 2.75, anuncio); const cartel = plancha(5.7, 2.75, mapaAd); cartel.position.set(vx, 2.5, -0.17); escena.add(cartel);
  let dia = 1; const mapaDias = lamina(1.7, 1.05, (g, w, h) => { fondo(g, w, h, '#fff'); letra(g, String(dia), w / 2, 0.44, 0.66, C.granate); letra(g, dia === 1 ? 'day running' : 'days running', w / 2, 0.86, 0.19, C.granate, { peso: 600, estira: 'normal' }); });
  const dias = new T.Group(); { const m = new Lote(); m.plano(redondeado(1.82, 1.17, 0.1), C.granate, 0, 0, -0.04, 0.08); const f = plancha(1.7, 1.05, mapaDias); f.position.z = 0.075; dias.add(m.malla(), f); dias.position.set(vx + 2.02, 0.98, 0.42); dias.rotation.z = -0.05; escena.add(dias); }

  escena.add(l.malla()); escena.add(luz.malla(new T.MeshBasicMaterial({ vertexColors: true }), false));

  const caraPrecio = (n, f, t, tacha) => (g, w, h) => { fondo(g, w, h, f); letra(g, n, w / 2, h * 0.53, h * 0.62, t); if (tacha) { g.strokeStyle = C.tomate; g.lineWidth = 0.08; g.beginPath(); g.moveTo(0.15, h * 0.68); g.lineTo(w - 0.15, h * 0.34); g.stroke(); } };
  const precio = volteo(1.75, 1.15, caraPrecio('$95', '#fff', C.granate), caraPrecio('$76', C.cielo, C.granate)); precio.position.set(v1 + 1.22, 1.42, 0.42); escena.add(precio);
  const pn = volteo(1.5, 1.1, (g, w, h) => { fondo(g, w, h, C.cielo); letra(g, 'New', w / 2, 0.3, 0.3, C.tomate); letra(g, '$34', w / 2, 0.7, 0.46, C.granate); }, () => {}); const cuelga = new T.Group(); cuelga.add(pn);
  const agotado = volteo(1.95, 1.0, caraPrecio('$48', '#fff', C.granate), (g, w, h) => { fondo(g, w, h, C.tomate); letra(g, 'Sold out', w / 2, h * 0.53, 0.34, '#fff'); }); agotado.position.set(w1 + 0.85, 1.45, 0.42); escena.add(agotado);
  const cuerdas = new Lote(); for (const [o, a] of [[precio, 1.75], [agotado, 1.95]]) for (const s of [-1, 1]) cuerdas.cilindro(C.granate, o.position.x + s * a * 0.5, o.position.y, 0.42, 0.02, 0.02, 2.5 - o.position.y, 6); escena.add(cuerdas.malla()); { const c2 = new Lote(); for (const s of [-1, 1]) c2.cilindro(C.granate, s * 0.75, 0, 0, 0.02, 0.02, 1.1, 6); cuelga.add(c2.malla()); cuelga.position.set(v2 + 0.85, 1.42, 0.42); escena.add(cuelga); }

  // El sobre del lunes, delante de tu tienda
  const K = 0.8, sx = 28.6, sz = 2.0, sobre = new T.Group(); sobre.position.set(sx, 0.08, sz); sobre.scale.setScalar(K);
  { const a = new Lote(), W = 4.6, H = 2.15; a.caja('#ead9b4', 0, 0, -0.32, W, H, 0.06, { r: 0.02 });
    const frente = new T.Shape(); frente.moveTo(-W / 2, 0); frente.lineTo(W / 2, 0); frente.lineTo(W / 2, H); frente.lineTo(0, H * 0.52); frente.lineTo(-W / 2, H); frente.closePath(); a.plano(frente, '#ffffff', 0, 0, 0.22, 0.05);
    const solapa = new T.Shape(); solapa.moveTo(-W / 2, 0); solapa.lineTo(W / 2, 0); solapa.lineTo(0, 1.0); solapa.closePath(); a.plano(solapa, '#f6e7c4', 0, H, -0.36, 0.05, 0, -0.16);
    for (const s of [-1, 1]) a.caja('#f1e2bd', s * (W / 2 - 0.02), 0, -0.05, 0.05, H, 0.56, { r: 0 });
    sobre.add(a.malla(mate({ emissive: '#fff', emissiveIntensity: 0.3 })));
    const sello = plancha(2.3, 0.5, lamina(2.3, 0.5, (g, w, h) => { g.clearRect(0, 0, w, h); letra(g, 'Monday', w / 2, h * 0.54, 0.44, C.tomate); })); sello.material.transparent = true; sello.position.set(0, 0.55, 0.31); sobre.add(sello); escena.add(sobre); }
  const mini = [
    [volteo(1.35, 0.9, caraPrecio('$76', C.cielo, C.granate), caraPrecio('$76', C.cielo, C.granate)), -1.62, 2.36, 0.16],
    [(() => { const m = new Lote(); gotero(m, 0, 0, 0, 0.95, C.azul); return m.malla(); })(), -0.6, 1.72, -0.1],
    [(() => { const o = new T.Group(), m = new Lote(); m.caja(C.granate, 0, -0.43, 0, 1.7, 0.86, 0.07, { r: 0.03 }); const f = plancha(1.6, 0.77, mapaAd); f.position.z = 0.05; o.add(m.malla(), f); return o; })(), 0.5, 2.82, -0.1],
    [volteo(1.5, 0.75, (g, w, h) => { fondo(g, w, h, C.tomate); letra(g, 'Sold out', w / 2, h * 0.53, 0.25, '#fff'); }, () => {}), 1.55, 2.26, 0.12],
  ].map(([o, x, y, r], i) => { o.position.set(sx + x * K, 9, sz - 0.05 - (i % 2) * 0.12); o.rotation.z = r; o.scale.setScalar(K); escena.add(o); return { o, y: y * K + 0.08 }; });

  // Gente y coches
  const gente = [[persona(C.tomate, '#c98a62', '#3a1a12', C.cielo), -14, 1.7, 0.42], [persona(C.azul, '#f0c09a', '#8a4a22'), 0.4, 2.3, -0.36], [persona('#fff', '#8a5a3c', '#1e0f0c', C.tomate), 21, 1.8, 0.38], [persona(C.verde, '#f0c09a', '#d9a03c', '#fff'), 34, 2.4, -0.45], [persona(C.rosa, '#e0a47c', '#4a1020'), 7.5, 2.2, 0.3]].map(([o, x, z, v]) => { o.rotation.y = v > 0 ? Math.PI / 2 : -Math.PI / 2; o.traverse((m) => { m.castShadow = false; }); escena.add(o); const s = new T.Mesh(new T.CircleGeometry(0.3, 20), new T.MeshBasicMaterial({ color: '#8a5630', transparent: true, opacity: 0.35, depthWrite: false })); s.rotation.x = -Math.PI / 2; escena.add(s); return { o, s, x, z, v }; });
  // Pasean por los huecos entre escaparates: nadie tapa un cartel.
  { const fijos = [v1, v2, vx, w1 + 0.4, sx].sort((a, b) => a - b), cortes = [-26, ...fijos.flatMap((x) => [x - 2.3, x + 2.3]), 42]; const huecos = []; for (let i = 0; i < cortes.length; i += 2) if (cortes[i + 1] - cortes[i] > 2) huecos.push([cortes[i], cortes[i + 1]]); gente.forEach((p, i) => { p.tramo = huecos[i % huecos.length]; }); }
  document.fonts?.load('800 40px Archivo').then(() => lienzos.forEach((f) => f())).catch(() => {});

  const caps = [...document.querySelectorAll('[data-capitulo] .txt')]; let sombra = true;
  const an = (x, y, z, o = {}) => ({ p: new T.Vector3(x, y, z), v: 0, ...o });
  const anclas = { queja: an(od.centros[1] + 0.5, 1.95, 0.6, { ox: 0.2 }) };
  const alto = innerWidth / innerHeight < 0.95; // en un móvil la portada se centra en el escaparate del hervidor
  return {
    anclas,
    claves: [
      { ...toma(alto ? v1 + 0.1 : -1.2, 12, 1, { desde: alto ? -2.5 : -6, alza: 1.2, ay: 2.1, pie: -1 }), corto: [0.1, 0.05] },
      toma(v1 + 0.35, 7.3, 1.34), toma(v2, 7.3, 1.34), toma(vx, 7.1, 1.92), toma(w1 + 0.8, 7.5, 1.3), toma(sx, 7.2, 1.34, { alza: 0.6 }),
    ],
    sombras: () => { const x = sombra; sombra = false; return x; },
    paso(s, t, dt, estrecho) {
      caps.forEach((c, i) => { const d = Math.abs(s - i), v = 1 - tramo(d, 0.07, 0.23); if (c.__v !== v) { c.__v = v; c.style.opacity = v; c.style.visibility = v < 0.02 ? 'hidden' : 'visible'; } });
      precio.rotation.x = gira(tramo(s, 0.72, 1)) + (s < 0.7 ? Math.sin(t * 1.1) * 0.04 : 0);
      const n = tramo(s, 1.5, 1.82); gote.position.set(v2 - 0.7, mezcla(2.9, ys + 0.2, n), -0.72); gote.scale.setScalar(Math.max(0.001, tramo(n, 0, 0.3))); { const u = tramo(s, 1.72, 1.95); cuelga.visible = u > 0.01; cuelga.scale.setScalar(Math.max(0.001, u * (1 + Math.sin(u * Math.PI) * 0.12))); }
      const d = Math.round(mezcla(1, 99, tramo(s, 2.45, 2.98))); if (d !== dia) { dia = d; mapaDias.hacer(); }
      const f = tramo(s, 3.6, 3.86); servidor.scale.setScalar(Math.max(0.001, 1 - f)); servidor.position.set(w1 - 0.6, ys + 0.2 + f * 0.5, -0.72); agotado.rotation.x = gira(tramo(s, 3.72, 4));
      mini.forEach(({ o, y }, i) => { const u = tramo(s, 4.42 + i * 0.1, 4.7 + i * 0.1); o.position.y = mezcla(8.5, y, u) + Math.sin(t * 1.4 + i) * 0.025 * u; o.visible = u > 0.01; });
      anclas.queja.v = tramo(s, 3.82, 3.98) * (1 - tramo(s, 4.12, 4.3));
      if (s % 1 > 0.02 && s % 1 < 0.99) sombra = true;
      for (const p of gente) { const [a, b] = p.tramo, w = b - a, u = (((p.v * t * 1.4 + p.x) % (2 * w)) + 2 * w) % (2 * w), va = u < w, x = va ? a + u : b - (u - w); p.o.rotation.y = (va ? 1 : -1) * Math.sign(p.v) * Math.PI / 2; p.o.position.set(x, 0.07 + Math.abs(Math.sin(t * 5 * Math.abs(p.v) * 2)) * 0.05, p.z); p.o.rotation.z = Math.sin(t * 5 * Math.abs(p.v) * 2) * 0.05; p.s.position.set(x + 0.12, 0.092, p.z); }
    },
  };
}
viaje(crear);
