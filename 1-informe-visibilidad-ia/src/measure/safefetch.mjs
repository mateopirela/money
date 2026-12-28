// La dirección la escribe el cliente: solo http(s), solo IP públicas (también tras cada redirección) y con límites.
import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { pinnedFetch, usesProxy } from './pinned.mjs';

const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4]]) blocked.addSubnet(net, bits, 'ipv4');
const global6 = new BlockList();
global6.addSubnet('2000::', 3, 'ipv6');
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) blocked.addSubnet(net, bits, 'ipv6');

export function isPublicIp(ip) {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, 'ipv4');
  // En IPv6 solo se acepta el espacio global; deja fuera ::1, fc00::, fe80::, ::ffff:a.b.c.d y 64:ff9b::.
  if (v === 6) return global6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
  return false;
}

export class BlockedUrl extends Error { constructor(m) { super(m); this.name = 'BlockedUrl'; this.code = 'blocked_url'; } }

export const assertPublicUrl = async (ctx, input, opts) => (await resolvePublic(ctx, input, opts)).url;

/** → {url, addresses}: la dirección y las IP públicas a las que hay que conectarse. */
async function resolvePublic(ctx, input, { httpsOnly = false } = {}) {
  let url;
  try { url = new URL(input); } catch { throw new BlockedUrl('That is not a valid web address.'); }
  if (!(url.protocol === 'https:' || (!httpsOnly && url.protocol === 'http:'))) throw new BlockedUrl(httpsOnly ? 'The address must start with https://' : 'The address must start with http:// or https://');
  if (url.username || url.password) throw new BlockedUrl('The address must not contain a username or password.');
  if (url.port && !['80', '443'].includes(url.port)) throw new BlockedUrl('The address uses a port we do not allow.');
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (isIP(host)) {
    if (!isPublicIp(host)) throw new BlockedUrl('That address is not on the public internet.');
    return { url, addresses: [{ address: host, family: isIP(host) }] };
  }
  if (!host.includes('.') || /\.(local|localhost|internal|lan|home|corp|arpa|onion)$/i.test(host)) throw new BlockedUrl('That address is not on the public internet.');
  let found;
  try { found = await (ctx.lookup || dnsLookup)(host, { all: true }); } catch { throw Object.assign(new Error(`We could not find ${host}.`), { code: 'dns' }); }
  const ips = (Array.isArray(found) ? found : [found]).map((x) => x.address);
  if (!ips.length || !ips.every(isPublicIp)) throw new BlockedUrl('That address is not on the public internet.');
  return { url, addresses: ips.map((address) => ({ address, family: isIP(address) })) };
}

async function readLimited(res, maxBytes, signal) {
  if (!res.body?.getReader) return (await res.text()).slice(0, maxBytes);
  const reader = res.body.getReader(), parts = [];
  const abort = () => { reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  let size = 0;
  try {
    while (size < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); size += value.length;
    }
  } finally { signal.removeEventListener('abort', abort); reader.cancel().catch(() => {}); }
  if (signal.aborted) throw Object.assign(new Error('timeout'), { code: 'timeout' });
  return new TextDecoder('utf-8').decode(Buffer.concat(parts).subarray(0, maxBytes));
}

/** GET (u otro método) con guarda. Devuelve {status, url, headers, text}. Con `credentials` no se siguen redirecciones. */
export async function safeFetch(ctx, input, { method = 'GET', headers = {}, body, maxBytes = 1_500_000, timeoutMs = 10_000, maxRedirects = 4, httpsOnly = false, credentials = false } = {}) {
  const signal = AbortSignal.timeout(timeoutMs);
  let target = String(input);
  for (let hop = 0; ; hop++) {
    const { url, addresses } = await resolvePublic(ctx, target, { httpsOnly });
    // Las pruebas y la demostración traen su propio ctx.fetch. El de Node solo se usa si hay que salir por un proxy.
    const direct = ctx.fetch === globalThis.fetch && !usesProxy(url.protocol);
    const res = await (direct ? pinnedFetch : ctx.fetch)(url.href, {
      method, body, redirect: 'manual', signal, ...(direct ? { addresses } : {}),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; VisibilityAudit/1.0)', accept: 'text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5', ...headers },
    });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (next && !credentials) {
      res.body?.cancel?.().catch?.(() => {});
      if (hop >= maxRedirects) throw Object.assign(new Error('Too many redirects'), { code: 'redirects' });
      target = new URL(next, url).href;
      continue;
    }
    return { status: res.status, url: url.href, headers: res.headers, text: await readLimited(res, maxBytes, signal) };
  }
}
