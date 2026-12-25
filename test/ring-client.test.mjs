// Functional interop against synthetic Web Bluetooth objects. No private input.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { encodeScore, connectSong, serviceId, writeId, notifyId, transfer } from '../www/src/ring/client.js';

import { curve, schedule, pinScalar } from '../www/src/ring/pin.js';
import { readFileSync } from 'node:fs';
await curve(readFileSync(new URL('../www/src/ring/p256.wasm', import.meta.url)));
const key = '0042',
  salt = crypto.getRandomValues(new Uint8Array(16)),
  w = await pinScalar(key, salt);
let bytes;
const score = JSON.parse(readFileSync(new URL('./fixtures/ring-input.json', import.meta.url), 'utf8'));
const signature = (op, nonce, body = Buffer.alloc(0)) =>
  createHmac('sha256', bytes)
    .update('SlideTag/R30/song/v2')
    .update(Buffer.of(op))
    .update(nonce)
    .update(Buffer.of(body.length & 255, body.length >> 8))
    .update(body)
    .digest()
    .subarray(0, 16);

class Tag extends EventTarget {
  id = 'simulated';
  name = 'MS01 Offline';
  commands = [];
  closes = 0;
  active = Buffer.alloc(0);
  proofCount = 0;
  simulate = () => null;
  rx = Object.assign(new EventTarget(), {
    properties: { notify: true },
    startNotifications: async () => this.rx,
  });
  tx = {
    properties: { writeWithoutResponse: true },
    writeValueWithoutResponse: async (p) => {
      const [s, r, op, ...a] = p;
      assert.equal(s, 83);
      assert.equal(r, 82);
      assert.ok(p.length <= 20);
      this.commands.push(op);
      const fault = this.simulate(op);
      if (fault === 'throw') throw Error('Local write error');
      if (fault === 'disconnect') return this.gatt.disconnect();
      if (fault === 'timeout') return;
      if (fault === 'busy') return this.answer(op, [], 4);
      if (fault === 'noise') {
        this.answer(op + 1, [2, 3]);
        this.answer(op, Array(40).fill(0));
      }
      const body = Buffer.from(a);
      let data;
      if (op === 12) {
        this.pa = new Uint8Array(65);
        this.pa[0] = 4;
        data = salt.slice();
      } else if (op >= 13 && op <= 16) {
        this.pa.set(body, 1 + (op - 13) * 16);
        data = [];
      } else if (op >= 17 && op <= 83) data = [];
      else if (op >= 84 && op <= 87) {
        if (op === 84) {
          const ec = await curve();
          ec.masks(w, true);
          this.pb = ec.share(crypto.getRandomValues(new Uint8Array(32)));
          this.keys = await schedule(w, this.pa, this.pb, ec.derive(this.pa));
          ec.clear();
        }
        data = this.pb.slice((op - 84) * 16 + 1, (op - 84) * 16 + 17);
      } else if (op === 88) {
        this.first = body;
        data = [];
      } else if (op === 89) {
        if (!Buffer.concat([this.first, body]).equals(this.keys.ca)) return this.answer(op, [], 2);
        bytes = this.keys.ke;
        data = this.keys.cb.slice(0, 16);
      } else if (op === 90) data = this.keys.cb.slice(16);
      else if (op === 92) {
        assert.deepEqual(body, signature(92, Buffer.alloc(16)));
        this.summary = Buffer.from([1, 255, 1, 20, 2, 0, 0, 0]);
        data = this.summary.slice();
      } else if (op === 93) {
        assert.deepEqual(body, Buffer.of(this.summary[7]));
        this.summary[body[0] < 16 ? 5 : 6]++;
        if (++this.summary[7] === 32) this.summary[1] = 0;
        data = this.summary.slice();
      } else if (op === 94) {
        assert.equal(body.length, 0);
        data = signature(222, Buffer.alloc(16), this.summary);
      } else if (op === 1) {
        assert.deepEqual(body, signature(1, Buffer.alloc(16)));
        this.staged = Buffer.alloc(0);
        data = this.nonce = Buffer.alloc(16, ++this.proofCount);
      } else if (op === 5) {
        assert.equal(body[0] * 16, this.staged.length);
        this.staged = Buffer.concat([this.staged, body.subarray(1)]);
        data = body.subarray(0, 1);
      } else if (op === 6 || op === 7 || op === 96) {
        assert.deepEqual(body, signature(op, this.nonce, this.staged));
        if (op === 7 || op === 96) this.active = this.staged;
        data = signature(op + 128, this.nonce, this.staged);
      } else if (op === 8) {
        data = signature(0x88, body, createHash('sha256').update(this.active).digest().subarray(0, 16));
      } else assert.fail('Unexpected operation');
      if (fault === 'lost') return this.gatt.disconnect();
      if (fault === 'different') data[0] ^= 1;
      if (fault === 'short') data = data.subarray(1);
      if (fault === 'zero') data = Buffer.alloc(16);
      this.answer(op, data);
    },
  };
  gatt = {
    connected: false,
    connect: async () => {
      this.gatt.connected = true;
      return this.gatt;
    },
    getPrimaryService: async (id) => {
      assert.equal(id, serviceId);
      return {
        getCharacteristic: async (id) => {
          assert.ok([writeId, notifyId].includes(id));
          return id === writeId ? this.tx : this.rx;
        },
      };
    },
    disconnect: () => {
      assert.equal(this.gatt.connected, true);
      this.gatt.connected = false;
      this.closes++;
      this.dispatchEvent(new Event('gattserverdisconnected'));
    },
  };
  answer(op, body, code = 0) {
    const out = Uint8Array.from([250, 250, 83, 82, 128 + op, code, ...body, 250]);
    this.rx.value = new DataView(out.buffer, 2, out.length - 3);
    this.rx.dispatchEvent(new Event('characteristicvaluechanged'));
  }
}

