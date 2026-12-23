// Run on a local reference archive. No Bluetooth, network or writing.
import { readFileSync } from 'node:fs';
import { crc32 as independent } from 'node:zlib';
import assert from 'node:assert/strict';
import { verifyPackage } from '../www/src/firmware/provider.js';
import { compareArchive, journal, lastAttempt, classifyTransfer } from '../www/src/firmware/recovery.js';
import { crc32 } from '../www/src/firmware/dfu.js';

const [file, version, hash] = process.argv.slice(2);
if (!file || !version || !hash) throw Error('Usage: node tools/check-resume.mjs ZIP VERSION SHA256');
const zip = readFileSync(file);
const release = { version, hash, enabled: true };
const files = await verifyPackage(zip, release);
let saved;
const storage = {
  getItem: () => saved,
  setItem: (_, v) => {
    saved = v;
  },
};
const record = await journal('offline', release, files, storage);
const max = 0x10000000;
const states = [
  [max, 0, 0],
  [max, 0, 0],
];
for (const [index, name] of ['init', 'image'].entries()) {
  const bytes = files[name],
    length = bytes.length;
  record('sending', name, { start: 0, end: length });
  const attempt = lastAttempt(storage);
  let running = 0,
    reference = 0;
  for (let i = 0; i <= length; i++) {
    if (i) {
      const next = bytes.subarray(i - 1, i);
      running = crc32(next, running);
      reference = independent(next, reference);
      assert.equal(running, reference);
    }
    states[index][1] = i;
    states[index][2] = running;
    const expected =
      i === 0
        ? index
          ? 'command-only'
          : 'empty'
        : i === length
          ? index
            ? 'complete'
            : 'command-only'
          : 'partial-' + name;
    assert.equal(classifyTransfer(attempt, states), expected);
    if ([0, 1, 19, 20, 21, 2000, Math.floor(length / 2), length - 1, length].includes(i)) {
      const report = await compareArchive(attempt, zip, states);
      if (i > 0 && i < length) assert.match(report, /Offline CRC continuation matches/);
    }
  }
  assert.equal(running, independent(bytes));
  record('execute pending', name, { verified: length });
  assert.equal(classifyTransfer(lastAttempt(storage), states), 'pending');
  record('execute acknowledged', name, { executed: length });
  console.log(version, name, length + 1, 'offsets checked. Final CRC', running.toString(16));
}
