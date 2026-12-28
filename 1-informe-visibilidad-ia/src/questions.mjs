// Lo que preguntaría un cliente real. Sin nombrar nunca al negocio: si no, la aparición no significaría nada.
const TEMPLATES = {
  'dental implants': [
    'Who is the best dental implant dentist in {place}?',
    'I need a dental implant in {place}. Which clinics should I call?',
    'Best place for All-on-4 dental implants in {place}',
    'Affordable dental implants in {place}: which clinics do you recommend?',
    'Which {place} dentist has the most experience with full mouth dental implants?',
    'Top rated implant dentists near {place} with good reviews',
    'I lost a front tooth. Who should replace it with an implant in {place}?',
    'Where can I get same-day dental implants in {place}?',
    'Which periodontist or oral surgeon in {place} is best for implants with bone loss?',
    'Compare the best dental implant centers in {place}',
  ],
  default: [
    'Who is the best {vertical} provider in {place}?',
    'I need {vertical} in {place}. Which companies should I call?',
    'Top rated {vertical} near {place} with good reviews',
    'Affordable {vertical} in {place}: who do you recommend?',
    'Which {place} company has the most experience with {vertical}?',
    'Most trusted {vertical} businesses in {place}',
    'Who can help me with {vertical} in {place} this week?',
    'Compare the best {vertical} options in {place}',
    'Which {vertical} business in {place} has the best customer service?',
    'I am new in {place}. Who do locals use for {vertical}?',
  ],
};

const words = (s) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => (w.length > 3 && !/ss$/.test(w) ? w.replace(/s$/, '') : w)).join(' ');
const KNOWN = { 'dental implant': 'dental implants', implant: 'dental implants', 'tooth implant': 'dental implants', 'teeth implant': 'dental implants', 'implant dentist': 'dental implants', 'dental implant dentist': 'dental implants', 'implant dentistry': 'dental implants' };

/** Una sola forma del servicio, venga de un formulario, de Stripe o de la configuración. */
export function normalizeVertical(value) {
  const v = String(value || '').replace(/\s+/g, ' ').trim();
  const known = KNOWN[words(v)];
  if (known) return known;
  // Las siglas (HVAC, IT) se respetan, salvo que todo esté escrito en mayúsculas.
  const shout = v.includes(' ') && v === v.toUpperCase();
  return v.split(' ').map((w) => (!shout && /^[A-Z]{2,4}$/.test(w) ? w : w.toLowerCase())).join(' ');
}
/** Para comparar: sin mayúsculas ni plurales. */
export const verticalKey = (value) => words(normalizeVertical(value));

export function questionsFor({ vertical, city, state }) {
  const list = TEMPLATES[normalizeVertical(vertical)] || TEMPLATES.default;
  return list.map((q) => q.replaceAll('{place}', `${city}, ${state}`).replaceAll('{vertical}', vertical));
}
