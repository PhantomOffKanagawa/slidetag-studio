import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createPrototype } from '../www/src/sound/prototype.js';
import { SOUND_SERVICE, SOUND_CHARACTERISTIC, uploadSound, validateSound } from '../www/src/sound/ble.js';

const score = [[440, 100]];

function mock() {
  const device = new EventTarget();
  const writes = [];
  const data = [];
  let reply = [83, 84, 82, 49]; // STR1
  const channel = {
    uuid: SOUND_CHARACTERISTIC,
    properties: { read: true, write: true },
    async writeValueWithResponse(frame) {
      assert.equal(reply, null, 'read required before another write');
      assert.ok(frame.length <= 20);
      const [seq, op, lo, hi, ...payload] = frame;
      const offset = lo | (hi << 8);
      writes.push([...frame]);
      reply = [seq, op, 0];
      if (op === 2) {
        assert.equal(offset, data.length);
        data.push(...payload);
      }
      if (op === 3) reply.push(...data.slice(offset, offset + payload[0]));
    },
    async readValue() {
      const bytes = Uint8Array.of(0xff, ...mockDevice.transform(reply, writes.length), 0xff);
      reply = null;
      return new DataView(bytes.buffer, 1, bytes.length - 2);
    },
  };
  const service = {
    uuid: SOUND_SERVICE,
    async getCharacteristic(id) {
      assert.equal(id, '2c0b97f1-a163-47f7-9ede-50189dc37d63');
      return channel;
    },
  };
  device.gatt = {
    connected: false,
    async connect() {
      this.connected = true;
      return this;
    },
    async getPrimaryService(id) {
      assert.equal(id, SOUND_SERVICE);
      return service;
    },
    disconnect() {
      if (!this.connected) return;
      this.connected = false;
      device.dispatchEvent(new Event('gattserverdisconnected'));
    },
  };
  const mockDevice = {
    device,
    writes,
    channel,
    service,
    data,
    transform: (bytes) => bytes,
    async requestDevice(options) {
      assert.deepEqual(options, { filters: [{ services: ['2c0b97f0-a163-47f7-9ede-50189dc37d63'] }] });
      return device;
    },
  };
  return mockDevice;
}

test('owner sound client uses a custom service and checks a read after each reliable write', async () => {
  const bt = mock();
  const notes = [[440, 100]];
  const done = uploadSound(notes, bt);
  notes[0][0] = 220; // source changed while chooser was open
  await done;
  assert.deepEqual(bt.writes, [
    [1, 1, 4, 0, 0xfd, 0x7d, 0xd1, 0xf9],
    [2, 2, 0, 0, 0xb8, 1, 100, 0],
    [3, 3, 0, 0, 4],
    [4, 4],
  ]);
  assert.equal(bt.device.gatt.connected, false);
});

test('maximum score crosses the 8-bit offset boundary in 66 requests', async () => {
  const bt = mock();
  await uploadSound(
    Array.from({ length: 128 }, (_, i) => [i % 4 ? 0 : 200 + i, 125]),
    bt,
  );
  assert.equal(bt.writes.length, 66);
  assert.deepEqual(bt.writes[0].slice(0, 4), [1, 1, 0, 2]);
  assert.deepEqual(bt.writes[64], [65, 3, 240, 1, 16]);
  assert.deepEqual(bt.writes[65], [66, 4]);
  assert.equal(bt.data.length, 512);
});

test('invalid scores never open the chooser', async () => {
  let calls = 0;
  const bad = [
    null,
    [],
    [[1]],
    [[0, 20]],
    [
      [0, 10],
      [200, 10],
    ],
    Array(33).fill([200, 40]),
    [[199, 10]],
    [[4001, 10]],
    [[440, 9]],
    [[200, 1001]],
    [[200.5, 10]],
    [[200, NaN]],
    [[440, 10, 0]],
    Array(129).fill([440, 10]),
    Array(17).fill([440, 1000]),
  ];
  for (const notes of bad) {
    assert.throws(() => validateSound(notes));
    await assert.rejects(
      uploadSound(notes, {
        requestDevice() {
          calls++;
        },
      }),
    );
  }
  assert.equal(calls, 0);
  validateSound([
    [200, 10],
    [0, 1000],
    [4000, 10],
  ]);
});

