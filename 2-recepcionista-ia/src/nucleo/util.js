import { createHmac, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

export const nuevoId = (prefijo) => `${prefijo}_${randomBytes(12).toString('hex')}`;
export const nuevoToken = () => randomBytes(24).toString('base64url');
export const hash = (s) => createHash('sha256').update(String(s)).digest('hex');
export const hmac = (secreto, datos, formato = 'hex') => createHmac('sha256', secreto).update(datos).digest(formato);
export function iguales(a, b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
}
export const escapar = (s) => String(s ?? '').replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Teléfono de EE. UU. o Canadá a E.164; null si no es válido.
export function e164(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  const n = d.length === 11 && d[0] === '1' ? d.slice(1) : d;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(n) ? `+1${n}` : null;
}
export const emailValido = (v) => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/i.test(String(v ?? '').trim());
export class ErrorHttp extends Error {
  constructor(estado, mensaje) { super(mensaje); this.estado = estado; }
}
