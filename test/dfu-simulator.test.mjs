import assert from 'node:assert/strict';
import test from 'node:test';
import { simulate, r30Disconnect } from '../tools/dfu-simulator.mjs';
const files = {
  init: Uint8Array.from({ length: 24 }, (_, i) => i),
  image: Uint8Array.from({ length: 97 }, (_, i) => i * 37),
};
test('simulated matching-prefix continuation at every nonempty retained offset', async () => {
  for (const max of [40, 0x10000000]) {
    for (const [name, bytes] of Object.entries(files)) {
      for (let offset = 1; offset <= bytes.length; offset++) {
        const { result, commits } = await simulate(files, [[name, offset]], { max });
        const expected =
          offset === bytes.length
            ? name === 'init'
              ? 'command-only'
              : 'complete'
            : offset % max === 0
              ? 'boundary'
              : 'continued';
        assert.equal(result, expected);
        if (result === 'continued') assert.equal(commits, 1 + Math.ceil(97 / max));
      }
    }
  }
});
test('multiple partial links preserve the exact bytes across objects', async () => {
  const cuts = [
    ['init', 1],
    ['init', 20],
    ['image', 1],
    ['image', 39],
    ['image', 41],
    ['image', 96],
  ];
  const run = await simulate(files, cuts, { max: 40 });
  assert.equal(run.result, 'continued');
  assert.equal(run.history.length, cuts.length);
  assert.equal(run.commits, 4);
});
test('ambiguous state causes no additional packets or execute retries', async () => {
  for (const [fault, expected] of Object.entries({
    'bad-crc': 'crc-mismatch',
    stale: 'changed',
    'missing-init': 'conflict',
    'wrong-range': 'range',
    overrun: 'overrun',
    'lost-execute': 'pending',
  })) {
    const { result, history, commits, packets } = await simulate(
      files,
      fault === 'lost-execute' ? [] : [['image', 20]],
      { fault },
    );
    assert.equal(result, expected);
    assert.equal(packets, history[0].packets);
    assert.equal(commits, history[0].commits);
  }
  const run = await simulate(files, [['image', 20]], { fault: 'bad-final-crc' });
  assert.equal(run.result, 'verification-failed');
  assert.equal(run.commits, 1);
});

test('R30 counter model loses the offset on a premature query, even after later acceptance', () => {
  const image = Uint8Array.from({ length: 513 }, (_, i) => i * 29);
  for (let i = 0; i <= image.length; i++) {
    const normal = r30Disconnect(image, i, { initAccepted: true });
    assert.equal(normal.observed.offset, i === image.length ? i : Math.floor(i / 128) * 128);
    const early = r30Disconnect(image, i, { earlyQuery: true, initAccepted: true });
    assert.equal(early.observed.offset, 0);
    assert.equal(early.observed.crc, normal.observed.crc);
    assert.equal(r30Disconnect(image, i).status, 'no-position');
    assert.deepEqual(r30Disconnect(image, i, { ramRetained: false, initAccepted: true }).observed, {
      offset: 0,
      crc: 0,
    });
  }
});
