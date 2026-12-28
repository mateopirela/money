// Lo que los cinco productos comparten: los relojes y el correo entrante.
// Resend da un solo aviso en el plan gratuito: aquí se comprueba la firma y se pasa a quien le toca, sin tocar el mensaje.
import { createServer } from 'node:http';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const MAX = 256 * 1024;
const addr = (s) => (/<([^<>]+)>\s*$/.exec(String(s ?? ''))?.[1] ?? String(s ?? '')).trim().toLowerCase();
const list = (v) => [].concat(v ?? []).map(addr);

export function firmaValida(secret, h, raw, now = Date.now()) {
  const id = h['svix-id'], ts = h['svix-timestamp'];
  if (!secret || !id || !/^\d+$/.test(ts ?? '') || Math.abs(now / 1000 - Number(ts)) > 300) return false;
  const good = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${ts}.`).update(raw).digest();
  return String(h['svix-signature'] ?? '').split(' ').some((f) => {
    const [v, s = ''] = f.split(/,(.*)/s), got = Buffer.from(s, 'base64');
    return v === 'v1' && got.length === good.length && timingSafeEqual(got, good);
  });
}

/** A quién va un aviso: 'recepcionista', 'vigilancia', 'dueno' o nada. */
export function destinos(ev, dominio) {
  const d = ev?.data ?? {}, box = (a) => (a.endsWith(`@${dominio}`) ? a.slice(0, -dominio.length - 1) : null);
  const app = { phone: 'recepcionista', rivals: 'vigilancia' };
  if (ev?.type !== 'email.received') return [app[box(addr(d.from))]].filter(Boolean); // rebotes y quejas: el producto que lo envió
  const boxes = list(d.to).concat(list(d.cc), list(d.received_for)).map(box);
  const out = new Set(boxes.map((b) => app[b] ?? (['visibility', 'ads', 'leads', 'hello'].includes(b) ? 'dueno' : null)).filter(Boolean));
  return [...out];
}

const URLS = { recepcionista: 'http://recepcionista:3000/webhooks/resend', vigilancia: 'http://vigilancia:8787/api/inbound-email' };

export function crearPortero({ env = process.env, fetch: f = fetch, urls = URLS } = {}) {
  const { DOMINIO = '', RESEND_API_KEY: key, RESEND_WEBHOOK_SECRET: secret, CORREO_DUENO: owner } = env;
  const api = (path, init = {}) => f(`https://api.resend.com${path}`, { ...init, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json', ...init.headers }, signal: AbortSignal.timeout(15_000) });

  /** Informe, anuncios y lista no leen correo: lo que les escriban llega al dueño, que contesta con «Responder». */
  async function alDueno(d) {
    const from = addr(d.from);
    if (!owner || !/^[\w-]{8,80}$/.test(d.email_id ?? '') || !from || from === addr(owner) || from.endsWith(`@${DOMINIO}`) || /^(mailer-daemon|postmaster|no-?reply)@/.test(from)) return 200;
    const r = await api(`/emails/receiving/${d.email_id}`);
    if (!r.ok) return 502;
    const m = await r.json();
    if (Object.entries(m.headers ?? {}).some(([k, v]) => k.toLowerCase() === 'auto-submitted' && String(v).toLowerCase() !== 'no')) return 200;
    const s = await api('/emails', { method: 'POST', headers: { 'idempotency-key': `dueno-${d.email_id}` }, body: JSON.stringify({
      from: `Correo de clientes <hello@${DOMINIO}>`, to: [owner], reply_to: from, subject: `[${list(d.to)[0] ?? ''}] ${String(m.subject ?? '').replace(/[\r\n]+/g, ' ').slice(0, 200)}`,
      text: `De: ${from}\nPara: ${list(d.to).join(', ')}\n\n${String(m.text || String(m.html ?? '').replace(/<[^>]+>/g, ' ')).slice(0, 20_000)}`,
    }) });
    return s.ok ? 200 : 502;
  }

  async function aviso(headers, raw) {
    if (!secret || !key) return 503;
    if (!firmaValida(secret, headers, raw)) return 401;
    let ev; try { ev = JSON.parse(raw); } catch { return 400; }
    const pasar = Object.fromEntries(['svix-id', 'svix-timestamp', 'svix-signature', 'content-type'].map((k) => [k, headers[k] ?? '']));
    const out = await Promise.all(destinos(ev, DOMINIO).map((a) => (a === 'dueno' ? alDueno(ev.data)
      : f(urls[a], { method: 'POST', headers: pasar, body: raw, signal: AbortSignal.timeout(60_000) }).then((r) => r.status)).catch(() => 502)));
    return out.find((s) => s >= 300) ? 502 : 200; // Resend reintenta; cada producto descarta lo repetido
  }

  return createServer((req, res) => {
    const end = (s) => { res.writeHead(s); res.end(); };
    if (req.method !== 'POST' || req.url.split('?')[0] !== '/avisos/resend') return end(404);
    const parts = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > MAX) { end(413); req.destroy(); } else parts.push(c); });
    req.on('error', () => {});
    req.on('end', () => { if (size <= MAX) aviso(req.headers, Buffer.concat(parts)).then(end, () => end(502)); });
  });
}

/** Minutos UTC en que toca el ciclo de vigilancia: cada día a las 12:15 y los lunes también cada hora de 12:45 a 20:45. */
export const tocaVigilancia = (d) => {
  const h = d.getUTCHours(), m = d.getUTCMinutes();
  return (h === 12 && m === 15) || (d.getUTCDay() === 1 && m === 45 && h >= 12 && h <= 20);
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { env } = process;
  crearPortero().listen(8099, () => console.log('portero: en marcha'));
  const busy = new Set();
  const llamar = async (name, url, token) => {
    if (busy.has(name)) return;
    busy.add(name);
    try {
      const r = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(290_000) });
      if (!r.ok) console.log(`${name}: HTTP ${r.status}`);
      return r.ok;
    } catch (e) { console.log(`${name}: ${e.cause?.code ?? e.name}`); return false; } finally { busy.delete(name); }
  };
  const recepcion = () => llamar('reloj recepcionista', 'http://recepcionista:3000/cron/tick', env.CRON_RECEPCIONISTA);
  const vigilancia = () => llamar('reloj vigilancia', 'http://vigilancia:8787/api/tick', env.CRON_VIGILANCIA);
  let last = '';
  setInterval(() => {
    const now = new Date(), minute = now.toISOString().slice(0, 16);
    if (minute === last) return;
    last = minute;
    recepcion();
    if (tocaVigilancia(now)) vigilancia();
  }, 5_000);
  setTimeout(vigilancia, 90_000); // recupera el ciclo si el servidor estaba apagado; repetirlo no duplica nada
  for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(0));
}
