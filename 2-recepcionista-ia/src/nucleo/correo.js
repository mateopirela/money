// Resend. Sin clave no envía: devuelve { simulado: true } y el estado queda registrado como simulado.
export function crearCorreo(ctx) {
  const { config } = ctx;
  return {
    async enviar(m) {
      const { de, para, asunto, texto, html, responderA, cabeceras, idem, canal } = m;
      if (/[\r\n]/.test(`${de}${para}${asunto}`)) throw new Error('Salto de línea en una cabecera de correo');
      if (canal === 'ventas') {
        if (!ctx.buzon) throw Object.assign(new Error('Falta el buzón de ventas'), { noSalio: true });
        return ctx.buzon.enviar(m);
      }
      if (!config.resendKey) return { simulado: true, id: null };
      const r = await ctx.fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${config.resendKey}`, 'content-type': 'application/json',
          ...(idem ? { 'Idempotency-Key': idem } : {}),
        },
        body: JSON.stringify({ from: de, to: [para], subject: asunto, text: texto, html, reply_to: responderA, headers: cabeceras }),
        signal: AbortSignal.timeout(15000),
      });
      const cuerpo = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(`Resend HTTP ${r.status}: ${cuerpo.message ?? ''}`), { estado: r.status });
      return { simulado: false, id: cuerpo.id };
    },
  };
}
