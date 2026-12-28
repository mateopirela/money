import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.mjs';
import { switches } from '../../src/shop/settings.mjs';

test('en producción, sin el revisor de Claude no se vende ni se regala nada', () => {
  const was = process.env.NODE_ENV; process.env.NODE_ENV = 'production'; process.env.ANTHROPIC_API_KEY = '';
  try {
    assert.equal(switches().payments.on, false); assert.equal(switches().samples.on, false); assert.match(switches().payments.reason, /ANTHROPIC_API_KEY/);
    process.env.ANTHROPIC_API_KEY = 'k'; assert.equal(switches().payments.on, true); assert.equal(switches().samples.on, true);
    process.env.ANTHROPIC_API_KEY = ''; process.env.ALLOW_WITHOUT_JUDGE = 'true'; assert.equal(switches().payments.on, true);
  } finally { process.env.NODE_ENV = was; delete process.env.ANTHROPIC_API_KEY; delete process.env.ALLOW_WITHOUT_JUDGE; }
});
