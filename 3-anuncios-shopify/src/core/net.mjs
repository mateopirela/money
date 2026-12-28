import dns from 'node:dns';
import https from 'node:https';
import { isIP } from 'node:net';
import { pipeline } from 'node:stream';
import zlib from 'node:zlib';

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

/** Con proxy de salida es él quien resuelve y conecta; aquí solo se descarta lo que ya se ve que es interno. */
const viaProxy = () => process.env.NODE_USE_ENV_PROXY === '1' && !!(process.env.HTTPS_PROXY || process.env.https_proxy);
async function fetchViaProxy(url, { signal, headers }) {
  const addrs = await dns.promises.lookup(url.hostname, { all: true }).catch(() => []);
  if (addrs.some((a) => isPrivateIp(a.address))) throw bad('blocked_host');
  const res = await fetch(url, { redirect: 'manual', signal, headers });
  return { status: res.status, headers: res.headers, stream: res.body ?? [], discard: () => res.body?.cancel() };
}

/** Resuelve una sola vez y entrega al socket esa misma respuesta ya validada: un segundo DNS no puede cambiar el destino. */
function publicLookup(host, opts, cb) {
  dns.lookup(host, { ...opts, all: true }, (err, addrs) => {
    if (err) return cb(err);
    if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) return cb(bad('blocked_host'));
    return opts.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
  });
}
const DECODERS = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, br: zlib.createBrotliDecompress, deflate: zlib.createInflate };
function fetchDirect(url, { signal, headers }) {
  return new Promise((resolve, reject) => {
    // agent: false abre un socket por petición, así ninguno se salta publicLookup.
    const req = https.request(url, { agent: false, lookup: publicLookup, signal, headers: { accept: '*/*', 'accept-encoding': 'gzip, br', ...headers } }, (res) => {
      const h = new Headers();
      for (let i = 0; i < res.rawHeaders.length; i += 2) h.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
      const decoder = DECODERS[h.get('content-encoding')?.trim().toLowerCase()];
      const empty = res.statusCode === 204 || res.statusCode === 304;
      const stream = decoder && !empty ? pipeline(res, decoder(), () => {}) : res; // el error llega a quien lee el stream
      resolve({ status: res.statusCode, headers: h, stream, discard: () => { stream.on('error', () => {}); stream.destroy(); res.destroy(); } });
    });
    req.on('error', reject);
    req.end();
  });
}

/** GET a un sitio elegido por un tercero: valida cada salto, limita tiempo y tamaño. */
export async function safeFetch(input, { maxBytes = 8_000_000, timeoutMs = 20_000, headers = {}, hops = 5 } = {}) {
  let url = normalizeStoreUrl(String(input));
  const init = { signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'Mozilla/5.0 (compatible; StaticAdsResearch/1.0)', ...headers } };
  for (let i = 0; i <= hops; i++) {
    const res = await (viaProxy() ? fetchViaProxy : fetchDirect)(url, init);
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.discard();
      url = normalizeStoreUrl(new URL(res.headers.get('location'), url).href);
      continue;
    }
    const chunks = []; let size = 0;
    for await (const c of res.stream) {
      size += c.length;
      if (size > maxBytes) { throw bad('response_too_large'); }
      chunks.push(c);
    }
    const body = Buffer.concat(chunks);
    return { status: res.status, ok: res.status >= 200 && res.status < 300, url: url.href, headers: res.headers, body, text: () => body.toString('utf8'), json: () => JSON.parse(body.toString('utf8')) };
  }
  throw bad('too_many_redirects');
}
