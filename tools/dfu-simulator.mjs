// Offline only. The simulated receiver owns two RAM buffers and has no device API.
import assert from 'node:assert/strict';
import { crc32 as receiverCRC } from 'node:zlib';
import { crc32, install } from '../www/src/firmware/dfu.js';
import { classifyTransfer } from '../www/src/firmware/recovery.js';

const names = ['init', 'image'];
const loss = Symbol('simulated link loss');

// Start with Studio's fresh install. Drop the link after accepting a prefix,
// then emulate a new client reading the retained objects. No radio adapter
// can be passed in. A partial packet models an arbitrary retained byte count.
export async function simulate(files, cuts, { max = 0x10000000, fault } = {}) {
  const pending = cuts.slice();
  const slots = names.map((name) => ({
    bytes: new Uint8Array(files[name].length),
    offset: 0,
    end: 0,
    executed: 0,
  }));
  const attempt = Object.fromEntries(names.map((name) => [name, { length: files[name].length, executed: 0 }]));
  function record(phase, name, fields) {
    Object.assign(attempt[name], fields);
    attempt.component = name;
    attempt.phase = phase;
  }
  let selected,
    connected = true,
    packets = 0,
    commits = 0;
  const history = [];
  const state = (s) => [max, s.offset, receiverCRC(s.bytes.subarray(0, s.offset))];
  const link = {
    async command(op, type, ...args) {
      assert.ok(connected);
      if (op === 2) return;
      if (op === 6) {
        selected = slots[type - 1];
        return state(selected);
      }
      if (op === 1) {
        assert.equal(selected, slots[type - 1]);
        if (type === 2) assert.equal(slots[0].executed, slots[0].bytes.length);
        assert.equal(selected.offset, selected.executed);
        assert.equal(selected.end, selected.executed);
        const size = Buffer.from(args).readUInt32LE();
        assert.equal(size, Math.min(max, selected.bytes.length - selected.offset));
        selected.end += size;
        return;
      }
      if (op === 3) return state(selected).slice(1);
      assert.equal(op, 4);
      assert.equal(selected.offset, selected.end);
      assert.ok(selected.end > selected.executed);
      selected.executed = selected.end;
      commits++;
      if (fault === 'lost-execute' && selected === slots[1]) {
        connected = false;
        throw loss;
      }
    },
    async send(packet) {
      assert.ok(connected && packet.length > 0 && packet.length <= 20);
      assert.ok(selected.offset + packet.length <= selected.end);
      let count = packet.length;
      const cut = pending[0];
      if (cut && names[slots.indexOf(selected)] === cut[0]) {
        assert.ok(cut[1] > selected.offset && cut[1] <= selected.bytes.length);
        count = Math.min(count, cut[1] - selected.offset);
      }
      selected.bytes.set(packet.subarray(0, count), selected.offset);
      selected.offset += count;
      packets++;
      if (cut && names[slots.indexOf(selected)] === cut[0] && selected.offset === cut[1]) {
        pending.shift();
        connected = false;
        throw loss;
      }
    },
  };
  async function continueInMemory() {
    const states = [await link.command(6, 1), await link.command(6, 2)];
    if (fault === 'bad-crc') states[1][2] ^= 1;
    if (fault === 'missing-init') states[0] = [max, 0, 0];
    if (fault === 'wrong-range') attempt.image.end--;
    if (fault === 'overrun') states[1][1] = files.image.length + 1;
    for (const [i, [, offset, crc]] of states.entries()) {
      const bytes = files[names[i]];
      if (offset > bytes.length) return 'overrun';
      if (crc32(bytes.subarray(0, offset)) !== crc) return 'crc-mismatch';
    }
    const kind = classifyTransfer(attempt, states);
    if (!['partial-init', 'partial-image'].includes(kind)) return kind;
    const first = kind === 'partial-init' ? 0 : 1;
    if (
      attempt.phase !== 'sending' ||
      attempt.component !== names[first] ||
      (first === 1 && attempt.init.executed !== files.init.length)
    )
      return 'unconfirmed';
    for (let i = first; i < 2; i++) {
      const name = names[i],
        bytes = files[name];
      const fresh = await link.command(6, i + 1);
      if (fault === 'stale') fresh[1]++;
      if (!fresh.every((x, j) => x === states[i][j])) return 'changed';
      let [, pos, crc] = fresh;
      while (pos < bytes.length) {
        const start = Math.floor(pos / max) * max;
        const end = Math.min(start + max, bytes.length);
        if (pos === start) {
          const size = end - start;
          await link.command(1, i + 1, size & 255, (size >>> 8) & 255, (size >>> 16) & 255, size >>> 24);
        }
        record('sending', name, { start, end });
        const from = pos;
        while (pos < end) {
          const next = Math.min(pos + 20, end);
          await link.send(bytes.subarray(pos, next));
          pos = next;
        }
        crc = crc32(bytes.subarray(from, end), crc);
        const [received, actual] = await link.command(3);
        if (received !== end || actual !== crc || fault === 'bad-final-crc') return 'verification-failed';
        record('execute pending', name, { verified: end });
        await link.command(4);
        record('execute acknowledged', name, { executed: end });
      }
    }
    return 'continued';
  }
  let result;
  try {
    await install(
      link,
      files.init,
      files.image,
      () => {},
      async () => {},
      record,
    );
    result = 'uninterrupted';
  } catch (e) {
    if (e !== loss) throw e;
  }
  while (!result) {
    assert.ok(!connected);
    history.push({ offsets: slots.map((s) => s.offset), packets, commits });
    connected = true;
    try {
      result = await continueInMemory();
    } catch (e) {
      if (e !== loss) throw e;
    }
  }
  if (['continued', 'uninterrupted'].includes(result)) {
    assert.equal(pending.length, 0);
    for (const [i, s] of slots.entries()) {
      assert.equal(s.executed, s.bytes.length);
      assert.deepEqual(s.bytes, new Uint8Array(files[names[i]]));
    }
  }
  return { result, history, commits, packets };
}

// Model only the R30 session fields identified in boot-layout.md. The command
// acceptance flag is an assumption supplied by the experiment. No init replay,
// flash operations, or physical bootloader behavior are implemented here.
export function r30Disconnect(
  image,
  received,
  { ramRetained = true, earlyQuery = false, initAccepted = false } = {},
) {
  assert.ok(Number.isInteger(received) && received >= 0 && received <= image.length);
  const flushed = received === image.length ? received : received - (received % 128);
  let offset = ramRetained ? flushed : 0;
  const crc = receiverCRC(image.subarray(0, offset));
  let valid = false;
  function query() {
    if (!valid) offset = 0;
    return { offset, crc };
  }
  if (earlyQuery) query();
  valid = initAccepted;
  const observed = query();
  const status = observed.offset === 0 ? 'no-position' : observed.offset === image.length ? 'complete' : 'partial';
  return { received, flushed, observed, status };
}
