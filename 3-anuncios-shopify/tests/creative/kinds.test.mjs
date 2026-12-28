import { test } from 'node:test';
import assert from 'node:assert/strict';
import { otherProductIssues } from '../../src/creative/policy.mjs';
import { allowedQuestions, answersQuestion } from '../../src/creative/neutral.mjs';

const b = (title, description = '') => ({ store: { otherProducts: [] }, product: { title, description } });
test('una reseña de otro tipo de producto no se usa, aunque la app la mezcle', () => {
  assert.ok(otherProductIssues('My puppy has yet to chew through this toy yet.', b('Signature Crate')).length);
  assert.ok(otherProductIssues('Both washes make for a great start to the day!', b('Bold Fortune Beard Oil')).length);
  assert.ok(otherProductIssues('The kennels are easy to put together.', b('Bed')).length);
  assert.deepEqual(otherProductIssues('Our young pup absolutely loves this bed.', b('Bed')), []);
  assert.deepEqual(otherProductIssues('The bowl is easy to clean.', b('Feeder', 'Includes a steel bowl.')), []);
});
test('la pregunta del comensal exigente solo vale para algo que se come', () => {
  const o = { theme: 'taste', summary: 'Worried their pet will refuse it' };
  assert.deepEqual(allowedQuestions(o, { title: 'Signature Crate', description: 'Made of steel.' }), []);
  assert.ok(allowedQuestions(o, { title: 'Hip & Joint Soft Chews' }).length);
});
test('un envío lento no responde a la duda del envío', () => {
  assert.equal(answersQuestion('Took awhile to ship. But once it arrived, everything went smooth.', 'shipping', 'What about shipping?'), false);
  assert.equal(answersQuestion('Shipping was super quick.', 'shipping', 'What about shipping?'), true);
});