test('Little endian notes, score bounds and PIN validation', async () => {
  for (const invalid of ['123', '12a4', '1234567891234', 'abcdabcd'])
    await assert.rejects(pinScalar(invalid, salt), /PIN/);
  assert.deepEqual([...encodeScore(score).slice(0, 4)], [11, 2, 120, 0]);
  const largest = [...Array(29).fill([4000, 100]), ...Array(99).fill([0, 10])];
  assert.equal(encodeScore({ ...score, events: largest }).length, 512);
  for (const events of [
    [],
    null,
    Array(1),
    [Array(2)],
    [[0, 20]],
    [[199, 10]],
    [[200, 9]],
    [[4001, 10]],
    [[200, 1001]],
    [[210, 22.5]],
    [[4000, NaN]],
    [[1]],
    ['440,100'],
    [...largest, [0, 10]],
    Array(30).fill([440, 10]),
    Array(17).fill([440, 1000]),
  ]) {
    assert.throws(() => encodeScore({ ...score, events }));
  }
  assert.throws(() => encodeScore({ ...score, format: 'wrong' }));
  await assert.rejects(
    transfer(() => assert.fail(), key, score, { action: 'other' }),
    /Unknown/,
  );
});

test('Send, compare, restore and verify on a single dedicated connection', async () => {
  const tag = new Tag();
  tag.simulate = () => 'noise';
  const s = await connectSong(tag);
  const updates = [];
  const check = async (action) => (await s.run(key, score, { action })).match;
  assert.equal(await check('check-preset'), true);
  assert.equal(await check('check'), false);
  const r = await s.run(key, score, { progress: (...args) => updates.push(args) });
  assert.deepEqual(updates, [
    [16, 28],
    [28, 28],
  ]);
  assert.deepEqual(r, { match: true, events: 6, bytes: 28 });
  assert.ok(await check('check'));
  assert.equal(await check('check-preset'), false);
  assert.ok(await check('restore'));
  assert.ok(await check('check-preset'));
  assert.equal(tag.commands.filter((op) => op === 7).length, 2);
  s.close();
  s.close();
  assert.equal(tag.closes, 1);
  await assert.rejects(s.run(key, score), /closed/);
});

test('A mismatched PIN stops before any note or session opens', async () => {
  const tag = new Tag();
  const other = '00112233';
  const s = await connectSong(tag);
  await assert.rejects(s.run(other, score), /pairing failed/i);
  assert.equal(tag.commands.at(-1), 89);
  assert.ok(tag.commands.every((x) => x >= 12));
  assert.equal(tag.closes, 1);
});

test('Refuse pre-existing, competing and unknown profiles', async () => {
  const tag = new Tag();
  const opening = connectSong(tag);
  await assert.rejects(connectSong(tag), /dedicated/);
  const s = await opening;
  const first = s.run(key, score);
  await assert.rejects(s.run(key, score), /busy/);
  await first;
  s.close();
  tag.rx.properties.notify = false;
  await assert.rejects(connectSong(tag), /Unexpected/);
  assert.equal(tag.closes, 2);
});

