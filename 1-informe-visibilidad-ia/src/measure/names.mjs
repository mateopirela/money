// Nombres que los motores repiten y que no están entre las fichas. Mejor callar uno que inventar un competidor.
import { classifyAnswer, readAnswer, tokenize, tidy, GENERIC, METROS } from './match.mjs';

const set = (s) => new Set(s.split(/\s+/));
// Lo que delata a un negocio: una de estas palabras dentro del nombre.
const KIND = set(`dental dentistry dentist dentists orthodontics periodontics prosthodontics endodontics implantology surgery clinic clinics center centers centre
  institute associates group studio specialists practice company co llc pllc inc law attorneys plumbing roofing hvac electric electrical heating cooling
  services contractors construction remodeling spa medical health wellness veterinary landscaping cleaners movers moving realty agency partners family solutions smiles`);
// Tratamientos, adjetivos y consejos: «Sedation Dentistry» no es nadie.
const TOPIC = set(`sedation restorative preventive prevention holistic laser digital guided bone graft grafting sinus lift ct cbct scan 3d x-ray all-on-4 allon4 on 4 single multiple arch bridge crown crowns
  veneers whitening root canal extraction extractions cost costs price pricing financing payment plans warranty reviews review experience credentials certified board questions ask
  consultation free second opinion technology materials credential location insurance accepted type types tips key factors what how why when which who your our my their the best top highly rated
  recommended options option other notable popular leading independent private large small national chain chains corporate university dental-school school teaching low budget luxury high end
  before after procedure procedures treatment treatments planning surgical follow aftercare choose choosing consider considerations fit good great patient patients doctor doctors dr
  commercial residential water heater drain sewer leak installation replacement maintenance inspection inspections estimate estimates licensing licensed injury accident accidents criminal divorce personal`);
const CONTACT = /\(?\d{3}\)?[\s.\-–]{0,2}\d{3}[\s.\-–]\d{4}|\b[1-5]\.\d\b|\b\d[\d,]*\+? (?:Google )?reviews\b|\b\d{2,6} [A-Z][\w. ]{2,30} (?:St|Ave|Blvd|Rd|Dr|Hwy|Street|Avenue|Road|Pkwy|Ln|Way)\b/;

/** Candidatos de una respuesta: principio de un punto de lista o título, con el nombre en negrita, enlazado o numerado. */
function candidates(answer) {
  const { lines, cited } = readAnswer(answer);
  const out = new Map();
  lines.forEach((raw, i) => {
    if (raw.length > 1200) return;
    const m = raw.match(/^\s*(?:#{1,6}\s+)?(?:[-*•]\s+|\d{1,2}[.)]\s+)?(?:#{1,6}\s+)?(?:\*\*|__)?\s*(?:\d{1,2}[.)]\s+)?(?:\*\*|__)?\u0002?([^*_\u0002\u0003|:–—(]{4,80}?)\u0003?\s*(?:\*\*|__|\u0003|\s[–—-]\s|\(|:|,|$)/u);
    if (!m || !/^\s*(?:#|[-*•]\s|\d|\*\*|\u0002)/.test(raw)) return;
    const name = tidy(m[1]).replace(/[.,;]+$/, '');
    const next = lines.slice(i + 1, i + 5);
    const stop = next.findIndex((l) => /^\s*(?:#{1,6}\s|\d{1,2}[.)]\s|\*\*)/.test(l));
    const block = [raw, ...(stop < 0 ? next : next.slice(0, stop))].join('\n').slice(0, 1500);
    const linked = cited.some((c) => c.shown && c.line === i && tidy(c.label).startsWith(name));
    const old = out.get(name);
    out.set(name, { proof: old?.proof || linked || CONTACT.test(block), numbered: old?.numbered || /^\s*(?:#{1,6}\s+)?(?:\*\*|__)?\s*\d{1,2}[.)]\s/.test(raw) });
  });
  return out;
}

/** → [{name, answers}] de más a menos. Exige repetición, forma de nombre propio y un dato de contacto o enlace al lado, o ser un punto numerado en una de cada cinco respuestas. */
export function unlistedNames(probes, known, { city, state } = {}) {
  const place = new Set(tokenize(`${city || ''} ${state || ''}`).map((t) => t.n));
  const min = Math.max(3, Math.ceil(probes.length * 0.05));
  const by = new Map();
  for (const p of probes) {
    const here = new Set();
    for (const [name, { proof, numbered }] of candidates(p.answer)) {
      const t = tokenize(name);
      const w = t.filter((x) => !['and', 'of', 'the', 'at', 'in', 'for'].includes(x.n));
      if (w.length < 2 || w.length > 8 || !w.every((x) => x.cap) || /[?!]/.test(name)) continue;
      if (!w.some((x) => KIND.has(x.n))) continue;
      if (!w.some((x) => /^\p{L}{3}/u.test(x.n) && !KIND.has(x.n) && !TOPIC.has(x.n) && !GENERIC.has(x.n) && !METROS.has(x.n) && !place.has(x.n))) continue;
      const key = w.filter((x) => !place.has(x.n) && !['llc', 'pllc', 'pa', 'inc', 'pc'].includes(x.n)).map((x) => x.n).join(' ');
      if (here.has(key)) continue;
      here.add(key);
      const e = by.get(key) || { name, answers: 0, proofs: 0, numbered: 0, questions: new Set() };
      e.answers++; e.proofs += proof ? 1 : 0; e.numbered += numbered ? 1 : 0; e.questions.add(p.question_idx);
      by.set(key, e);
    }
  }
  return [...by.values()].filter((e) => e.answers >= min && (e.proofs >= 2 || e.numbered >= 0.2 * probes.length) && e.questions.size >= 2)
    .filter((e) => [...classifyAnswer(`1. **${e.name}**`, known, { home: city }).values()].every((r) => r.status === 'absent'))
    .sort((a, b) => b.answers - a.answers || a.name.localeCompare(b.name)).slice(0, 5).map(({ name, answers }) => ({ name, answers }));
}
