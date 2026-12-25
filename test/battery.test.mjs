import test from 'node:test';
import assert from 'node:assert/strict';
import {
  batteryCheck,
  batteryFilters,
  CHECK_LIFETIME,
  matchBattery,
  recentBattery,
} from '../www/src/firmware/battery.js';
import { readBattery, readVersion } from '../www/src/firmware/bluetooth.js';
import { SERVICE_UUID, parseAdvert } from '../www/src/protocol.js';
import { SlideTag } from '../www/src/tag.js';

const id = 'first';
const version = '1.0.30';
const company = 0x5258;
const fields = batteryFilters(version);
function matches(data, maker = company) {
  return fields.filter(
    ({ manufacturerData: [{ companyIdentifier, dataPrefix, mask }] }) =>
      companyIdentifier === maker &&
      data.length >= dataPrefix.length &&
      dataPrefix.every((value, i) => ((data[i] ^ value) & mask[i]) === 0),
  ).length;
}

test('every MS01 percentage is classified exactly once above the threshold across all supported formats', () => {
  for (const maker of [0x5258, 0x5458]) {
    for (const format of [0xfc, 0xfd, 0xfe, 4]) {
      for (let value = 0; value < 256; value++) {
        const record = Uint8Array.of(format, 0x21, 0x10, 30, 0, 166, value, 6, 1, 1, 255, 255);
        const passed = value >= 50 && value <= 100;
        assert.equal(matches(record, maker), Number(passed));
        const parsed = parseAdvert(Uint8Array.of(maker & 255, maker >> 8, ...record));
        const check = batteryCheck({ id, version: parsed.firmware, battery: parsed.battery }, version, id);
        assert.equal(check.passed, passed);
        assert.equal(check.percent, value <= 100 ? value : null);
        assert.equal(check.filtered, false);
      }
    }
  }
});

test('filters require correct company, format, version and a battery byte', () => {
  const data = Buffer.from('fd21101e00a64f060101ffff', 'hex');
  assert.equal(matches(data), 1);
  assert.equal(matches(data, 0x1234), 0);
  for (let i = 0; i < 7; i++) assert.equal(matches(data.subarray(0, i)), 0);
  for (const [offset, byte] of [
    [0, 0],
    [2, 0x11],
    [3, 29],
  ]) {
    const changed = Buffer.from(data);
    changed[offset] = byte;
    assert.equal(matches(changed), 0);
  }
  assert.throws(() => batteryFilters('1.0.256'));
});

test('a Chrome threshold match gives a lower bound without inventing an exact level', async () => {
  const bt = {
    async requestDevice(options) {
      assert.deepEqual(options, { filters: fields, optionalServices: [SERVICE_UUID] });
      return { id, name: 'MS01' };
    },
  };
  const result = await matchBattery(bt, version);
  assert.deepEqual(result, { id, version, batteryMinimum: 50 });
  const check = batteryCheck(result, version, id, 100);
  assert.ok(check.passed && check.filtered && check.percent === null);
  for (const invalid of [{ id, name: 'other' }, { name: 'MS01' }])
    await assert.rejects(matchBattery({ requestDevice: async () => invalid }, version), /MS01/);
  await assert.rejects(
    matchBattery(
      {
        requestDevice: async () => {
          throw Error('cancelled');
        },
      },
      version,
    ),
    /cancelled/,
  );
});

test('nothing in a saved tag, version-only result or invalid broadcast is a battery pass', () => {
  for (const battery of [null, undefined, -1, 0, 49, 50.5, 101, 255, NaN, '99', false]) {
    assert.equal(batteryCheck({ id, version, battery }, version, id).passed, false);
  }
  assert.equal(batteryCheck({ id, version, battery: null, batteryMinimum: 50 }, version, id).passed, false);
  assert.equal(batteryCheck({ id, version, battery: 0, batteryMinimum: 50 }, version, id).passed, false);
  assert.equal(batteryCheck({ id, version, batteryMinimum: 25 }, version, id).passed, false);
  assert.throws(() => batteryCheck({ id, version, battery: 90 }, version, 'second'), /changed/);
  assert.throws(() => batteryCheck({ id, version, battery: 90 }, '1.0.29', id), /version changed/);
  assert.throws(() => batteryCheck({ version, battery: 90 }, version), /changed/);
});

test('the preflight window expires and is specific to a display and firmware', () => {
  const check = batteryCheck({ id, version, battery: 79 }, version, id, 900);
  assert.equal(recentBattery(check, id, version, 900), true);
  assert.equal(recentBattery(check, id, version, 899), false);
  assert.equal(recentBattery(check, 'other', version, 900), false);
  assert.equal(recentBattery(check, id, '1.0.29', 900), false);
  assert.equal(recentBattery(check, id, version, 900 + CHECK_LIFETIME - 1), true);
  assert.equal(recentBattery(check, id, version, 900 + CHECK_LIFETIME), false);
  assert.equal(recentBattery(null, id, version, 900), false);
});

