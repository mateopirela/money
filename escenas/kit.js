// Piezas de maqueta: todo lo quieto acaba en una sola malla con color por vértice, para que un móvil la dibuje de una vez.
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const azar = (semilla) => () => { semilla = (semilla * 1664525 + 1013904223) % 4294967296; return semilla / 4294967296; };
export const tramo = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const mezcla = (a, b, t) => a + (b - a) * t;
export const mate = (op = {}) => new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, ...op });

const c = new T.Color(), m = new T.Matrix4(), q = new T.Quaternion(), e = new T.Euler(), v = new T.Vector3(), uno = new T.Vector3(1, 1, 1);

export class Lote {
  constructor() { this.partes = []; }
  geom(g, color, x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0) {
    g = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.applyMatrix4(m.compose(v.set(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), uno));
    c.set(color);
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new T.BufferAttribute(a, 3));
    this.partes.push(g);
    return this;
  }
  /** (x, z) es el centro y la caja se apoya en y. */
  caja(color, x, y, z, w, h, d, { r = 0.06, ry = 0 } = {}) {
    const rr = Math.min(r, w / 2.01, h / 2.01, d / 2.01);
    return this.geom(rr > 0.005 ? new RoundedBoxGeometry(w, h, d, 2, rr) : new T.BoxGeometry(w, h, d), color, x, y + h / 2, z, ry);
  }
  cilindro(color, x, y, z, r1, r2, h, n = 14, rx = 0, rz = 0) { return this.geom(new T.CylinderGeometry(r1, r2, h, n), color, x, y + h / 2, z, 0, rx, rz); }
  bola(color, x, y, z, r, sy = 1) { const g = new T.SphereGeometry(r, 14, 10); g.scale(1, sy, 1); return this.geom(g, color, x, y, z); }
  /** Tejado a dos aguas; la cumbrera va por el eje x. */
  tejado(color, x, y, z, w, h, d, ry = 0) {
    const s = new T.Shape([new T.Vector2(-d / 2, 0), new T.Vector2(d / 2, 0), new T.Vector2(0, h)]);
    const g = new T.ExtrudeGeometry(s, { depth: w, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 1 });
    g.translate(0, 0, -w / 2); g.rotateY(Math.PI / 2);
    return this.geom(g, color, x, y, z, ry);
  }
  plano(forma, color, x, y, z, grosor = 0.12, ry = 0, rx = 0) {
    const g = new T.ExtrudeGeometry(forma, { depth: grosor, bevelEnabled: true, bevelSize: 0.025, bevelThickness: 0.025, bevelSegments: 2, curveSegments: 16 });
    return this.geom(g, color, x, y, z, ry, rx);
  }
  arbol(x, z, s = 1, color = '#5f9c6b', y = 0) {
    this.cilindro('#8a6a4f', x, y, z, 0.05 * s, 0.07 * s, 0.5 * s, 7);
    this.bola(color, x, y + 0.85 * s, z, 0.46 * s, 1.12); this.bola(color, x + 0.2 * s, y + 0.66 * s, z + 0.14 * s, 0.3 * s);
    return this;
  }
  palmera(x, z, s = 1, giro = 0) {
    for (let i = 0; i < 5; i++) this.cilindro('#a98a66', x + Math.sin(giro) * i * i * 0.012 * s, i * 0.36 * s, z + Math.cos(giro) * i * i * 0.012 * s, 0.055 * s, 0.07 * s, 0.38 * s, 7);
    const X = x + Math.sin(giro) * 0.2 * s, Z = z + Math.cos(giro) * 0.2 * s;
    for (let i = 0; i < 8; i++) {
      const g = new T.SphereGeometry(0.5 * s, 8, 5); g.scale(1, 0.08, 0.24); g.translate(0.46 * s, 0, 0); g.rotateZ(-0.38 - (i % 2) * 0.22); g.rotateY(i * Math.PI / 4 + giro);
      this.geom(g, i % 2 ? '#4f8f62' : '#67a873', X, 1.86 * s, Z);
    }
    return this;
  }
  malla(mat = mate(), sombra = true) {
    const g = mergeGeometries(this.partes); this.partes = [];
    const o = new T.Mesh(g, mat); o.castShadow = sombra; o.receiveShadow = sombra; return o;
  }
}

export function coche(color, faros) {
  const l = new Lote();
  l.caja(color, 0, 0.1, 0, 0.95, 0.24, 0.46, { r: 0.09 }).caja('#f4f6f4', -0.05, 0.3, 0, 0.52, 0.2, 0.4, { r: 0.08 });
  for (const x of [-0.28, 0.28]) for (const z of [-0.22, 0.22]) l.geom(new T.CylinderGeometry(0.1, 0.1, 0.07, 12), '#2a3130', x, 0.1, z, 0, Math.PI / 2);
  const o = l.malla(); o.receiveShadow = false;
  if (faros) { const f = new T.Mesh(new T.ConeGeometry(0.32, 1.5, 20, 1, true), new T.MeshBasicMaterial({ color: '#ffdf9a', transparent: true, opacity: 0.16, depthWrite: false })); f.rotation.z = Math.PI / 2; f.position.set(1.2, 0.18, 0); o.add(f); }
  return o;
}
export function redondeado(w, h, r) {
  const s = new T.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0); s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI); s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5); return s;
}
export { T };
