import test from 'node:test';
import assert from 'node:assert/strict';
import { isMentioned, classifyMention, extractRivals, readAnswer, sameBrand } from '../src/measure/match.mjs';

// Todos los nombres, teléfonos y dominios son inventados.
const mk = (name, x = {}) => ({ name, city: 'Tampa', state: 'FL', ...x });
const TDI = mk('Tampa Dental Implants', { domain: 'tdi.example', phone: '+1 813-555-0133', city: 'Lutz' });
const TBDI = mk('Tampa Bay Dental Implants & Periodontics - Dr. Alan Q Reyes (Westshore)', { domain: 'tbdi.example', city: 'St. Petersburg' });
const INST = mk('Tampa Bay Academy of Oral Surgery & Dental Implants', { domain: 'academy.example' });
const BRIGHT = mk('BrightArch Dental Implant Center - Tampa', { domain: 'brightarch.example' });
const HARBOR = mk('Harbor Implant Center', { domain: 'harborimplant.example', phone: '+1 813-555-0100' });
const PERIO = mk('Palmetto Periodontics & Implant Dentistry', { domain: 'palmettoperio.example' });
const DOC = mk('Implant & Gum Therapy - Tampa - Peter B. Quillfeather Jr., D.D.S.', { domain: 'gumtherapy.example' });
const GULF = mk('Gulf Smiles', { domain: 'gulfsmiles.example' });
const ALL = [TDI, TBDI, INST, BRIGHT, HARBOR, PERIO, DOC, GULF];
const st = (text, b) => classifyMention(text, b, ALL).status;

test('frases corrientes no son el negocio Tampa Dental Implants', () => {
  for (const t of [
    'If you want Tampa dental implants, compare prices.', 'Dental implants in Tampa, FL cost more.', '## Tampa dental implant clinics worth comparing',
    '1. South Tampa Dental Implants\nA nice clinic.', '**Tampa Bay Dental Implants & Periodontics** is a good option.', 'Tampa Dental Implants Experts say so.',
    'TAMPA. Dental implants are common.', 'Ask three Tampa dental offices.',
  ]) assert.notEqual(st(t, TDI), 'mentioned', t);
  assert.equal(st('If you want Tampa dental implants, compare prices.', TDI), 'absent');
  assert.equal(st('1. South Tampa Dental Implants\nA nice clinic.', TDI), 'absent');
});

test('un título ambiguo queda en duda, no como aparición ni como ausencia', () => {
  assert.equal(st('## Tampa Dental Implants\n\nPrices vary a lot.', TDI), 'unsure');
  assert.equal(st('What Is the Cost of Tampa Dental Implants?', TDI), 'unsure');
});

test('Tampa Dental Implants sí cuenta cuando se usa como nombre', () => {
  for (const t of [
    '### 2. Tampa Dental Implants\nGood for one tooth.', 'You could compare Harbor Implant Center and Tampa Dental Implants this week.',
    '* **Tampa Dental Implants** (Dr. Q) places implants.', '| **Tampa Dental Implants** | implants |', 'Tampa Dental Implants · Lutz',
    'Call (813) 555-0133 for a visit.',
  ]) assert.equal(st(t, TDI), 'mentioned', t);
});

test('gana siempre el nombre más largo', () => {
  const t = '1. Tampa Bay Dental Implants & Periodontics\n2. Tampa Bay Academy of Oral Surgery and Dental Implants';
  assert.equal(st(t, TBDI), 'mentioned');
  assert.equal(st(t, INST), 'mentioned');
  assert.equal(st(t, TDI), 'absent');
});

test('& y and, marcas cortas, titulares y mayúsculas', () => {
  assert.equal(st('Try **Tampa Bay Academy of Oral Surgery and Dental Implants**.', INST), 'mentioned');
  assert.equal(st('Centers like BrightArch or others handle it.', BRIGHT), 'mentioned');
  assert.equal(st('3. BrightArch Dental Implant Center – Tampa', BRIGHT), 'mentioned');
  assert.equal(st('2. Implant & Gum Therapy – Dr. Peter Quillfeather', DOC), 'mentioned');
  assert.equal(st('I would see Dr. Peter B. Quillfeather Jr. first.', DOC), 'unsure');
  assert.equal(st('Palmetto Periodontics is well reviewed.', PERIO), 'mentioned');
  assert.equal(st('Gulf Smiles’ team is friendly, and Gulf Smiles\' prices are fair.', GULF), 'mentioned');
});

