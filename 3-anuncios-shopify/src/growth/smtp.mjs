import tls from 'node:tls';
import { randomUUID } from 'node:crypto';

const noCrlf = (s) => { if (/[\r\n\0]/.test(s)) throw Object.assign(new Error('header_injection'), { permanent: true }); return s; };
const word = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : (s.match(/[\s\S]{1,10}/gu) || []).map((c) => `=?UTF-8?B?${Buffer.from(c).toString('base64')}?=`).join('\r\n '));
export const parseFrom = (v) => { const m = String(v).match(/^\s*"?([^"<]*?)"?\s*<([^<>\s]+@[^<>\s]+)>\s*$/) || [null, '', String(v).trim()]; return { name: m[1].trim(), email: m[2].toLowerCase() }; };
export const parseUrl = (url, scheme) => { const u = new URL(url); if (u.protocol !== `${scheme}:` || !u.hostname || !u.username) throw new Error(`${scheme} url`); return { host: u.hostname, port: Number(u.port) || null, user: decodeURIComponent(u.username), pass: decodeURIComponent(u.password) }; };

export function buildMime({ from, to, subject, text, headers = {}, date = new Date() }) {
  const f = parseFrom(from), id = `<${randomUUID()}@${f.email.split('@')[1]}>`;
  const h = { From: f.name ? `${/^[\w .&'-]+$/.test(f.name) ? `"${f.name}"` : word(f.name)} <${f.email}>` : f.email, To: to, Subject: word(noCrlf(subject)),
    Date: date.toUTCString().replace('GMT', '+0000'), 'Message-ID': id, 'MIME-Version': '1.0', 'Content-Type': 'text/plain; charset=utf-8', 'Content-Transfer-Encoding': 'base64', ...headers };
  for (const [k, v] of Object.entries(h)) if (k !== 'Subject' && k !== 'From') noCrlf(v);
  return { id, raw: `${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n${Buffer.from(text.replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}(?=.)/g, '$&\r\n')}\r\n` };
}

/** SMTP mínimo sobre TLS directo (465). Un solo destinatario por conexión, a propósito. */
export async function smtpSend({ url, from, to, mime, connect = (o) => tls.connect(o), timeoutMs = 30_000 }) {
  const { host, port, user, pass } = parseUrl(url, 'smtps');
  const sock = connect({ host, port: port || 465, servername: host });
  let buf = '', wake = null, dead = null, phase = 'connect';
  const kick = () => { wake?.(); wake = null; };
  sock.setTimeout(timeoutMs, () => sock.destroy(new Error('timeout')));
  sock.on('data', (d) => { buf += d.toString('latin1'); kick(); });
  sock.on('error', (e) => { dead = e; kick(); }); sock.on('close', () => { dead ||= new Error('closed'); kick(); });
  const reply = async () => {
    for (;;) {
      const m = buf.match(/^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\r?\n/);
      if (m) { buf = buf.slice(m[0].length); return { code: Number(m[1]), text: m[0].trim() }; }
      if (dead) throw dead;
      await new Promise((r) => { wake = r; });
    }
  };
  const cmd = async (line, ok) => {
    if (line !== null) sock.write(`${line}\r\n`);
    const r = await reply();
    if (r.code !== ok) throw Object.assign(new Error(`smtp ${r.code}`), { smtpCode: r.code, permanent: r.code >= 500 });
    return r;
  };
  try {
    await cmd(null, 220);
    await cmd(`EHLO ${from.split('@')[1]}`, 250);
    phase = 'auth'; await cmd(`AUTH PLAIN ${Buffer.from(`\0${user}\0${pass}`).toString('base64')}`, 235);
    phase = 'mail'; await cmd(`MAIL FROM:<${noCrlf(from)}>`, 250);
    phase = 'rcpt'; await cmd(`RCPT TO:<${noCrlf(to)}>`, 250);
    phase = 'data'; await cmd('DATA', 354);
    phase = 'sent'; // desde aquí, si se corta, no sabemos si llegó: se da por enviado y no se repite
    await cmd(`${mime.replace(/^\./gm, '..')}.`, 250);
    sock.write('QUIT\r\n');
    return { ok: true };
  } catch (e) { throw Object.assign(e, { phase }); } finally { sock.end(); }
}
