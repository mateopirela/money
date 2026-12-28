// fetch que se conecta a las IP ya comprobadas. Con el fetch normal, el DNS se consulta otra vez y puede contestar una IP interna.
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import { Readable, pipeline } from 'node:stream';

/** ¿Sale por un proxy? Entonces la conexión y el DNS son del proxy, y solo fetch sabe usarlo. */
export function usesProxy(protocol, env = process.env) {
  if (env.NODE_USE_ENV_PROXY !== '1') return false;
  return Boolean(protocol === 'https:' ? env.HTTPS_PROXY || env.https_proxy : env.HTTP_PROXY || env.http_proxy);
}

const UNZIP = { gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };

/** `addresses`: [{address, family}] ya validadas. El nombre sigue yendo en Host y SNI, y el certificado se comprueba contra él. `tls` es para las pruebas. */
export function pinnedFetch(href, { method = 'GET', headers = {}, body, signal, addresses, tls } = {}) {
  const url = new URL(href);
  const lookup = (_host, opts, cb) => (opts?.all ? cb(null, addresses) : cb(null, addresses[0].address, addresses[0].family));
  return new Promise((resolve, reject) => {
    const req = (url.protocol === 'https:' ? https : http).request(url, { method, headers: { 'accept-encoding': 'gzip, deflate, br', ...headers }, lookup, agent: false, signal, ...tls }, (res) => {
      const out = new Headers();
      for (let i = 0; i < res.rawHeaders.length; i += 2) { try { out.append(res.rawHeaders[i], res.rawHeaders[i + 1]); } catch { /* cabecera no válida */ } }
      const status = res.statusCode;
      if (status < 200 || status > 599) { res.destroy(); return reject(new Error('estado HTTP no válido')); }
      if ([204, 205, 304].includes(status) || method === 'HEAD') { res.resume(); return resolve(new Response(null, { status, headers: out })); }
      const unzip = UNZIP[String(res.headers['content-encoding'] || '').trim().toLowerCase()];
      const stream = unzip ? pipeline(res, unzip(), () => {}) : res;
      resolve(new Response(Readable.toWeb(stream), { status, headers: out }));
    });
    req.on('error', reject);
    req.end(body);
  });
}