test('homónimos y nombres parecidos', () => {
  assert.notEqual(st('Harbor Dental in Seattle', HARBOR), 'mentioned');
  assert.equal(st('Homes near the Tampa Harbor are pricey.', HARBOR), 'absent');
  assert.notEqual(st('Gulf Smile is a toothpaste.', GULF), 'mentioned');
  assert.notEqual(st('New Gulf Smiles opened recently.', GULF), 'mentioned');
  assert.notEqual(st('Gulf Smiles Orthodontics treats kids.', GULF), 'mentioned');
  assert.notEqual(st('We want gulf smiles all around.', GULF), 'mentioned');
});

test('menciones de pasada y otra sede quedan en duda', () => {
  assert.equal(st('He placed thousands during his time at BrightArch.', BRIGHT), 'unsure');
  assert.equal(st('1. BrightArch Dental Implant Center – St. Petersburg', BRIGHT), 'unsure');
});

test('un enlace a la web sin nombrarla es duda; la dirección escrita sí la nombra', () => {
  assert.equal(st('Prices vary. [Implants in Tampa](https://www.gulfsmiles.example/implants#:~:text=x)', GULF), 'unsure');
  assert.equal(st('Prices vary. [Gulf Smiles | Dentist](https://gulfsmiles.example/#:~:text=x)', GULF), 'unsure');
  assert.equal(st('More at gulfsmiles.example today.', GULF), 'mentioned');
  assert.equal(st('See notgulfsmiles.example today.', GULF), 'absent');
  assert.equal(st('1. [Gulf Smiles](https://gulfsmiles.example/?utm_source=chatgpt.com)', GULF), 'mentioned');
});

test('funciona sin la lista de otros negocios y en otros sectores', () => {
  assert.equal(isMentioned('I need a clinic in Tampa Bay.', TBDI), false);
  assert.equal(isMentioned('I like Tampa.', TDI), false);
  const p = mk('Austin Plumbing Experts LLC', { city: 'Austin', state: 'TX' });
  assert.equal(isMentioned('Austin plumbing experts recommend this.', p), false);
  assert.equal(isMentioned('1. **Austin Plumbing Experts** - fast', p), true);
  const j = mk('John Marlowe, DDS');
  assert.equal(isMentioned('See Dr. John K. Marlowe in Tampa.', j), true);
  assert.equal(isMentioned('Marlowe is a detective.', j), false);
  for (const odd of ['', null, undefined, '((((', '[a](b', '**']) assert.equal(isMentioned(odd, GULF), false);
});

test('extractRivals ordena por apariciones y no cuenta el propio', () => {
  const r = extractRivals(['Harbor Implant Center and Gulf Smiles', 'Gulf Smiles'], ALL, { exclude: HARBOR });
  assert.deepEqual(r.map((x) => [x.business.name, x.mentioned, x.total]), [['Gulf Smiles', 2, 2]]);
});

test('sameBrand y lectura de enlaces', () => {
  assert.ok(sameBrand(GULF, mk('Gulf Smiles - Waters Ave', { domain: 'gulfsmiles.example' })));
  assert.ok(!sameBrand(GULF, mk('Gulf Smiles', { domain: 'otro.example' })));
  const r = readAnswer('Good. [T](https://a.example/x_(y)) end');
  assert.equal(r.cited[0].url, 'https://a.example/x_(y)');
});