test('raw Web Bluetooth advertisements supply version and exact percentage from the same packet', async (t) => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'BluetoothDevice');
  const oldNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'BluetoothDevice', old);
    else delete globalThis.BluetoothDevice;
    if (oldNavigator) Object.defineProperty(globalThis, 'navigator', oldNavigator);
    else delete globalThis.navigator;
  });
  let signal,
    level = 79;
  class FakeDisplay extends EventTarget {
    name = 'MS01';
    id = id;
    async watchAdvertisements(options) {
      signal = options.signal;
      const b = Uint8Array.of(0xaa, 0xfd, 0x21, 0x10, 30, 0, 0xa6, level, 6, 1, 1, 255, 255, 0xbb);
      this.dispatchEvent(
        Object.assign(new Event('advertisementreceived'), {
          manufacturerData: new Map([[company, new DataView(b.buffer, 1, b.byteLength - 2)]]),
        }),
      );
    }
  }
  const display = new FakeDisplay();
  Object.defineProperty(globalThis, 'BluetoothDevice', { configurable: true, value: FakeDisplay });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { bluetooth: { requestDevice: async () => display } },
  });
  assert.deepEqual(await readVersion(), { id, version, battery: 79, pinBoard: true });
  assert.equal(signal.aborted, true);
  level = 0;
  assert.deepEqual(await readBattery(version), { id, version, battery: 0, pinBoard: true });
  level = 255;
  assert.deepEqual(await readBattery(version), { id, version, battery: null, pinBoard: true });
  assert.deepEqual(await readBattery(version, true), { id, version, batteryMinimum: 50 });
  display.name = 'other';
  await assert.rejects(readVersion(), /MS01/);
});

test('expiry during the binding query prevents the restart command', async () => {
  if (!globalThis.CustomEvent) globalThis.CustomEvent = class extends Event {};
  const sent = [];
  const tag = new SlideTag({
    async connect(_, { onData }) {
      return {
        async close() {},
        async write(frame) {
          sent.push(frame[6]);
          onData(Uint8Array.of(88, 84, 69, 4, 12, 31, 26, 255, 1, 2, 3, 0));
        },
      };
    },
  });
  await tag.connect(id);
  await assert.rejects(
    tag.restartForUpdate(() => {
      throw Error('battery expired');
    }),
    /battery expired/,
  );
  assert.deepEqual(sent, [0x1a]);
  await tag.disconnect();
});

test('the transfer journal keeps a battery estimate or bound with no display ID or provider URL', async () => {
  const { journal, lastAttempt } = await import('../www/src/firmware/recovery.js');
  const store = new Map();
  const storage = { setItem: (k, v) => store.set(k, v), getItem: (k) => store.get(k) };
  const release = { version: '1.0.31', hash: 'a'.repeat(64), url: 'https://invalid.example/release' };
  const files = { init: Uint8Array.of(1), image: Uint8Array.of(2) };
  for (const [scan, expected] of [
    [{ battery: 79 }, { percent: 79 }],
    [{ batteryMinimum: 50 }, { minimum: 50 }],
  ]) {
    const power = batteryCheck({ id: 'secret-id', version, ...scan }, version, undefined, 1000);
    const record = await journal(version, release, files, storage, undefined, power);
    record('sending', 'init', { submitted: 1 });
    const a = lastAttempt(storage);
    assert.deepEqual(a.battery, { checkedAt: new Date(1000).toISOString(), ...expected });
    assert.doesNotMatch(JSON.stringify(a), /secret-id|https/);
  }
});

test('range chooser grants restart permission without guessing a version', async () => {
  const { matchSupported } = await import('../www/src/firmware/version-filter.js');
  const { restart } = await import('../www/src/firmware/bluetooth.js');
  let choices = 0;
  const bt = {
    requestDevice: async ({ filters, optionalServices }) => {
      choices++;
      assert.deepEqual(optionalServices, [SERVICE_UUID]);
      assert.equal(filters.length, 32);
      const versions = new Set();
      for (const {
        manufacturerData: [field],
      } of filters) {
        assert.deepEqual([...field.mask], [255, 0, 255, 255]);
        assert.equal(field.dataPrefix[2], 0x10);
        versions.add(field.dataPrefix[3]);
      }
      assert.deepEqual(versions, new Set([27, 28, 29, 30]));
      return { id: 'selected', name: 'MS01' };
    },
  };
  assert.deepEqual(await matchSupported(bt), { id: 'selected' });
  await assert.rejects(
    restart('selected', () => {
      throw Error('expired before connection');
    }),
    /expired before connection/,
  );
  assert.equal(choices, 1);
});

test('combined board and power check pins the selected revision and exact patch', async () => {
  const { matchBoardBattery } = await import('../www/src/firmware/battery.js');
  for (const patch of [29, 30]) {
    const scan = await matchBoardBattery(
      {
        requestDevice: async ({ filters }) => {
          assert.equal(filters.length, 6);
          for (const {
            manufacturerData: [field],
          } of filters) {
            assert.equal(field.companyIdentifier, 0x5258);
            assert.deepEqual([...field.dataPrefix.slice(0, 4)], [0xfd, 0x21, 0x10, patch]);
            assert.deepEqual([...field.mask.slice(0, 4)], [255, 255, 255, 255]);
          }
          return { id, name: 'MS01' };
        },
      },
      '1.0.' + patch,
    );
    assert.equal(scan.pinBoard, true);
    assert.equal(scan.batteryMinimum, 50);
  }
  await assert.rejects(matchBoardBattery(null, '1.0.28'), /Unexpected/);
});