test('fail closed before writes on wrong service, wrong channel, missing permissions, bad greeting', async () => {
  for (const change of [
    (bt) => {
      bt.service.uuid = 'other';
    },
    (bt) => {
      bt.channel.uuid = 'other';
    },
    (bt) => {
      bt.channel.properties.write = false;
    },
    (bt) => {
      bt.channel.properties.read = false;
    },
    (bt) => {
      bt.transform = () => [83, 84, 82, 49, 0];
    },
    (bt) => {
      bt.transform = () => [83, 84, 82, 50];
    },
    (bt) => {
      bt.channel.readValue = async () => {
        throw Error('Not authorized');
      };
    },
  ]) {
    const bt = mock();
    change(bt);
    await assert.rejects(uploadSound(score, bt));
    assert.deepEqual(bt.writes, []);
    assert.equal(bt.device.gatt.connected, false);
  }
});

test('reject stale, truncated, oversized, wrong-op, nonzero-status and mismatched replies without commit', async () => {
  for (const bad of [[2, 3, 0], [3], [3, 3, 0, 1, 2, 3, 4, 5], [3, 2, 0], [3, 3, 1], [3, 3, 0, 1, 2, 3, 4]]) {
    const bt = mock();
    bt.transform = (bytes, n) => (n === 3 ? bad : bytes);
    await assert.rejects(uploadSound(score, bt));
    assert.deepEqual(
      bt.writes.map((frame) => frame[1]),
      [1, 2, 3],
    );
    assert.equal(bt.device.gatt.connected, false);
  }
});

test('reject overlapping requests and unblock immediately on disconnect during a pending read', async () => {
  const bt = mock();
  let onRead;
  const started = new Promise((resolve) => {
    onRead = resolve;
  });
  bt.channel.readValue = () => {
    onRead();
    return new Promise(() => {});
  };
  const transfer = uploadSound(score, bt);
  await started;
  await assert.rejects(uploadSound(score, mock()), /already in progress/);
  bt.device.gatt.disconnect();
  await assert.rejects(transfer, /disconnected/);
  assert.deepEqual(bt.writes, []);
  await uploadSound(score, mock());
});

test('commit uncertainty is reported without resending the request', async () => {
  const bt = mock();
  bt.transform = (bytes, n) => (n === 4 ? [] : bytes);
  await assert.rejects(uploadSound(score, bt), /may already be saved/);
  assert.equal(bt.writes.length, 4);
  assert.equal(bt.device.gatt.connected, false);
});

test('Web Bluetooth client and compiled STR1 service preserve the last authorized score across a reboot', async () => {
  const binary = await readFile(new URL('../www/src/sound/prototype.wasm', import.meta.url));
  const {
    instance: { exports: fw },
  } = await WebAssembly.instantiate(binary);
  const ram = new Uint8Array(fw.memory.buffer);
  let owner = 1,
    encrypted = 1,
    id = 0,
    op,
    revokeOnRead = false;
  fw.boot();

  // The adapter supplies link state. Only score protocol bytes go through GATT.
  function board() {
    id++;
    const bt = mock();
    bt.device.addEventListener('gattserverdisconnected', () => fw.sound_disconnect(id));
    bt.channel.readValue = async () => {
      if (revokeOnRead && op === 3) owner = 0;
      const length = fw.sound_read(id, encrypted, owner);
      if (!length) throw Error('Read refused');
      return new DataView(ram.buffer, fw.sound_response_ptr(), length);
    };
    bt.channel.writeValueWithResponse = async (frame) => {
      op = frame[1];
      bt.writes.push([...frame]);
      ram.set(frame, fw.sound_request_ptr());
      if (fw.sound_write(id, encrypted, owner, frame.length)) throw Error('Write refused');
    };
    return bt;
  }
  async function rebootAndRead() {
    const slots = ram.slice(fw.slots_ptr(), fw.slots_ptr() + 1088);
    return (await createPrototype(binary, slots)).read();
  }

  const first = [
    [880, 120],
    [0, 50],
    [0, 100],
    [330, 100],
    [550, 50],
  ];
  await uploadSound(first, board());
  assert.deepEqual(await rebootAndRead(), first);
  encrypted = 0;
  const insecure = board();
  await assert.rejects(uploadSound(score, insecure), /Read refused/);
  assert.equal(insecure.writes.length, 0);
  encrypted = 1;
  revokeOnRead = true;
  const revoked = board();
  await assert.rejects(uploadSound(score, revoked), /Read refused/);
  assert.deepEqual(
    revoked.writes.map((frame) => frame[1]),
    [1, 2, 3],
  );
  assert.deepEqual(await rebootAndRead(), first);

  owner = 1;
  revokeOnRead = false;
  const maximal = Array.from({ length: 128 }, (_, i) => [i % 4 ? 0 : 4000 - i, 125]);
  await uploadSound(maximal, board());
  assert.deepEqual(await rebootAndRead(), maximal);
});
