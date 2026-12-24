import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyTransfer } from '../www/src/firmware/recovery.js';

const attempt = { init: { length: 24, executed: 0 }, image: { length: 97, executed: 0 } };
const classify = (command, data, a = attempt) =>
  classifyTransfer(a, [
    [40, command],
    [40, data],
  ]);
test('separates matching incomplete prefixes from boundaries and uncertain execution', () => {
  assert.equal(classify(0, 0), 'empty');
  for (let i = 1; i < 24; i++) assert.equal(classify(i, 0), 'partial-init');
  assert.equal(classify(24, 0), 'command-only');
  assert.equal(classify(24, 97), 'complete');
  for (let i = 1; i < 97; i++) {
    assert.equal(classify(24, i), i % 40 ? 'partial-image' : 'boundary');
    assert.equal(classify(23, i), 'conflict');
  }
  assert.equal(classify(24, 97, { ...attempt, phase: 'execute pending' }), 'pending');
  assert.equal(classify(24, 19, { ...attempt, image: { ...attempt.image, executed: 40 } }), 'regressed');
  const current = { ...attempt, image: { ...attempt.image, start: 40, end: 80 } };
  assert.equal(classify(24, 41, current), 'partial-image');
  assert.equal(classify(24, 81, current), 'range');
  assert.equal(classify(24, 39, current), 'range');
});
