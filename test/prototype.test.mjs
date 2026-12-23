import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPrototype, transfer } from '../www/src/sound/prototype.js';
const wasm = readFileSync(new URL('../www/src/sound/prototype.wasm', import.meta.url));
const old = [
  [440, 150],
  [0, 50],
  [660, 200],
];
const full = Array.from({ length: 128 }, (_, i) => [500 + i, 125]);
test('emulated firmware persists, checks playback and discards interrupted scores', async () => {
  const device = await createPrototype(wasm);
  assert.deepEqual(device.read(), []);
  assert.deepEqual(device.save(old), old);
  assert.deepEqual(device.save(full, true), old);
  assert.throws(() => device.save([[100, 100]]));
  assert.deepEqual(device.read(), old);
  assert.deepEqual(device.save(full), full);
  assert.deepEqual((await createPrototype(wasm, device.snapshot())).read(), full);
});
test('all 32 sound readback chunks have to match before commit', () => {
  for (let corrupt = 0; corrupt < 32; corrupt++) {
    const bytes = [];
    const ops = [];
    assert.throws(
      () =>
        transfer(full, (op, lo, hi, ...data) => {
          ops.push(op);
          if (op === 2) bytes.push(...data);
          if (op === 3) {
            const offset = lo + 256 * hi;
            const part = bytes.slice(offset, offset + data[0]);
            if (offset === corrupt * 16) part[0] ^= 1;
            return part;
          }
        }),
      /readback/,
    );
    assert.ok(!ops.includes(4));
  }
});
test('owner rings use the saved song and unclassified alerts stay fixed', async () => {
  const unit = await createPrototype(wasm);
  const fallback = unit.ring(1);
  assert.equal(fallback.filter(([hz]) => hz).length, 3);
  unit.save(old);
  for (const event of [1, 2]) assert.deepEqual(unit.ring(event), old);
  for (const event of [0, 3, 255]) assert.deepEqual(unit.ring(event), fallback);
});
