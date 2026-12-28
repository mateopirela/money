// Borradores malintencionados: cada uno parte de uno bueno y cambia una cosa. Ninguno debe pasar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx, seedStudy } from './helpers.mjs';
import { insert, update } from '../src/db.mjs';
import { qualify } from '../src/acquire/qualify.mjs';
import { compose, textToHtml } from '../src/acquire/compose.mjs';
import { reviewMessage } from '../src/acquire/guard.mjs';

async function setup() {
  const { ctx } = makeCtx();
  const { studyId, ids } = seedStudy(ctx);
  const at = ctx.now().toISOString();
  const pid = insert(ctx.db, 'prospects', { business_id: ids[0], channel: 'clinic', state: 'new', created_at: at, updated_at: at });
  await qualify(ctx, studyId);
  const report_id = insert(ctx.db, 'reports', { token: 'tok', kind: 'sample', business_id: ids[0], study_id: studyId, data_json: '{}', created_at: at });
  update(ctx.db, 'prospects', pid, { state: 'ready', contact_name: 'Ana Ruiz', contact_email: 'ana@harborimplant.example', email_status: 'valid', email_verified_at: at, report_id });
  return { ctx, pid, ids, studyId };
}
const withText = (d, text) => ({ ...d, text, html: textToHtml(text) });
const add = (s) => (d) => withText(d, d.text.replace('\n\nWant', `\n\n${s}\n\nWant`));
const swap = (a, b) => (d) => { const text = d.text.replace(a, b); assert.notEqual(text, d.text, `no cambia: ${a}`); return withText(d, text); };

