import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const privateV4 = (ip) => {
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
};
export const isPrivateIp = (ip) => {
  if (isIP(ip) === 4) return privateV4(ip);
  const v = ip.toLowerCase();
  const m = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (m) return privateV4(m[1]);
  return !/^[23]/.test(v); // solo unicast global
};

/** Dominio público limpio, o lanza. Evita que un visitante nos haga pedir direcciones internas. */
export function normalizeStoreUrl(input) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`); } catch { throw bad('invalid_url'); }
  const h = u.hostname.toLowerCase();
  if (isIP(h.replace(/[[\]]/g, '')) || !/^([a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(h) || /\.(local|internal|localhost|test|invalid)$/.test(h)
    || (u.port && u.port !== '443' && u.port !== '80') || u.username) throw bad('invalid_url');
  u.protocol = 'https:'; u.port = ''; u.hash = '';
  return u;
}
export const storeDomain = (input) => normalizeStoreUrl(input).hostname.replace(/^www\./, '');
const bad = (code) => Object.assign(new Error(code), { code, permanent: true });

async function assertPublic(host) {
  let addrs;
  try { addrs = await lookup(host, { all: true }); } catch (e) {
    if (process.env.HTTPS_PROXY || process.env.https_proxy) return; // detrás de un proxy es él quien resuelve
    throw e;
  }
  if (addrs.some((a) => isPrivateIp(a.address))) throw bad('blocked_host');
}

/** GET a un sitio elegido por un tercero: valida cada salto, limita tiempo y tamaño. */
export async function safeFetch(input, { maxBytes = 8_000_000, timeoutMs = 20_000, headers = {}, hops = 5 } = {}) {
  let url = normalizeStoreUrl(String(input));
  const signal = AbortSignal.timeout(timeoutMs);
  for (let i = 0; i <= hops; i++) {
    await assertPublic(url.hostname);
    const res = await fetch(url, { redirect: 'manual', signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; StaticAdsResearch/1.0)', ...headers } });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel();
      url = normalizeStoreUrl(new URL(res.headers.get('location'), url).href);
      continue;
    }
    const chunks = []; let size = 0;
    for await (const c of res.body ?? []) {
      size += c.length;
      if (size > maxBytes) { throw bad('response_too_large'); }
      chunks.push(c);
    }
    const body = Buffer.concat(chunks);
    return { status: res.status, ok: res.ok, url: url.href, headers: res.headers, body, text: () => body.toString('utf8'), json: () => JSON.parse(body.toString('utf8')) };
  }
  throw bad('too_many_redirects');
}