// Treinta casos escritos antes de probarlos; a la primera acertó 26.
const NC = {
 fj:{name:'Fort Juniper Oral Surgery',city:'Raleigh',state:'NC',domain:'fjos.example'},
 mt:{name:'Mt. Alder Roofing LLC',city:'Asheville',state:'NC',domain:'mtalder.example'},
 br:{name:'Comfort Teeth - Cary, NC',city:'Cary',state:'NC',domain:'comfortteeth.example'},
 qd:{name:'Quality Dental',city:'Raleigh',state:'NC',domain:'qualitydental.example'},
 lw:{name:'Larkwood Law Group, PLLC',city:'Charlotte',state:'NC',domain:'larkwoodlaw.example'},
 cc:{name:'Carolina Cosmetic Dentistry',city:'Charlotte',state:'NC',domain:'ccd.example'},
 zz:{name:'BluePeak Heating & Air',city:'Raleigh',state:'NC',domain:'bluepeak.example'},
 vs:{name:'Dr. Imogen Tarrant, DDS',city:'Durham',state:'NC',domain:'tarrantdds.example'},
};
const NC_CASES = [
['fj','Ft. Juniper Oral Surgery is the one I hear about most.',1],
['fj','The old Fort Juniper is a museum; oral surgery is available nearby.',0],
['fj',"I wasn't able to verify the current hours of Fort Juniper Oral Surgery.",0],
['fj','2. **Fort Juniper Oral Surgery** (4.8, 212 reviews): implants and extractions.',1],
['mt','Mount Alder Roofing has done storm repairs since 1998.',1],
['mt','Roofing on Mount Alder is hard in winter.',0],
['mt','Get quotes from Mt. Alder Roofing, plus two others.',1],
['mt',"I don't have any reviews for Mt. Alder Roofing, so check Google.",0],
['br','Comfort Teeth in Wake Forest takes walk-ins.',0],
['br','Comfort Teeth (Cary) takes walk-ins.',1],
['br','- **Comfort Teeth** – several offices, low prices',1],
['br','Comfort Teeth, Garner: open Saturdays.',0],
['br','You want comfort. Teeth whitening is separate.',0],
['qd','Quality Dental offers payment plans.',1],
['qd','Quality dental work costs more.',0],
['qd','Quality Dental Implants of Apex is new.',0],
['qd','If you cannot get in there, Quality Dental has evening hours.',1],
['lw','Larkwood Law Group handles car accidents.',1],
['lw','Larkwood Law handles car accidents.',1],
['lw','The Larkwood neighborhood has three law firms.',0],
['lw','There is no public information about Larkwood Law Group.',0],
['lw',"If you can't find a lawyer you like, call Larkwood Law Group.",1],
['cc','Carolina cosmetic dentistry prices vary by city.',0],
['cc','| **Carolina Cosmetic Dentistry** | veneers, implants | Charlotte |',1],
['cc','South Carolina Cosmetic Dentistry is in Greenville.',0],
['zz','Blue Peak Heating and Air is a family company.',1],
['zz','BluePeak came out the same day.',1],
['zz','Heating and air from the blue peak of the mountain.',0],
['vs','Dr. Tarrant in Durham places implants. Imogen Tarrant trained at UNC.',1],
['vs','Dr. Tarrant Hill is a different dentist.',0],
];

test('treinta casos nuevos en otros nombres, sectores y ciudades', () => {
  const all = Object.values(NC).map((b, i) => Object.assign(b, { id: i + 1 }));
  for (const [k, text, named] of NC_CASES) assert.equal(classifyMention(text, NC[k], all, { home: NC[k].city }).status === 'mentioned', Boolean(named), `${k}: ${text}`);
});

test('otra sede, «no encontré información», Saint y St., y nombre corriente con verbo', () => {
  const chain = mk('Aspenglow Dental - Kendall, FL', { city: 'Kendall' }), mary = mk('St. Mary Dental Group'), brick = mk('Brickell Implant Studio'), prem = mk('Premier Dental');
  const s = (text, b) => classifyMention(text, b, [], { home: 'Miami' }).status;
  assert.notEqual(s('Aspenglow Dental (Hialeah) has financing.', chain), 'mentioned');
  assert.equal(s('Aspenglow Dental offers low-cost implants at many locations.', chain), 'mentioned');
  assert.notEqual(s('I could not find reliable information about Brickell Implant Studio.', brick), 'mentioned');
  assert.equal(s('1. Brickell Implant Studios – modern office', brick), 'mentioned');
  assert.equal(s('Saint Mary Dental Group accepts cards.', mary), 'mentioned');
  assert.equal(s('**St. Mary Dental Group** accepts cards.', mary), 'mentioned');
  assert.equal(s('Premier Dental is a good first call.', prem), 'mentioned');
  assert.notEqual(s('Look for a premier dental provider.', prem), 'mentioned');
});

test('texto ajeno hostil: menos de 200 ms con 100 KB', () => {
  for (const x of ['[', 'a.a.a.', '[a](b', "a'", ' ', '**', '1. ', '(813) ', '555 ', 'Gulf Smiles, ', 'a-', '[a](b) ', '\n', '| ']) {
    const text = x.repeat(Math.ceil(100_000 / x.length));
    const t = performance.now();
    classifyMention(text, GULF, ALL);
    const ms = performance.now() - t;
    assert.ok(ms < 200, `${JSON.stringify(x)}: ${Math.round(ms)} ms`);
  }
});
