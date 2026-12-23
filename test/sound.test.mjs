import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createStore, SLOT } from '../www/src/sound/store.js';
import { convert, mixChannels } from '../www/src/sound/convert.js';
const wasm = readFileSync(new URL('../www/src/sound/tone.wasm', import.meta.url));
const first = [
    [880, 150],
    [0, 40],
    [440, 200],
  ],
  second = [[987, 270]];
test('restart after each byte of a replacement including the commit marker', async () => {
  const s = await createStore(wasm);
  s.save(second);
  s.save(first);
  const old = s.snapshot();
  for (let cut = 0; cut <= SLOT; cut++) {
    const current = await createStore(wasm, old);
    current.save(second, cut);
    const reboot = await createStore(wasm, current.snapshot());
    assert.deepEqual(reboot.read(), cut < SLOT ? first : second);
  }
});
test('each single bit error in newest slot selects previous score', async () => {
  const s = await createStore(wasm);
  s.save(first);
  s.save(second);
  const snapshot = s.snapshot();
  for (let i = SLOT; i < SLOT * 2; i++)
    for (let mask = 1; mask <= 128; mask *= 2) {
      snapshot[i] ^= mask;
      assert.deepEqual((await createStore(wasm, snapshot)).read(), first);
      snapshot[i] ^= mask;
    }
});
test('invalid events do not replace active score', async () => {
  const s = await createStore(wasm);
  s.save(first);
  for (const invalid of [
    [],
    [[0, 100]],
    [[199, 150]],
    [[4001, 100]],
    [[880, 9]],
    [[880, 1001]],
    Array(18).fill([880, 900]),
    Array(129).fill([440, 10]),
  ]) {
    assert.throws(() => s.save(invalid));
    assert.deepEqual(s.read(), first);
  }
});
test('converts a pure A into a bounded score', async () => {
  const samples = Float32Array.from({ length: 270000 }, (_, i) => Math.sin((i * 2 * Math.PI * 440) / 16000));
  const notes = convert(samples, 16000);
  assert.ok(notes.every(([hz]) => hz === 440));
  assert.equal(
    notes.reduce((n, [, ms]) => n + ms, 0),
    16000,
  );
  assert.deepEqual((await createStore(wasm)).save(notes), notes);
});
test('mixes stereo before transcription and coarsens dense 16 second clips to fit storage', async () => {
  const channels = [Float32Array.of(1, 0.5), Float32Array.of(0, -0.5)];
  const mixed = mixChannels({
    length: 2,
    sampleRate: 16000,
    numberOfChannels: 2,
    getChannelData: (i) => channels[i],
  });
  assert.deepEqual([...mixed], [0.5, 0]);
  const samples = Float32Array.from({ length: 256000 }, (_, i) =>
    Math.sin((2 * Math.PI * (Math.floor(i / 512) % 2 ? 440 : 880) * i) / 16000),
  );
  const notes = convert(samples, 16000);
  assert.ok(notes.length <= 128);
  assert.equal(
    notes.reduce((n, [, ms]) => n + ms, 0),
    16000,
  );
  assert.deepEqual((await createStore(wasm)).save(notes), notes);
});
