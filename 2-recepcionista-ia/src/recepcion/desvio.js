// Instrucciones de desvío condicional (solo llamadas sin contestar u ocupadas).
// Comprobado el 28-12-2026 en las páginas de cada operadora: Verizon (support/call-forwarding-faqs),
// T-Mobile (self-service-short-codes) y AT&T línea fija de empresa (KM1181691). Las demás no publican un código que se
// haya podido confirmar: se manda al dueño a su portal o a llamar a la operadora, nunca un código dudoso.
export function operadoras(numero) {
  const d = numero.replace(/\D/g, '').slice(-10), legible = `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  return [
    { nombre: 'Verizon Wireless', pasos: `From your business phone, dial *71${d} and press call. To turn it off, dial *73.` },
    { nombre: 'T-Mobile', pasos: `Dial **61*1${d}# for unanswered calls, then **67*1${d}# for busy and **62*1${d}# for phone off or out of range. To turn them off, dial ##61#, ##67# and ##62#.` },
    { nombre: 'AT&T business landline', pasos: `Press *92, enter ${d}, then press # for unanswered calls. Press *90, enter ${d}, then press # for busy. To turn them off, press *93# and *91#.` },
    { nombre: 'AT&T Wireless', pasos: `Call AT&T from your phone (dial 611) and ask for "conditional call forwarding, no answer and busy" to ${legible}.` },
    { nombre: 'Comcast Business, Spectrum, Cox and other phone companies', pasos: `Codes differ by plan. In your online phone settings look for "Call Forward No Answer" and "Call Forward Busy" and enter ${legible}, or call them and ask for both.` },
    { nombre: 'RingCentral, Vonage, Google Voice, 8x8 and other internet phones', pasos: `In the admin portal, open call handling for your main number and send unanswered and busy calls to the outside number ${legible}, before voicemail.` },
  ];
}
export const instruccionesDesvio = (numero) => `Set your phone to forward only the calls you do not answer:\n\n${operadoras(numero).map((o) => `${o.nombre}: ${o.pasos}`).join('\n\n')}\n\nIf a code does not work, call your phone company and ask for "call forwarding when unanswered and when busy". Codes and fees can differ by plan. Set forwarding to start before your own voicemail picks up, or voicemail will take the call first.\n\nTo test: from a different phone, call your business number and let it ring.`;
