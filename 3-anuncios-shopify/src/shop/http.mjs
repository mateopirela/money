const httpError = (status, code) => Object.assign(new Error(code), { status, code });

export async function readBody(req, max) {
  if (Number(req.headers['content-length']) > max) throw httpError(413, 'too_large');
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > max) throw httpError(413, 'too_large'); chunks.push(c); }
  return Buffer.concat(chunks);
}
export async function readForm(req, max = 32_000) {
  if (!/^application\/x-www-form-urlencoded/i.test(req.headers['content-type'] || '')) throw httpError(415, 'bad_type');
  return new URLSearchParams((await readBody(req, max)).toString('utf8'));
}
/** Formulario con archivo: solo campos de texto y un CSV, así que basta con partir por el separador. */
export async function readMultipart(req, max) {
  const b = /^multipart\/form-data;.*boundary="?([^";]{1,100})"?/i.exec(req.headers['content-type'] || '')?.[1];
  if (!b) throw httpError(415, 'bad_type');
  const raw = (await readBody(req, max)).toString('latin1'); const out = {};
  for (const part of raw.split(`--${b}`).slice(1, -1)) {
    const i = part.indexOf('\r\n\r\n'); if (i < 0) continue;
    const name = /\bname="([^"]*)"/i.exec(part.slice(0, i))?.[1];
    if (name) out[name] = Buffer.from(part.slice(i + 4, -2), 'latin1').toString('utf8');
  }
  return out;
}
