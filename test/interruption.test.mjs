import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, install } from '../www/src/firmware/dfu.js';

// Inject link loss before dispatch and after acceptance but before the host sees the result.
async function run(cut = -1, after = false, partial = false) {
  const log = [],
    accepted = [],
    evidence = [];
  const init = new Uint8Array(24).fill(66),
    image = new Uint8Array(97).fill(88);
  let offset = 0,
    component;
  function io(name, fn) {
    const index = log.push(name) - 1;
    if (index === cut && !after) throw Error('lost');
    const reply = fn();
    accepted.push(name);
    if (index === cut) throw Error('lost');
    return reply;
  }
  const link = {
    async command(op, type) {
      return io('cmd ' + op, () => {
        if (op === 6) {
          component = type === 1 ? init : image;
          offset = 0;
          return [40, partial && type === 2 ? 7 : 0, 0];
        }
        if (op === 3) return [offset, crc32(component.slice(0, offset))];
      });
    },
    async send(bytes) {
      return io('packet', () => {
        offset += bytes.length;
      });
    },
  };
  const work = install(
    link,
    init,
    image,
    () => {},
    async () => {},
    (phase, component, stats) => evidence.push({ phase, component, ...stats }),
  );
  if (cut >= 0 || partial) await assert.rejects(work, partial ? /existing transfer/ : /lost/);
  else await work;
  return { log, accepted, evidence };
}
test('no extra I/O or retry after loss on either side of every command and packet', async () => {
  const { log } = await run();
  for (let cut = 0; cut < log.length; cut++) {
    for (const after of [true, false]) {
      const result = await run(cut, after);
      assert.deepEqual(result.log, log.slice(0, cut + 1));
      assert.deepEqual(result.accepted, log.slice(0, cut + Number(after)));
      if (cut === log.length - 1)
        assert.deepEqual(result.evidence.at(-1), { phase: 'execute pending', component: 'image', verified: 97 });
    }
  }
});
test('partial data blocks command creation even if init counters are empty', async () => {
  assert.deepEqual((await run(-1, false, true)).log, ['cmd 6', 'cmd 6']);
});
