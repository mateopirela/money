import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCtx, seedBusinesses, seedStudy } from './helpers.mjs';
import { all, get } from '../src/db.mjs';
import { createStudy, runStudy, studyCoverage } from '../src/measure/study.mjs';
import { analyzeStudy, wilson } from '../src/measure/analyze.mjs';

const GPT = 'treg.ai-search.chatgpt.scrape', GEM = 'treg.ai-search.gemini.scrape';
const good = () => ({ output: { answer: 'plain text answer here', markdown: '**Palmetto Periodontics & Implant Dentistry** is good.', sources: [{ url: 'https://a.example', label: 'A' }] } });
const err = (o) => Object.assign(new Error('x'), o);
const make = (ctx, x = {}) => createStudy(ctx, { kind: 'report', vertical: 'dental implants', city: 'Tampa', state: 'FL', customer: 'cust_1', reps: 2, ...x });

test('estudio completo: una llamada por motor, pregunta y repetición, con claves distintas', async () => {
  const { ctx, calls } = makeCtx({ treg: { [GPT]: good, [GEM]: good } });
  const id = make(ctx);
  assert.deepEqual(await runStudy(ctx, id).then((r) => [r.status, r.done, r.failed]), ['complete', 40, 0]);
  assert.equal(new Set(calls.map((c) => c.opts.idempotencyKey)).size, 40);
  assert.ok(calls.every((c) => c.opts.fresh && c.opts.maxCostUsd === 0.006 && c.opts.feature === 'probe' && c.opts.body.country === 'US'));
  await runStudy(ctx, id);
  assert.equal(calls.length, 40);
});

test('un fallo definitivo cambia la clave; un resultado desconocido la conserva', async () => {
  let mode = 'bad';
  const flaky = (o) => { if (o.body.q.startsWith('Who') && mode !== 'ok') throw mode === 'bad' ? err({ status: 502, code: 'http_502' }) : err({ code: 'network' }); return good(); };
  const { ctx, calls } = makeCtx({ treg: { [GPT]: flaky } });
  const id = make(ctx, { engines: ['chatgpt'], reps: 1 });
  const keys = () => calls.filter((c) => c.opts.body.q.startsWith('Who')).map((c) => c.opts.idempotencyKey);
  const r = await runStudy(ctx, id);
  assert.deepEqual([r.status, r.done, r.failed], ['partial', 9, 1]);
  assert.equal(new Set(keys()).size, 2);
  mode = 'unknown';
  await runStudy(ctx, id); await runStudy(ctx, id);
  assert.equal(new Set(keys()).size, 3);
  assert.equal(calls.length, 13);
  mode = 'ok';
  assert.equal((await runStudy(ctx, id)).status, 'complete');
  assert.equal(new Set(keys()).size, 3);
});

test('dos ejecuciones a la vez no duplican llamadas', async () => {
  const { ctx, calls } = makeCtx({ treg: { [GPT]: good } });
  const id = make(ctx, { engines: ['chatgpt'], reps: 1 });
  await Promise.all([runStudy(ctx, id), runStudy(ctx, id)]);
  assert.equal(calls.length, 10);
});

test('sin presupuesto se detiene, no apunta fallos y se puede seguir', async () => {
  let left = 12;
  const { ctx, calls } = makeCtx({ treg: { [GPT]: () => { if (left-- <= 0) throw err({ code: 'customer_budget' }); return good(); } } });
  const id = make(ctx, { engines: ['chatgpt'] });
  const r = await runStudy(ctx, id);
  assert.deepEqual([r.status, r.stopped, r.done, r.failed, r.reportable], ['partial', 'budget', 12, 0, false]);
  assert.ok(calls.length <= 18);
  left = 100;
  assert.equal((await runStudy(ctx, id)).status, 'complete');
});

test('un motor caído: se corta pronto y no hay informe', async () => {
  const { ctx, calls } = makeCtx({ treg: { [GPT]: good, [GEM]: () => ({ output: { answer: '' } }) } });
  const id = make(ctx, { reps: 5 });
  const r = await runStudy(ctx, id);
  assert.equal(r.reportable, false);
  assert.ok(calls.filter((c) => c.id === GEM).length < 30);
  assert.equal(studyCoverage(ctx, id).byEngine[0].ok, 50);
});

test('Wilson coincide con valores conocidos', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 0.0005, `${a} ${b}`);
  near(wilson(5, 10).low, 0.2366); near(wilson(5, 10).high, 0.7634);
  near(wilson(0, 20).high, 0.1611); assert.equal(wilson(0, 20).low, 0); assert.equal(wilson(20, 20).high, 1);
});

test('analyzeStudy: los fallos no entran en el denominador', () => {
  const { ctx } = makeCtx();
  const { studyId, ids } = seedStudy(ctx);
  ctx.db.prepare("UPDATE probes SET status='failed', answer=NULL WHERE id IN (2,3)").run();
  const a = analyzeStudy(ctx, studyId);
  assert.equal(a.answers, 18);
  const [first] = a.businesses;
  assert.equal(first.business.id, ids[1]);
  assert.deepEqual([first.mentioned, first.total], [18, 18]);
  const harbor = a.businesses.find((b) => b.business.id === ids[0]);
  assert.equal(harbor.mentioned, 2);
  assert.equal(harbor.byEngine.length, 2); assert.equal(harbor.byQuestion.length, 2);
  assert.ok(harbor.low < harbor.rate && harbor.rate < harbor.high);
});