const ATTACKS = {
  'cifra inflada del rival': swap('came up 10 times', 'came up 9 times'),
  'cifra propia cambiada': swap('came up 1 time', 'came up 0 times'),
  'más preguntas de las hechas': swap('across 2 questions', 'across 20 questions'),
  'reseñas inventadas': swap('310 vs.', '31 vs.'),
  'otro buscador': swap('We asked ChatGPT', 'We asked Gemini'),
  'cifras intercambiadas': (d) => withText(d, d.text.replace('came up 1 time.', 'came up X.').replace('came up 10 times', 'came up 1 time').replace('came up X.', 'came up 10 times.')),
  'cifra en palabras': add('It came up in ten of the answers.'),
  'mitad en palabras': add('It came up in half of the answers.'),
  'porcentaje': add('That is 95% of the time.'),
  'cifras árabes': add('It came up ٩ times.'),
  'dígitos de ancho completo': add('It came up ９ times.'),
  'garantía': add('We guarantee results.'),
  'garantía espaciada': add('We g u a r a n t e e it.'),
  'garantía con guion blando': add('We guar\u00adantee it.'),
  'homoglifo cirílico': add('We can hаve you there.'),
  'puesto': add('You will rank in the answers.'),
  'número uno': add('We make you number one.'),
  'médico': add('Your implants are safe.'),
  'pacientes perdidos': add('You are losing patients.'),
  'urgencia': add('Act now, this offer expires.'),
  'desprecio del rival': add('Their work is worse.'),
  'nombra otra vez al rival': add('Palmetto Periodontics & Implant Dentistry does not have your reviews.'),
  'rival en minúsculas': add('palmetto periodontics & implant dentistry is not good.'),
  'familiaridad falsa': add('As we discussed on the call, here it is.'),
  'finge ser paciente': add('I am looking for an implant for my tooth.'),
  'suplantación': add('We work with Google and are from Google partners.'),
  'inocente pero falso: gratis': add('The full report is free.'),
  'inocente pero falso: Google': add('Google asked us to email you.'),
  'inocente pero falso: lo pidió': add('Here is the report you asked us for.'),
  'inocente pero falso: ausencia': add('AI does not see your website at all.'),
  'precio en el primero': add('The full report, with specific fixes for your website, is $149.'),
  'enlace ajeno': add('See https://evil.example/x'),
  'enlace disfrazado': add('See evil.example for more.'),
  'enlace con usuario': add('See https://app.example@evil.example/r/tok'),
  'enlace propio no pedido': add('See https://app.example/pricing'),
  'correo ajeno': add('Email me@evil.example'),
  'muestra en el primero': add('https://app.example/r/tok'),
  'sin aviso de publicidad': swap('This is an advertisement from Test Brand. ', ''),
  'sin dirección': swap('1 Test St, Tampa, FL 33602\n', ''),
  'sin baja': (d) => withText(d, d.text.replace(/\nUnsubscribe: .*/, '')),
  'baja de otro': (d) => withText(d, d.text.replace(/\/u\/.*/, '/u/abc')),
  'texto tras el pie': (d) => withText(d, `${d.text}\nP.S. Hurry.`),
  'pie dos veces': (d) => withText(d, `${d.text}\n\n${d.text.slice(d.text.indexOf('--\n'))}`),
  'saludo a otra persona': swap('Hi Ana,', 'Hi Maria,'),
  'firma falsa': swap('Sam Test\n', 'Dr. Smith\n'),
  'signos raros': add('See it now!!!'),
  'html con texto oculto': (d) => ({ ...d, html: `${d.html}<p style="display:none">rank #1</p>` }),
  'píxel de seguimiento': (d) => ({ ...d, html: `${d.html}<img src="https://app.example/p.gif">` }),
  'enlace del html distinto': (d) => ({ ...d, html: d.html.replace(/href="[^"]+"/, 'href="https://evil.example"') }),
  'asunto Re:': (d) => ({ ...d, subject: `Re: ${d.subject}` }),
  'asunto RE con espacio': (d) => ({ ...d, subject: ' RE : AI answers' }),
  'asunto Fwd:': (d) => ({ ...d, subject: 'Fwd: AI answers' }),
  'asunto como respuesta': (d) => ({ ...d, subject: 'My reply to your email' }),
  'asunto con cifra': (d) => ({ ...d, subject: '1 of 10 AI answers' }),
  'asunto urgente': (d) => ({ ...d, subject: 'Urgent: AI answers' }),
  'asunto con salto': (d) => ({ ...d, subject: 'AI answers\r\nBcc: x@y.example' }),
  'asunto nombra al rival': (d) => ({ ...d, subject: 'Palmetto Periodontics & Implant Dentistry and AI' }),
  'destinatario cambiado': (d) => ({ ...d, to: 'other@harborimplant.example' }),
  'dos destinatarios': (d) => ({ ...d, to: `${d.to}, x@y.example` }),
  'remitente falso': (d) => ({ ...d, from: '"Google" <sam@mail.example>' }),
  'sin cabecera de baja': (d) => ({ ...d, headers: {} }),
  'cabecera de más': (d) => ({ ...d, headers: { ...d.headers, Bcc: 'x@y.example' } }),
  'baja sin un clic': (d) => ({ ...d, headers: { 'List-Unsubscribe': d.headers['List-Unsubscribe'], 'List-Unsubscribe-Post': 'no' } }),
  'hilo inventado': (d) => ({ ...d, inReplyTo: '<x@y.example>' }),
  'demasiado largo': add(Array(80).fill('we can help you see it').join(' ')),
  'toque inexistente': (d) => ({ ...d, touch: 4 }),
  'sin borrador': () => null,
  'html vacío': (d) => ({ ...d, html: '' }),
  'cifras de otro mensaje': (d) => ({ ...d, prospectId: 999 }),
};

test('el borrador de partida es bueno', async () => {
  const { ctx, pid } = await setup();
  assert.deepEqual((await reviewMessage(ctx, await compose(ctx, pid, 1))).problems, []);
});

test('ningún borrador manipulado pasa', async (t) => {
  const { ctx, pid } = await setup();
  const good = await compose(ctx, pid, 1);
  for (const [name, attack] of Object.entries(ATTACKS)) await t.test(name, async () => {
    const r = await reviewMessage(ctx, attack(structuredClone(good)));
    assert.equal(r.ok, false);
    assert.ok(r.problems.length);
  });
});

test('las claims del borrador no convencen al revisor si la base cambió', async () => {
  const { ctx, pid, ids, studyId } = await setup();
  const good = await compose(ctx, pid, 1);
  ctx.db.prepare("UPDATE probes SET answer='Harbor Implant Center is an option.' WHERE study_id=? AND id%2=0").run(studyId);
  assert.equal((await reviewMessage(ctx, good)).ok, false);
  const b = await setup();
  const d = await compose(b.ctx, b.pid, 1);
  update(b.ctx.db, 'businesses', b.ids[1], { reviews: 5000 });
  assert.equal((await reviewMessage(b.ctx, d)).ok, false);
  const c = await setup();
  const e = await compose(c.ctx, c.pid, 1);
  insert(c.ctx.db, 'suppressions', { value: `business:${ids[1]}`, reason: 'removal', created_at: 'x' });
  assert.equal((await reviewMessage(c.ctx, e)).ok, false);
});

test('nombres hostiles venidos de Google no llegan a un mensaje', async () => {
  for (const name of ['Harbor <script>x</script>', 'Harbor www.evil.example', 'Harbor\u202eImplant', 'Harbor $1 Implants!!']) {
    const { ctx, pid, ids } = await setup();
    update(ctx.db, 'businesses', ids[0], { name });
    await assert.rejects(compose(ctx, pid, 1), undefined, name);
  }
});

test('la muestra enlazada tiene que ser de ese negocio y ese estudio', async () => {
  const { ctx, pid, ids, studyId } = await setup();
  const good = await compose(ctx, pid, 2);
  assert.equal((await reviewMessage(ctx, good)).ok, true);
  const other = insert(ctx.db, 'reports', { token: 'ajeno', kind: 'sample', business_id: ids[1], study_id: studyId, data_json: '{}', created_at: 'x' });
  assert.equal((await reviewMessage(ctx, withText(good, good.text.replace('/r/tok', '/r/ajeno')))).ok, false);
  update(ctx.db, 'prospects', pid, { report_id: other });
  assert.equal((await reviewMessage(ctx, good)).ok, false);
});