for (const [at, kind, reason] of [
  [12, 'timeout', /Missing/],
  [12, 'disconnect', /ended/],
  [12, 'throw', /write error/],
  [90, 'different', /pairing failed/i],
  [84, 'short', /incomplete/i],
  [1, 'busy', /wait/i],
  [1, 'zero', /challenge/],
  [5, 'different', /acknowledgement/],
  [6, 'different', /staged/],
  [6, 'short', /staged/],
  [7, 'different', /unconfirmed/],
  [7, 'lost', /unconfirmed/],
  [8, 'different', /unconfirmed/],
  [8, 'short', /unconfirmed/],
]) {
  test('Stop without retry on ' + kind + ' response at operation ' + at, async () => {
    const tag = new Tag();
    tag.simulate = (op) => (op === at ? kind : null);
    const s = await connectSong(tag, { timeout: at === 12 && kind === 'timeout' ? 20 : 1000 });
    await assert.rejects(s.run(key, score), reason);
    assert.equal(tag.closes, 1);
    assert.equal(tag.commands.filter((x) => x === 7).length, at >= 7 && at <= 8 ? 1 : 0);
    assert.equal(tag.active.length, at >= 7 && at <= 8 ? 28 : 0);
    if (at === 7 || at === 8) {
      tag.simulate = () => null;
      const confirm = await connectSong(tag);
      assert.deepEqual(await confirm.run(key, score, { action: 'check' }), { match: true });
      assert.equal(tag.commands.filter((op) => op === 7).length, 1);
      confirm.close();
    }
  });
}
test('RFC 9382 Appendix B P256', async () => {
  const vec = {
    w: '2ee57912099d31560b3a44b1184b9b4866e904c49d12ac5042c97dca461b1a5f',
    x: '43dd0fd7215bdcb482879fca3220c6a968e66d70b1356cac18bb26c84a78d729',
    pa: '04a56fa807caaa53a4d28dbb9853b9815c61a411118a6fe516a8798434751470f9010153ac33d0d5f2047ffdb1a3e42c9b4e6be662766e1eeb4116988ede5f912c',
    y: 'dcb60106f276b02606d8ef0a328c02e4b629f84f89786af5befb0bc75b6e66be',
    pb: '0406557e482bd03097ad0cbaa5df82115460d951e3451962f1eaf4367a420676d09857ccbc522686c83d1852abfa8ed6e4a1155cf8f1543ceca528afb591a1e0b7',
    k: '0412af7e89717850671913e6b469ace67bd90a4df8ce45c2af19010175e37eed69f75897996d539356e2fa6a406d528501f907e04d97515fbe83db277b715d3325',
    ke: '0e0672dc86f8e45565d338b0540abe69',
    ca: '58ad4aa88e0b60d5061eb6b5dd93e80d9c4f00d127c65b3b35b1b5281fee38f0',
    cb: 'd3e2e547f1ae04f2dbdbf0fc4b79f8ecff2dff314b5d32fe9fcef2fb26dc459b',
  };
  const ec = await curve();
  const f = (name) => Buffer.from(vec[name], 'hex');
  const eq = (value, name) => assert.deepEqual(Buffer.from(value), f(name));
  for (const server of [false, true]) {
    ec.masks(f('w'), server);
    eq(ec.share(f(server ? 'y' : 'x')), server ? 'pb' : 'pa');
    eq(ec.derive(f(server ? 'pa' : 'pb')), 'k');
  }
  const result = await schedule(
    f('w'),
    f('pa'),
    f('pb'),
    f('k'),
    Buffer.from('server'),
    Buffer.from('client'),
  );
  for (const key of ['ca', 'cb', 'ke']) eq(result[key], key);
});

test('Persistent commits require the distinct authenticated command', async () => {
  const tag = new Tag(),
    session = await connectSong(tag);
  try {
    for (const action of ['p2-save', 'p2-clear']) {
      const response = await session.run(key, score, { action });
      assert.ok(response.match);
      assert.equal(tag.active.length, action === 'p2-save' ? 28 : 0);
      assert.deepEqual(tag.commands.slice(-3), [6, 96, 8]);
    }
    assert.ok(!tag.commands.includes(7));
  } finally {
    session.close();
  }
});

test('Losing a persistent commit never repeats it or falls back to RAM', async () => {
  let closed = 0;
  const tag = new Tag(),
    session = await connectSong(tag, { onClose: () => closed++ });
  tag.simulate = (op) => (op === 96 ? 'lost' : null);
  await assert.rejects(session.run(key, score, { action: 'p2-save' }), /unconfirmed/);
  assert.equal(tag.commands.filter((op) => op === 96).length, 1);
  assert.ok(!tag.commands.includes(7));
  session.close();
  assert.equal(closed, 1);
  assert.equal(tag.closes, 1);
});
test('D1 accepts only authenticated storage summaries and never stages notes', async () => {
  for (const tamper of [false, true]) {
    const tag = new Tag(),
      s = await connectSong(tag);
    tag.simulate = (op) => (tamper && op === 94 ? 'different' : null);
    try {
      const result = s.run(key, null, { action: 'inspect-storage' });
      if (tamper) await assert.rejects(result, /not authenticated/);
      else assert.deepEqual(await result, { slot: 'B', capacityMiB: 1, blank: [16, 16] });
      assert.deepEqual(tag.commands.slice(79), [92, ...Array(32).fill(93), 94]);
      assert.ok(tag.commands.every((op) => op >= 12 && op !== 96));
    } finally {
      s.close();
    }
  }
});
