// Recepcionista: una noche en un barrio. De la fuga en el garaje a la llamada, al móvil del dueño y a la furgoneta por la mañana.
import { T, Lote, mate, azar, tramo, mezcla, coche } from './kit.js';
import { viaje } from './motor.js';

const DANA = -12, TALLER = 4, DUENO = 20;
const NOCHE = { cielo: '#161c44', cenit: '#5566b8', suelo: '#1b2350', sol: '#a9b9ff', fuerza: 1.5, ambiente: 1.75 }, DIA = { cielo: '#ffd8b5', cenit: '#fff1e0', suelo: '#d6a98a', sol: '#ffc07a', fuerza: 3.2, ambiente: 1.7 };

function arbolAlto(l, x, z, s, c) { l.cilindro('#5b4a44', x, 0, z, 0.08 * s, 0.11 * s, 0.9 * s, 7); for (let i = 0; i < 3; i++) l.geom(new T.ConeGeometry((0.85 - i * 0.2) * s, 1.15 * s, 12), c, x, (1.2 + i * 0.62) * s, z); }
function ventana(l, luz, x, y, z, w, h, encendida = true, ry = 0) {
  l.caja('#f3efe6', x, y - 0.06, z, w + 0.16, h + 0.14, 0.08, { r: 0.02, ry });
  (encendida ? luz : l).caja(encendida ? '#ffd48a' : '#27305c', x + Math.sin(ry) * 0.05, y, z + Math.cos(ry) * 0.05, w, h, 0.06, { r: 0, ry });
  l.caja('#f3efe6', x + Math.sin(ry) * 0.08, y, z + Math.cos(ry) * 0.08, 0.05, h, 0.04, { r: 0, ry }).caja('#f3efe6', x + Math.sin(ry) * 0.08, y + h / 2, z + Math.cos(ry) * 0.08, w, 0.05, 0.04, { r: 0, ry });
}
function casa(l, luz, x, z, pared, techo, o = {}) {
  const w = o.w ?? 4.2, h = o.h ?? 2.1, d = 3.6;
  l.caja('#8d8a86', x, 0.05, z, w + 0.3, 0.16, d + 0.3).caja(pared, x, 0.15, z, w, h, d, { r: 0.05 }).tejado(techo, x, 0.15 + h, z, w + 0.5, 1.5, d + 0.7).caja('#a65a48', x + w * 0.28, h + 0.5, z - 0.6, 0.5, 1.5, 0.5);
  l.caja(o.puerta ?? '#7c3b31', x, 0.15, z + d / 2, 0.75, 1.45, 0.1, { r: 0.02 }).caja('#cfc8bd', x, 0.05, z + d / 2 + 0.6, 1.3, 0.14, 1.1).caja(techo, x, 1.78, z + d / 2 + 0.45, 1.6, 0.1, 1.1);
  for (const s of [-1, 1]) { ventana(l, luz, x + s * w * 0.32, 0.8, z + d / 2, 0.8, 0.85, (o.luces ?? [])[s < 0 ? 0 : 1]); l.caja('#cfc8bd', x + s * 0.65, 0.15, z + d / 2 + 0.95, 0.09, 1.65, 0.09); }
}
function rotulo(texto, w, h, fondo, tinta) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = Math.round(1024 * h / w); const g = c.getContext('2d');
  g.fillStyle = fondo; g.fillRect(0, 0, c.width, c.height); g.fillStyle = tinta; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 ${c.height * 0.72}px "Barlow Condensed", "Arial Narrow", sans-serif`; g.fillText(texto, 512, c.height * 0.54, 960);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: t }));
}
function halo(color, r) {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), d = g.createRadialGradient(64, 64, 0, 64, 64, 64); d.addColorStop(0, 'rgba(255,255,255,1)'); d.addColorStop(0.35, 'rgba(255,255,255,.38)'); d.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = d; g.fillRect(0, 0, 128, 128);
  const m = new T.Mesh(new T.PlaneGeometry(r * 2, r * 2), new T.MeshBasicMaterial({ map: new T.CanvasTexture(c), color, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false })); return m;
}
function furgoneta() {
  const l = new Lote();
  l.caja('#fbf7ef', -0.35, 0.28, 0, 2.5, 1.35, 1.25, { r: 0.12 }).caja('#fbf7ef', 1.2, 0.28, 0, 1, 0.8, 1.2, { r: 0.14 }).caja('#33406e', 1.02, 0.98, 0, 0.62, 0.52, 1.12, { r: 0.12 }).caja('#ff5d3d', -0.35, 0.62, 0, 2.52, 0.24, 1.27, { r: 0.02 });
  for (const x of [-1, 1.15]) for (const z of [-0.6, 0.6]) l.geom(new T.CylinderGeometry(0.27, 0.27, 0.16, 18), '#20253f', x, 0.27, z, 0, Math.PI / 2).geom(new T.CylinderGeometry(0.12, 0.12, 0.18, 12), '#c9ccd6', x, 0.27, z, 0, Math.PI / 2);
  l.caja('#c9ccd6', -0.35, 1.72, 0.3, 2.2, 0.05, 0.06).caja('#c9ccd6', -0.35, 1.72, -0.3, 2.2, 0.05, 0.06); for (let i = 0; i < 6; i++) l.caja('#c9ccd6', -1.3 + i * 0.38, 1.73, 0, 0.05, 0.04, 0.6);
  const o = l.malla(); for (const z of [-0.42, 0.42]) { const f = halo('#ffe2a6', 0.5); f.position.set(1.74, 0.62, z); f.rotation.y = Math.PI / 2; o.add(f); } return o;
}
function auricular(l, x, y, z, s, c) {
  const curva = new T.QuadraticBezierCurve3(new T.Vector3(-1.05 * s, 0, 0), new T.Vector3(0, 1.05 * s, 0), new T.Vector3(1.05 * s, 0, 0));
  l.geom(new T.TubeGeometry(curva, 24, 0.2 * s, 12), c, x, y, z); for (const k of [-1, 1]) l.geom(new T.CylinderGeometry(0.42 * s, 0.46 * s, 0.34 * s, 20), c, x + k * 1.02 * s, y - 0.12 * s, z, 0, 0, k * 0.35);
}

function crear({ escena, raiz }) {
  const cielo = new T.Color(NOCHE.cielo); escena.background = cielo; escena.fog = new T.Fog(NOCHE.cielo, 34, 92);
  const hemi = new T.HemisphereLight(); const sol = new T.DirectionalLight(); sol.castShadow = true; sol.target.position.set(4, 0, 0);
  Object.assign(sol.shadow.camera, { left: -34, right: 34, top: 26, bottom: -26, near: 1, far: 100 }); sol.shadow.mapSize.set(2048, 2048); sol.shadow.bias = -0.0008; sol.shadow.normalBias = 0.05; escena.add(hemi, sol, sol.target);
  const rnd = azar(41), l = new Lote(), luz = new Lote();

  l.caja('#7fa077', 4, -0.5, -20, 150, 0.5, 70, { r: 0 }).caja('#7fa077', 4, -0.5, 22, 150, 0.5, 21, { r: 0 }).caja('#5a6180', 4, -0.52, 8.2, 150, 0.46, 6.6, { r: 0 }).caja('#cfc8bd', 4, -0.42, 4.5, 150, 0.5, 1, { r: 0 }).caja('#cfc8bd', 4, -0.42, 11.9, 150, 0.5, 1, { r: 0 });
  for (let x = -60; x < 70; x += 3.2) l.caja('#e8dfc4', x, -0.05, 8.2, 1.5, 0.02, 0.14, { r: 0 });

  // La casa de la fuga, con el garaje abierto
  casa(l, luz, DANA, -0.4, '#e9d9c3', '#7b4a55', { luces: [true, false], puerta: '#2f6f73' });
  const gx = DANA + 4.4;
  l.caja('#e9d9c3', gx, 0.1, -2.1, 3.9, 2.3, 0.2, { r: 0 }).caja('#e9d9c3', gx - 1.85, 0.1, -0.5, 0.2, 2.3, 3.3, { r: 0 }).caja('#e9d9c3', gx + 1.85, 0.1, -0.5, 0.2, 2.3, 3.3, { r: 0 }).caja('#e9d9c3', gx, 2, 1.1, 3.9, 0.4, 0.2, { r: 0 }).tejado('#7b4a55', gx, 2.4, -0.5, 4.3, 1.1, 4).caja('#b9b2a8', gx, 0, 0.4, 3.8, 0.1, 7.4, { r: 0 });
  luz.caja('#ffcf86', gx, 0.15, -1.98, 3.5, 1.95, 0.05, { r: 0 });
  l.cilindro('#f7f4ee', gx + 0.7, 0.1, -1.2, 0.5, 0.5, 1.5, 24).cilindro('#c9ccd6', gx + 0.7, 1.6, -1.2, 0.07, 0.07, 0.5, 8).cilindro('#d0733f', gx + 1.1, 0.5, -1, 0.05, 0.05, 1.7, 8).caja('#ff5d3d', gx + 0.7, 0.55, -0.72, 0.34, 0.26, 0.08).caja('#8a5a3c', gx - 1.1, 0.1, -1.4, 0.8, 0.7, 0.6).caja('#a8764f', gx - 1.05, 0.8, -1.4, 0.6, 0.5, 0.5);

  // El taller, cerrado, con el auricular en el tejado
  l.caja('#c3d0dc', TALLER, 0.05, -1.4, 8, 3.1, 5, { r: 0.05 }).caja('#fbf7ef', TALLER, 3.1, -1.4, 8.3, 0.3, 5.3, { r: 0.04 }).caja('#ff5d3d', TALLER, 2.2, 1.2, 8.1, 0.85, 0.2, { r: 0.03 });
  l.caja('#7d8ab0', TALLER + 2, 0.05, 1.12, 2.9, 1.95, 0.1, { r: 0.02 }); for (let i = 0; i < 6; i++) l.caja('#5e6a92', TALLER + 2, 0.32 + i * 0.3, 1.2, 2.8, 0.03, 0.03, { r: 0 });
  l.caja('#33406e', TALLER - 0.6, 0.05, 1.12, 0.9, 1.8, 0.1, { r: 0.02 }); ventana(l, luz, TALLER - 2.5, 0.75, 1.1, 2, 1.1, false); l.caja('#b9b2a8', TALLER, 0, 3, 8.4, 0.08, 3.6, { r: 0 });
  l.cilindro('#5e6a92', TALLER - 0.7, 3.4, -0.6, 0.08, 0.08, 0.9, 8).cilindro('#5e6a92', TALLER + 0.7, 3.4, -0.6, 0.08, 0.08, 0.9, 8);
  const letrero = rotulo('EXAMPLE PLUMBING', 6.6, 0.62, '#ff5d3d', '#fff8ec'); letrero.position.set(TALLER, 2.62, 1.32); escena.add(letrero);
  const tel = new Lote(); auricular(tel, 0, 0, 0, 1.25, '#ff5d3d'); const telefono = tel.malla(mate({ emissive: '#ff5d3d', emissiveIntensity: 0.35 })); telefono.position.set(TALLER, 4.45, -0.6); escena.add(telefono);

  // La casa del dueño: dos pisos, y arriba el dormitorio
  casa(l, luz, DUENO, -0.6, '#d9c7d6', '#454b7d', { h: 4.1, w: 4.8, puerta: '#ff5d3d' });
  ventana(l, luz, DUENO - 1.5, 2.75, 1.2, 0.95, 0.95, false); l.caja('#454b7d', DUENO, 1.95, 1.4, 5.2, 0.1, 0.5);
  const cuarto = new T.Mesh(new T.PlaneGeometry(1.05, 1.0), new T.MeshBasicMaterial({ color: '#8ff0ff', transparent: true, opacity: 0 })); cuarto.position.set(DUENO + 1.4, 3.25, 1.33);
  ventana(l, luz, DUENO + 1.4, 2.75, 1.2, 0.95, 0.95, false); const brillo = halo('#7fe6ff', 3.2); brillo.position.set(DUENO + 1.4, 3.25, 1.6); escena.add(cuarto, brillo);

  // Vecindario
  const paredes = ['#e3d2bd', '#cbd5cf', '#e6c9b8', '#d3cbe0'], techos = ['#5a4a6b', '#454b7d', '#7b4a55', '#4c6370'];
  for (const [x, z] of [[-24, -0.6], [-34, -0.4], [33, -0.4], [43, -0.8]]) casa(l, luz, x, z, paredes[Math.abs(x) % 4], techos[Math.abs(x + 1) % 4], { luces: [rnd() < 0.4, rnd() < 0.3] });
  for (let x = -46; x < 58; x += 9) for (const z of [-14, -25]) casa(l, luz, x + rnd() * 3 + (z < -20 ? 4 : 0), z, paredes[Math.floor(rnd() * 4)], techos[Math.floor(rnd() * 4)], { luces: [rnd() < 0.4, rnd() < 0.35], h: rnd() < 0.3 ? 3.6 : 2.1 });
  for (let i = 0; i < 90; i++) { const x = -56 + rnd() * 124, z = -34 + rnd() * 28; if (Math.abs(((x + 46) % 9) - 1.5) < 3.4 && (Math.abs(z + 14) < 3 || Math.abs(z + 25) < 3)) continue; arbolAlto(l, x, z, 0.9 + rnd() * 1.1, ['#4f7f6b', '#3f6d62', '#5f9072'][i % 3]); }
  for (const [x, z, s] of [[-17.2, 1.2, 1.4], [-4.3, -2.2, 1.7], [10.4, -1.6, 1.6], [15.2, 1.6, 1.2], [25.6, 0.4, 1.5], [-29, 1, 1.4], [38, 1, 1.4]]) l.arbol(x, z, s, '#5f9072');
  for (let x = -40; x < 56; x += 3.4) if (Math.abs(x - TALLER) > 6 && Math.abs(x - gx) > 3.4 && Math.abs(x - DANA) > 2 && Math.abs(x - DUENO) > 2.4) l.caja('#4f7f6b', x, 0, 3.2, 2.2, 0.55, 0.6, { r: 0.25 });
  for (let i = 0; i < 12; i++) { const g = new T.SphereGeometry(13 + rnd() * 9, 24, 12); g.scale(1.6, 0.55, 0.7); l.geom(g, ['#56729a', '#4a6690', '#5f7f93'][i % 3], -70 + i * 14, -1, -54 - rnd() * 12); }
  const farolas = [-18.4, -3, 12.4, 27].map((x) => { l.cilindro('#3b4470', x, 0, 4.4, 0.05, 0.08, 3.9, 8).caja('#3b4470', x, 3.9, 5, 0.1, 0.08, 1.3); luz.caja('#ffe2a6', x, 3.8, 5.5, 0.26, 0.1, 0.45); const h = halo('#ffc56b', 4.6); h.rotation.x = -Math.PI / 2; h.position.set(x, 0.09, 6); escena.add(h); return h; });
  escena.add(l.malla()); const mluz = new T.MeshBasicMaterial({ vertexColors: true }); const luces = luz.malla(mluz, false); escena.add(luces);
  const calido = new T.PointLight('#ffb65c', 30, 12, 1.6); calido.position.set(gx, 1.5, 1.4); escena.add(calido);
  const haloG = halo('#ffb65c', 4); haloG.rotation.x = -Math.PI / 2; haloG.position.set(gx, 0.14, 3); escena.add(haloG);

  const fz = new T.Shape(); fz.moveTo(-1.3, 0); fz.bezierCurveTo(-1.5, 1.4, -0.4, 1.2, 0.2, 1.5); fz.bezierCurveTo(1.6, 1.9, 1.5, 0.6, 1.3, 0); fz.bezierCurveTo(1.5, -1.6, 0.7, -2.6, 0.2, -2.5); fz.bezierCurveTo(-0.8, -2.4, -1.2, -1.4, -1.3, 0);
  const charco = new T.Mesh(new T.ShapeGeometry(fz, 24), new T.MeshStandardMaterial({ color: '#69c8ea', roughness: 0.12, metalness: 0.1, emissive: '#2f86b5', emissiveIntensity: 0.35 })); charco.rotation.x = -Math.PI / 2; charco.position.set(gx + 0.1, 0.13, 0.4); charco.scale.set(1.05, 1.05, 1); escena.add(charco);
  const gotas = Array.from({ length: 9 }, () => { const g = new T.Mesh(new T.SphereGeometry(0.07, 8, 8), new T.MeshBasicMaterial({ color: '#a6e6fb' })); escena.add(g); return g; });

  // La llamada: un hilo de luz de casa en casa
  const hilo = (a, b, alto, color, fin, ini) => { const c = new T.CatmullRomCurve3([a, ...(ini ? [ini] : []), a.clone().lerp(b, 0.25).setY(alto * 0.8), a.clone().lerp(b, 0.5).setY(alto), fin ?? a.clone().lerp(b, 0.75).setY(alto * 0.85), b]); const m = new T.Mesh(new T.TubeGeometry(c, 90, 0.07, 8), new T.MeshBasicMaterial({ color, fog: false })); const n = m.geometry.index.count; const p = new T.Mesh(new T.SphereGeometry(0.2, 16, 12), new T.MeshBasicMaterial({ color: '#fff', fog: false })); const h = halo(color, 1.3); escena.add(m, p, h); return { u: (x, t, cam) => { m.geometry.setDrawRange(0, Math.floor(x * 90) * 48); m.visible = p.visible = h.visible = x > 0.005; const w = x < 1 ? x : (t * 0.35) % 1; c.getPointAt(w, p.position); h.position.copy(p.position); h.quaternion.copy(cam.quaternion); } }; };
  const h1 = hilo(new T.Vector3(gx - 0.6, 1.4, 0.8), new T.Vector3(TALLER - 1.2, 4.5, -0.6), 7, '#ffd48a', undefined, new T.Vector3(gx + 0.1, 2.1, 3)), h2 = hilo(new T.Vector3(TALLER + 1.2, 4.5, -0.6), new T.Vector3(DUENO + 1.4, 3.3, 1.5), 7, '#ff7a5c', new T.Vector3(DUENO - 2.6, 5.7, 4.6));
  const ondas = [0, 1, 2].map(() => { const o = new T.Mesh(new T.TorusGeometry(1, 0.035, 8, 48), new T.MeshBasicMaterial({ color: '#ff9b82', transparent: true, fog: false })); o.position.set(TALLER, 4.8, -0.6); escena.add(o); return o; });

  const van = furgoneta(); escena.add(van); const luna = new T.Mesh(new T.SphereGeometry(2.4, 32, 24), new T.MeshBasicMaterial({ color: '#fff3d6', fog: false })); escena.add(luna);
  const lunaH = halo('#aab6ff', 9); escena.add(lunaH);
  const eg = new T.BufferGeometry(), pts = []; for (let i = 0; i < 260; i++) pts.push(-90 + rnd() * 190, 14 + rnd() * 50, -80); eg.setAttribute('position', new T.Float32BufferAttribute(pts, 3));
  const estrellas = new T.Points(eg, new T.PointsMaterial({ color: '#cdd6ff', size: 2.2, sizeAttenuation: false, transparent: true, fog: false })); escena.add(estrellas);
  const c1 = coche('#8fa3d9', true); c1.traverse((x) => { x.castShadow = false; }); escena.add(c1);

  const A = new T.Color(), B = new T.Color(), mix = (o, k, d) => o.copy(A.set(NOCHE[k])).lerp(B.set(DIA[k]), d); let viejo = -1, sombra = false;
  const an = (x, y, z, o = {}) => ({ p: new T.Vector3(x, y, z), v: 0, ...o });
  const anclas = { dana: an(gx + 0.4, 3.6, 1), contesta: an(TALLER + 1.4, 5.9, 0, { ox: 0.3 }), aviso: an(DUENO + 2.4, 3.4, 1.5, { ox: 0, oy: 0.75 }), manana: an(TALLER + 6.4, 4.6, 0, { ox: 0.2 }) };
  // En vertical cabe un solo edificio: la cámara lo mira de frente.
  const vertical = innerWidth / innerHeight < 0.95, a = (ancho, alto) => (vertical ? alto : ancho);
  if (vertical) { anclas.contesta.p.y = 6.7; anclas.aviso = an(DUENO, 6.5, 0, { ox: 0.5 }); anclas.manana = an(TALLER, 6.7, 0, { ox: 0.5 }); }
  return {
    anclas,
    claves: [
      { p: [9, 8.2, 35], a: a([0.6, 3, 0], [TALLER - 1, 3, 0]), fov: 32, dx: 0, dy: 0.19, movil: 1.35, dyMovil: 0.17 },
      { p: [-3.4, 4.6, 19], a: a([gx - 1.6, 2, 0], [gx - 0.2, 2, 0]), fov: 32, dx: 0.06, dy: 0.15, movil: 1.2, dyMovil: 0.16, salto: 0.6 },
      { p: [-1, 6, 25], a: a([TALLER - 1.5, 3.8, 0], [TALLER - 0.1, 3.8, 0]), fov: 32, dx: 0.06, dy: 0.13, movil: 1.4, dyMovil: 0.15 },
      { p: [25, 5.4, 21], a: a([DUENO - 1, 3.3, 0.6], [DUENO + 0.2, 3.3, 0.6]), fov: 32, dx: 0, dy: 0.15, movil: 1.3, dyMovil: 0.15 },
      { p: [-4, 5.8, 27], a: a([TALLER + 1.6, 3.4, 1.5], [TALLER + 0.9, 3.4, 1.5]), fov: 32, dx: 0, dy: 0.15, movil: 1.4, dyMovil: 0.16 },
    ],
    sombras: () => { const x = sombra; sombra = false; return x; },
    paso(s, t, dt, estrecho, camara) {
      const d = tramo(s, 3.2, 3.65);
      if (d !== viejo) {
        viejo = d; sombra = true; mix(cielo, 'cielo', d); escena.fog.color.copy(cielo); mix(hemi.color, 'cenit', d); mix(hemi.groundColor, 'suelo', d); hemi.intensity = mezcla(NOCHE.ambiente, DIA.ambiente, d); mix(sol.color, 'sol', d); sol.intensity = mezcla(NOCHE.fuerza, DIA.fuerza, d);
        sol.position.set(mezcla(-16, 34, d), mezcla(30, 15, d), mezcla(20, 22, d)); mluz.color.setScalar(mezcla(1, 0.92, d)); estrellas.material.opacity = 1 - d; raiz.style.setProperty('--dia', d.toFixed(3));
        luna.position.set(mezcla(-26, 14, tramo(d, 0.5, 0.51)), mezcla(11, 9, tramo(d, 0.5, 1)), -72); luna.material.color.set(d > 0.5 ? '#ff9a5e' : '#fff3d6'); luna.scale.setScalar(d > 0.5 ? 2.2 : 1);  lunaH.material.opacity = 0.55 * (1 - d); calido.intensity = 30 * (1 - d); haloG.material.opacity = 0.6 * (1 - d); for (const f of farolas) f.material.opacity = 0.55 * (1 - d);
      }
      // En la portada la luna queda fuera de cuadro para no chocar con la cabecera.
      luna.position.y = mezcla(11, 9, tramo(d, 0.5, 1)) + 18 * (1 - tramo(s, 1.2, 1.9)); lunaH.position.copy(luna.position).setZ(-73);
      gotas.forEach((g, i) => { const u = (t * 0.7 + i / 9) % 1; g.position.set(gx + 0.7 + (i % 3 - 1) * 0.12 + u * (i % 2 ? 0.25 : -0.3), 0.62 - u * u * 0.5, -0.7 + u * 0.55); g.visible = d < 0.5; }); charco.visible = d < 0.6;
      const k = 1 + Math.sin(t * 1.3) * 0.02; charco.scale.set(1.05 * k, 1.05 * k, 1);
      h1.u(tramo(s, 1.12, 1.8) * (d < 0.4 ? 1 : 0), t, camara); h2.u(tramo(s, 2.12, 2.8) * (d < 0.4 ? 1 : 0), t, camara);
      const suena = tramo(s, 1.6, 1.85) * (1 - tramo(s, 2.35, 2.75)), base = s < 0.6 ? 0.55 * (1 - s) : suena; telefono.rotation.z = Math.sin(t * 34) * 0.05 * base * (Math.sin(t * 2.4) > 0 ? 1 : 0); telefono.material.emissiveIntensity = mezcla(0.25 + base * 0.5, 0.05, d);
      ondas.forEach((o, i) => { const u = (t * 0.45 + i / 3) % 1; o.scale.setScalar(1.6 + u * 2.6); o.material.opacity = (1 - u) * 0.6 * base; o.quaternion.copy(camara.quaternion); });
      const avisa = tramo(s, 2.7, 2.95) * (1 - tramo(s, 3.15, 3.4)); cuarto.material.opacity = avisa; brillo.material.opacity = avisa * (0.6 + Math.sin(t * 5) * 0.2);
      const sale = tramo(s, 3.45, 4); van.position.set(mezcla(TALLER - 5.6, TALLER + 5, sale), 0.02, mezcla(3.4, 7, tramo(sale, 0, 0.6))); van.rotation.y = -Math.sin(Math.PI * tramo(sale, 0, 0.7)) * 0.5; if (sale > 0 && sale < 1) sombra = true;
      c1.position.set(((t * 5) % 110) - 50, 0, 9.7);
      anclas.dana.v = tramo(s, 0.6, 0.92) * (1 - tramo(s, 1.15, 1.4)); anclas.contesta.v = tramo(s, 1.68, 1.95) * (1 - tramo(s, 2.15, 2.4)); anclas.aviso.v = tramo(s, 2.72, 2.97) * (1 - tramo(s, 3.12, 3.35)); anclas.manana.v = tramo(s, 3.7, 3.97);
    },
  };
}
viaje(crear);
